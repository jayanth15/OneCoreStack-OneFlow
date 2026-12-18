import json
from datetime import datetime, timezone
from app.core.timezone import now
from typing import Annotated, Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, field_validator
from sqlmodel import Session, func, select

from app.core.database import get_session
from app.dependencies.auth import get_current_user, is_admin_or_above, require_admin
from app.models.bom_item import BomItem
from app.models.inventory import InventoryItem
from app.models.inventory_history import InventoryHistory
from app.models.job_card import JobCard
from app.models.job_card_history import JobCardHistory
from app.models.production_order import ProductionOrder
from app.models.production_plan import ProductionPlan
from app.models.production_process import ProductionProcess
from app.models.department import Department
from app.models.schedule import Schedule
from app.models.unit import Unit
from app.models.user import User
from app.models.user_department import UserDepartment
from app.services.document_numbers import allocate_document_number


PLAN_STATUSES = {"draft", "approved", "in_progress", "completed"}
ORDER_STATUSES = {"open", "in_progress", "completed", "cancelled"}
JOB_STATUSES = {"open", "in_progress", "completed", "cancelled"}

# Status precedence — higher number = further in lifecycle.
# Backward transitions are blocked except → cancelled.
_PLAN_RANK = {"draft": 0, "approved": 1, "in_progress": 2, "completed": 3}
_ORDER_RANK = {"open": 0, "in_progress": 1, "completed": 2, "cancelled": 3}
_JOB_RANK = {"open": 0, "in_progress": 1, "completed": 2, "cancelled": 3}
_SCHEDULE_RANK = {"pending": 0, "confirmed": 1, "in_production": 2, "completed": 3, "delivered": 4, "cancelled": 5}


# ── Helpers ───────────────────────────────────────────────────────────────────

WEIGHT_TO_GRAM = {"kg": 1000.0, "g": 1.0, "mg": 0.001, "lb": 453.592}

def _weight_to_grams(value: float | None, unit: str | None) -> float:
    if value is None or not unit:
        return 0.0
    return value * WEIGHT_TO_GRAM.get(unit, 1.0)

def _next_plan_number(session: Session) -> str:
    return allocate_document_number(session, key="production_plan", prefix="PP", existing_model=ProductionPlan, number_field="plan_number")


def _next_order_number(session: Session) -> str:
    return allocate_document_number(session, key="production_order", prefix="PO", existing_model=ProductionOrder, number_field="order_number")


def _next_card_number(session: Session) -> str:
    return allocate_document_number(session, key="job_card", prefix="JC", existing_model=JobCard, number_field="card_number")


def _calculated_hours_from_produced_qty(
    session: Session,
    order: ProductionOrder,
    process_name: str | None,
    qty_produced: float | None,
) -> float | None:
    if not process_name or qty_produced is None:
        return None
    process = session.exec(
        select(ProductionProcess).where(
            ProductionProcess.plan_id == order.production_plan_id,
            ProductionProcess.name == process_name,
        )
    ).first()
    if not process or not process.estimated_time_minutes or process.estimated_time_minutes <= 0:
        return None
    return round((max(0.0, float(qty_produced)) * process.estimated_time_minutes) / 60, 4)


# ── Job Card history helpers ──────────────────────────────────────────────────

_JOB_CARD_TRACKED_FIELDS = [
    "process_name", "tool_die_number", "machine_name", "worker_name",
    "hours_worked", "qty_produced", "actual_qty", "qty_pending", "work_date", "notes",
    "status", "is_active",
]


def _record_job_card_created(
    job: JobCard, user_id: int | None, session: Session, username: str | None = None,
) -> None:
    """Write a single 'created' history row capturing the initial snapshot."""
    now_ts = now()
    for field in _JOB_CARD_TRACKED_FIELDS:
        val = getattr(job, field, None)
        if val is not None:
            session.add(JobCardHistory(
                job_card_id=job.id,  # type: ignore[arg-type]
                changed_by_user_id=user_id,
                changed_by_username=username,
                changed_at=now_ts,
                change_type="created",
                field_name=field,
                old_value=None,
                new_value=str(val),
            ))


def _record_job_card_changes(
    old_snapshot: dict[str, str | None],
    job: JobCard,
    user_id: int | None,
    session: Session,
    username: str | None = None,
) -> None:
    """Compare old_snapshot dict to job's current state, write one row per changed field."""
    now_ts = now()
    for field in _JOB_CARD_TRACKED_FIELDS:
        old_val = old_snapshot.get(field)
        new_val = str(getattr(job, field)) if getattr(job, field, None) is not None else None
        if old_val != new_val:
            session.add(JobCardHistory(
                job_card_id=job.id,  # type: ignore[arg-type]
                changed_by_user_id=user_id,
                changed_by_username=username,
                changed_at=now_ts,
                change_type="updated",
                field_name=field,
                old_value=old_val,
                new_value=new_val,
            ))


