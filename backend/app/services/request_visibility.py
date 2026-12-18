"""Unified /api/v1/requests router.

Handles all three request types: internal_transfer | vendor_purchase | customer_dispatch.
Old /api/v1/purchase-requests and /api/v1/marketing-requests routers
are thin shims around this code.
"""
from datetime import datetime, timezone
from app.core.timezone import now
from typing import Optional, List

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import delete as sqlalchemy_delete, or_
from sqlmodel import Session, func, select

from app.core.database import get_session
from app.dependencies.auth import get_current_user
from app.models.user import User
from app.models.request import (
    Request,
    REQUEST_TYPE_INTERNAL_TRANSFER,
    REQUEST_TYPE_VENDOR_PURCHASE,
    REQUEST_TYPE_CUSTOMER_DISPATCH,
    REQUEST_TYPES,
)
from app.models.request_item import RequestItem
from app.models.inventory import InventoryItem
from app.models.spare_item import SpareItem
from app.models.spare_item_variant import SpareItemVariant
from app.models.request_history import RequestHistory
from app.models.request_customer_dispatch import RequestCustomerDispatch
from app.models.notification import Notification
from app.models.receipt import Receipt
from app.models.receipt_item import ReceiptItem
from app.models.unit import Unit
from app.schemas.request import (
    RequestCreate, RequestUpdate, RequestRead, RequestListRead,
    RequestReviewAction, RequestItemAcceptAction, RequestStatusUpdate,
    RequestItemRead, RequestCustomerDispatchRead, RequestHistoryRead,
    RequestDeliverAction, RequestDeliverItemAction,
)
from app.routers.requests_helpers import (
    generate_sn, log_history, get_user_departments,
    build_department_label_map, label_for_code,
    notify_department_users,
)
from app.routers.notifications import create_notification
from app.routers.receipts import create_department_receipts_for_request
from app.services.request_inventory import StockDeduction, deduct_request_stock
from app.services.workflow import REQUEST_TRANSITIONS, ensure_transition


def _request_item_unit_id(session: Session, item) -> Optional[int]:
    """Resolve the inventory's configured unit; client data is only a fallback."""
    if item.inventory_item_id is not None:
        if item.item_type in {"raw_material", "finished_good", "semi_finished", "scrap"}:
            inventory_item = session.get(InventoryItem, item.inventory_item_id)
            if inventory_item:
                return inventory_item.unit_id
        elif item.item_type == "spare":
            variant = session.get(SpareItemVariant, item.inventory_item_id)
            parent = session.get(SpareItem, variant.spare_item_id) if variant else None
            if parent:
                return parent.unit_id
    return item.unit_id


# --- auth/visibility helpers ---

def _user_can_see_type(user: User, request_type: str, user_depts: list) -> bool:
    """Authorisation model (from spec): by request_type.

    internal_transfer → any user can see (their own dept by default)
    vendor_purchase   → admin only
    customer_dispatch → user belongs to a department flagged as handling
                        customer dispatches, or user is admin.
    """
    if request_type == REQUEST_TYPE_VENDOR_PURCHASE:
        if user.role in ("admin", "super_admin") or user.purchase_access:
            return True
        return any(d.can_create_purchase_request for d in user_depts)
    if request_type == REQUEST_TYPE_CUSTOMER_DISPATCH:
        if user.role in ("admin", "super_admin"):
            return True
        return any(d.handles_customer_dispatch for d in user_depts)
    return True  # internal_transfer: all users


def _user_can_create_purchase_request(user: User, user_depts: list) -> bool:
    if user.role in ("admin", "super_admin") or user.purchase_access:
        return True
    return any(d.can_create_purchase_request for d in user_depts)


def _apply_visibility_filter(stmt, user: User, user_depts: list):
    """Restrict stmt to request types the user is allowed to see."""
    allowed = [rt for rt in REQUEST_TYPES if _user_can_see_type(user, rt, user_depts)]
    return stmt.where(Request.request_type.in_(allowed))