def _snapshot_job_card(job: JobCard) -> dict[str, str | None]:
    """Capture current field values as strings for later comparison."""
    return {
        field: str(getattr(job, field)) if getattr(job, field, None) is not None else None
        for field in _JOB_CARD_TRACKED_FIELDS
    }


def _check_backward_status(
    current: str, proposed: str, rank_map: dict[str, int], entity_name: str
) -> None:
    """Raise 422 if the proposed status is a backward transition (except → cancelled)."""
    if proposed == "cancelled":
        return
    cur_rank = rank_map.get(current, 0)
    new_rank = rank_map.get(proposed, 0)
    if new_rank < cur_rank:
        raise HTTPException(
            status_code=422,
            detail=f"Cannot move {entity_name} backward from '{current}' to '{proposed}'",
        )


def _propagate_statuses(order_id: int, session: Session) -> None:
    """After a job card change, cascade status up AND down: Order → Plan → Schedule.

    Rules:
    - Order: ANY active card in_progress → order in_progress.
             ALL active cards completed + FG qty met → order completed.
             If cards are reopened / FG drops below target, order reverts to
             in_progress (downgrade from completed is allowed).
    - Plan:  ANY active order in_progress → plan in_progress.
             ALL active orders completed → plan completed.
             If an order reverts, plan reverts to in_progress.
    - Schedule: plan in_progress → schedule in_production.
                plan completed → schedule completed (or delivered).
                If the plan reverts, schedule reverts to in_production.
    """
    order = session.get(ProductionOrder, order_id)
    if not order:
        return

    # ── Order status from its job cards ──
    cards = list(session.exec(
        select(JobCard)
        .where(JobCard.production_order_id == order_id, JobCard.is_active == True)  # noqa: E712
    ).all())

    plan = session.get(ProductionPlan, order.production_plan_id)

    if cards:
        all_completed = all(c.status == "completed" for c in cards)
        any_active = any(c.status == "in_progress" for c in cards)

        # Compute effective FG qty (MIN across processes using actual_qty)
        effective_qty = 0.0
        if plan:
            processes = list(session.exec(
                select(ProductionProcess)
                .where(ProductionProcess.plan_id == plan.id)
            ).all())
            per_process: dict[str, float] = {}
            for p in processes:
                per_process[p.name] = 0.0
            for c in cards:
                if c.process_name in per_process:
                    per_process[c.process_name] += c.actual_qty
            effective_qty = min(per_process.values()) if per_process else sum(c.actual_qty for c in cards)

        fg_complete = effective_qty >= (plan.planned_qty if plan else 0)

        if all_completed and fg_complete and order.status != "completed":
            order.status = "completed"
            session.add(order)
        elif order.status == "completed" and not (all_completed and fg_complete):
            # Cards reopened or FG dropped below target — revert the order
            order.status = "in_progress"
            session.add(order)
        elif not all_completed and order.status == "open":
            order.status = "in_progress"
            session.add(order)
    if not plan:
        return

    orders = list(session.exec(
        select(ProductionOrder)
        .where(
            ProductionOrder.production_plan_id == plan.id,
            ProductionOrder.is_active == True,  # noqa: E712
        )
    ).all())

    if orders:
        all_orders_completed = all(o.status == "completed" for o in orders)
        any_order_active = any(o.status in ("in_progress", "completed") for o in orders)

        if all_orders_completed and plan.status != "completed":
            plan.status = "completed"
            session.add(plan)
        elif plan.status == "completed" and not all_orders_completed:
            # An order reverted — pull the plan back to in_progress
            plan.status = "in_progress"
            session.add(plan)
        elif any_order_active and plan.status in ("draft", "approved"):
            plan.status = "in_progress"
            session.add(plan)

    # ── Schedule status from plan ──
    if plan.schedule_id is None:
        return
    sched = session.get(Schedule, plan.schedule_id)
    if not sched:
        return

    if plan.status == "completed" and sched.status not in ("completed", "delivered"):
        sched.status = "completed"
        session.add(sched)
    elif plan.status == "in_progress" and sched.status == "completed":
        # Plan reverted — pull the schedule back to in_production
        sched.status = "in_production"
        session.add(sched)
    elif plan.status == "in_progress" and sched.status in ("pending", "confirmed"):
        sched.status = "in_production"
        session.add(sched)


def _recompute_job_status(job: JobCard, order: ProductionOrder, session: Session) -> None:
    """Recompute a job card's qty_pending and status from its process total.

    Mirrors the logic in update_job so batch endpoints (e.g. process actual-qty
    updates) stay consistent with single-card edits.
    """
    plan = session.get(ProductionPlan, order.production_plan_id)
    if not plan:
        return
    same_process_cards = list(session.exec(
        select(JobCard).where(
            JobCard.production_order_id == order.id,
            JobCard.process_name == job.process_name,
            JobCard.is_active == True,  # noqa: E712
        )
    ).all())
    total_for_process = sum(c.actual_qty for c in same_process_cards)
    job.qty_pending = max(0.0, round(plan.planned_qty - total_for_process, 4))
    if total_for_process <= 0:
        job.status = "open"
    elif plan.planned_qty > 0 and total_for_process >= plan.planned_qty:
        job.status = "completed"
    else:
        job.status = "in_progress"
    session.add(job)


def _consume_bom_materials(
    product_name: str,
    qty_delta: float,
    schedule_id: Optional[int],
    session: Session,
) -> None:
    """Deduct raw materials from inventory based on BOM when production reports output.

    qty_delta = increase in qty_produced on a job card.
    Deducts (qty_delta × qty_per_unit) of each RM in the BOM.
    """
    if qty_delta <= 0:
        return

    bom_entries = list(session.exec(
        select(BomItem)
        .where(BomItem.product_name == product_name, BomItem.is_active == True)  # noqa: E712
    ).all())

    for b in bom_entries:
        item = session.get(InventoryItem, b.raw_material_id)
        if not item or not item.is_active:
            continue
        deduction = round(b.qty_per_unit * qty_delta, 4)
        qty_before = item.quantity_on_hand
        new_qty = round(qty_before - deduction, 4)
        if new_qty < 0:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Insufficient stock for raw material '{item.name}': "
                    f"need {deduction}, only {qty_before} on hand"
                ),
            )
        item.quantity_on_hand = new_qty
        item.updated_at = now()
        session.add(item)

        # Audit trail — RM consumption
        session.add(InventoryHistory(
            inventory_item_id=item.id,
            change_type="subtract",
            quantity_before=qty_before,
            quantity_after=item.quantity_on_hand,
            quantity_delta=-deduction,
            schedule_id=schedule_id,
            notes=f"BOM consumption: {qty_delta} units of {product_name} produced",
        ))

        # Auto-record scrap if the BOM entry has a scrap rate defined
        if b.scrap and b.scrap > 0:
            scrap_qty = round(b.scrap * qty_delta, 4)
            scrap_name = f"{item.name} Scrap"
            scrap_code = f"SCRAP-{item.code}" if item.code else f"SCRAP-{item.id}"

            # Find existing active scrap inventory item or auto-create it
            scrap_item = session.exec(
                select(InventoryItem).where(
                    InventoryItem.item_type == "scrap",
                    InventoryItem.name == scrap_name,
                    InventoryItem.is_active == True,  # noqa: E712
                )
            ).first()

            if scrap_item is None:
                scrap_item = InventoryItem(
                    code=scrap_code,
                    name=scrap_name,
                    item_type="scrap",
                    unit_id=item.unit_id,
                    quantity_on_hand=0.0,
                )
                session.add(scrap_item)
                session.flush()  # obtain id before writing history

            scrap_before = scrap_item.quantity_on_hand
            scrap_item.quantity_on_hand = round(scrap_before + scrap_qty, 4)
            scrap_item.updated_at = now()
            session.add(scrap_item)

            session.add(InventoryHistory(
                inventory_item_id=scrap_item.id,
                change_type="add",
                quantity_before=scrap_before,
                quantity_after=scrap_item.quantity_on_hand,
                quantity_delta=scrap_qty,
                schedule_id=schedule_id,
                notes=f"Scrap from BOM: {qty_delta} units of {product_name} produced",
            ))