def _apply_department_visibility_filter(stmt, user: User, user_depts: list):
    if user.role in ("admin", "super_admin"):
        return stmt

    dept_codes = [d.code for d in user_depts]
    visibility_conditions = [Request.requested_by_user_id == user.id]
    if dept_codes:
        item_request_ids = select(RequestItem.request_id).where(RequestItem.department.in_(dept_codes))  # type: ignore[arg-type]
        visibility_conditions.extend([
            Request.from_department.in_(dept_codes),  # type: ignore[arg-type]
            Request.department.in_(dept_codes),  # type: ignore[arg-type]
            Request.id.in_(item_request_ids),  # type: ignore[arg-type]
        ])
    return stmt.where(or_(*visibility_conditions))


def _user_can_see_request(user: User, req: Request, session: Session, user_depts: list) -> bool:
    if user.role in ("admin", "super_admin") or req.requested_by_user_id == user.id:
        return True

    dept_codes = {d.code for d in user_depts}
    if not dept_codes:
        return False
    if req.from_department in dept_codes or req.department in dept_codes:
        return True

    item = session.exec(
        select(RequestItem).where(
            RequestItem.request_id == req.id,
            RequestItem.department.in_(dept_codes),  # type: ignore[arg-type]
        )
    ).first()
    return item is not None


def _target_department_codes(req: Request, session: Session) -> list[str]:
    codes: list[str] = []
    seen: set[str] = set()
    if req.department:
        codes.append(req.department)
        seen.add(req.department)
    items = session.exec(select(RequestItem.department).where(RequestItem.request_id == req.id)).all()
    for code in items:
        if code and code not in seen:
            codes.append(code)
            seen.add(code)
    return codes


def _target_department_codes_from_items(req: Request, items: list[RequestItem]) -> list[str]:
    """Like :func:`_target_department_codes` but using preloaded items (no query)."""
    codes: list[str] = []
    seen: set[str] = set()
    if req.department:
        codes.append(req.department)
        seen.add(req.department)
    for item in items:
        code = item.department
        if code and code not in seen:
            codes.append(code)
            seen.add(code)
    return codes


def _load_items_by_request(session: Session, request_ids: list[int]) -> dict[int, list[RequestItem]]:
    """Batch-load line items for a set of requests (avoids N+1)."""
    items_by_req: dict[int, list[RequestItem]] = {}
    if not request_ids:
        return items_by_req
    for item in session.exec(select(RequestItem).where(RequestItem.request_id.in_(request_ids))).all():
        items_by_req.setdefault(item.request_id, []).append(item)
    return items_by_req


def _acceptance_departments(
    user: User,
    req: Request,
    session: Session,
    user_depts: list,
) -> list[str]:
    """Return target departments this user can still accept from live DB data."""
    if req.status not in ("approved", "in_progress"):
        return []

    targets = _target_department_codes(req, session)
    allowed = set(targets)
    if user.role not in ("admin", "super_admin"):
        allowed &= {dept.code for dept in user_depts}

    items = session.exec(
        select(RequestItem).where(RequestItem.request_id == req.id)
    ).all()
    if not items:
        return [code for code in targets if code in allowed and req.status == "approved"]

    return [
        code for code in targets
        if code in allowed
        and any(
            item.item_status is None
            for item in items
            if (item.department or req.department) == code
        )
    ]


def _user_can_accept(user: User, req: Request, session: Session, user_depts: list) -> bool:
    """Fulfiller authorisation (from spec §Auth Model, lines 318-321).

    `internal_transfer`  → user belongs to a department whose code matches
                           req.department OR any line item's department, or
                           user is admin
    `vendor_purchase`    → user is admin or super_admin only
    `customer_dispatch`  → user belongs to a department flagged as handling
                           customer dispatches, or user is admin/super_admin
    """
    if user.role in ("admin", "super_admin"):
        return True

    if req.request_type == REQUEST_TYPE_VENDOR_PURCHASE:
        return False  # admin-only, and we already returned above for admins

    if req.request_type == REQUEST_TYPE_CUSTOMER_DISPATCH:
        return any(d.handles_customer_dispatch for d in user_depts)

    # internal_transfer — match header or any per-item department code against
    # the codes of the departments the user belongs to.
    user_dept_codes = {d.code for d in user_depts}
    if not user_dept_codes:
        return False
    target_depts = set()
    if req.department:
        target_depts.add(req.department)
    items = session.exec(select(RequestItem).where(RequestItem.request_id == req.id)).all()
    for it in items:
        if it.department:
            target_depts.add(it.department)
    return bool(target_depts & user_dept_codes)


# --- list ---