def _restore_bom_materials(
    product_name: str,
    qty_delta: float,
    schedule_id: Optional[int],
    session: Session,
) -> None:
    """Return raw materials to inventory when reported production output drops.

    qty_delta = decrease in qty_produced on a job card (positive value).
    Restores (qty_delta × qty_per_unit) of each RM in the BOM.
    """
    if qty_delta <= 0:
        return

    bom_entries = list(session.exec(
        select(BomItem)
        .where(BomItem.product_name == product_name, BomItem.is_active == True)  # noqa: E712
    ).all())

    for b in bom_entries:
        item = session.get(InventoryItem, b.raw_material_id)
        if not item or not item.is_active:
            continue
        restore = round(b.qty_per_unit * qty_delta, 4)
        qty_before = item.quantity_on_hand
        item.quantity_on_hand = round(qty_before + restore, 4)
        item.updated_at = now()
        session.add(item)

        session.add(InventoryHistory(
            inventory_item_id=item.id,
            change_type="add",
            quantity_before=qty_before,
            quantity_after=item.quantity_on_hand,
            quantity_delta=restore,
            schedule_id=schedule_id,
            notes=f"BOM restoration: {qty_delta} units of {product_name} de-produced",
        ))


def _recalc_fg_for_order(order: ProductionOrder, session: Session) -> None:
    """Incrementally update FG inventory based on process-aware production.
    A finished good is only complete when it has passed through ALL process
    steps.  Therefore:

        effective_qty = MIN(sum_produced_per_process) across all defined processes

    Processes that have no job cards contribute 0, so effective_qty = 0 until
    every process has at least one job card with qty_produced > 0.
    If no processes are defined on the plan, fall back to MIN(qty_produced) across
    all job cards (legacy behaviour).
    """
    cards = list(session.exec(
        select(JobCard)
        .where(
            JobCard.production_order_id == order.id,
            JobCard.is_active == True,  # noqa: E712
        )
    ).all())

    if not cards:
        new_effective = 0.0
    else:
        # Fetch the plan's defined processes
        processes = list(session.exec(
            select(ProductionProcess)
            .where(ProductionProcess.plan_id == order.production_plan_id)
        ).all())

        if not processes:
            # No processes defined: legacy MIN across all cards
            new_effective = min(c.actual_qty for c in cards)
        else:
            # Sum actual_qty per process; processes with no cards get 0
            per_process: dict[str, float] = {}
            for p in processes:
                per_process[p.name] = 0.0
            for c in cards:
                if c.process_name in per_process:
                    per_process[c.process_name] += c.actual_qty
            # effective = minimum across all defined processes
            new_effective = min(per_process.values())

    new_effective = round(max(0.0, new_effective), 4)

    delta = round(new_effective - order.fg_credited, 4)

    # Persist effective_qty on the order regardless of FG item existing
    order.effective_qty = new_effective
    # Always mark the credited baseline so a later-created FG item only
    # receives the incremental delta (no accumulated one-shot dump).
    order.fg_credited = new_effective
    session.add(order)

    if delta == 0:
        return

    # Resolve FG inventory item via Order → Plan → Schedule
    plan = session.get(ProductionPlan, order.production_plan_id)
    if not plan or plan.schedule_id is None:
        return
    sched = session.get(Schedule, plan.schedule_id)
    if not sched:
        return

    fg_item = session.exec(
        select(InventoryItem).where(
            InventoryItem.name == sched.description,
            InventoryItem.item_type == "finished_good",
            InventoryItem.is_active == True,  # noqa: E712
        )
    ).first()

    if not fg_item:
        return

    qty_before = fg_item.quantity_on_hand
    fg_item.quantity_on_hand = round(max(0.0, qty_before + delta), 4)
    fg_item.updated_at = now()
    session.add(fg_item)

    change_type = "add" if delta > 0 else "subtract"
    session.add(InventoryHistory(
        inventory_item_id=fg_item.id,
        change_type=change_type,
        quantity_before=qty_before,
        quantity_after=fg_item.quantity_on_hand,
        quantity_delta=delta,
        schedule_id=plan.schedule_id,
        production_order_id=order.id,
        notes=f"FG {'increment' if delta > 0 else 'adjustment'}: Order {order.order_number} effective_qty={new_effective}",
    ))


def _get_product_name_for_order(order: ProductionOrder, session: Session) -> tuple[Optional[str], Optional[int]]:
    """Return (product_name, schedule_id) for an order by traversing Order → Plan → Schedule."""
    plan = session.get(ProductionPlan, order.production_plan_id)
    if not plan or not plan.schedule_id:
        return None, None
    sched = session.get(Schedule, plan.schedule_id)
    if not sched:
        return None, None
    return sched.description, sched.id


# ═══════════════════════════════════════════════════════════════════════════════
#  PRODUCTION PLANS
# ═══════════════════════════════════════════════════════════════════════════════


# ── Process schemas ───────────────────────────────────────────────────────────


