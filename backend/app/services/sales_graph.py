"""Sales (completed dispatch) analytics aggregated per inventory item.

A "sale" is a line item on a dispatch that reached ``dispatched`` or
``delivered``. Quantities come from ``dispatch_item``; monetary values use the
current inventory rate when available and are only exposed to admins.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Optional

from pydantic import BaseModel
from sqlmodel import Session, select

from app.core.timezone import now
from app.models.attachment_item import AttachmentItem
from app.models.consumable import Consumable
from app.models.dispatch import Dispatch
from app.models.dispatch_item import DispatchItem
from app.models.inventory import InventoryItem
from app.models.spare_item import SpareItem
from app.models.spare_item_variant import SpareItemVariant
from app.models.unit import Unit
from app.models.weeder_item import WeederItem

VALID_GRANULARITIES = ("daily", "monthly", "yearly")
SALES_STATUSES = ("dispatched", "delivered")
MAX_DETAIL_ROWS = 500


class SalesSeriesPoint(BaseModel):
    period: str
    label: str
    quantity: float
    value: Optional[float] = None
    dispatch_count: int


class SalesItemSummary(BaseModel):
    inv_type: str
    item_id: int
    item_name: str
    quantity: float
    value: Optional[float] = None
    dispatch_count: int


class SalesDetailRow(BaseModel):
    dispatch_id: int
    dispatch_number: str
    dispatch_date: Optional[str]
    party_type: str
    party_name: Optional[str]
    customer_name: Optional[str]
    item_name: str
    inv_type: str
    inv_item_id: int
    quantity: float
    unit: Optional[str]
    value: Optional[float] = None


class SalesGraphResponse(BaseModel):
    granularity: str
    inv_type: Optional[str] = None
    item_id: Optional[int] = None
    total_quantity: float
    total_value: Optional[float] = None
    series: list[SalesSeriesPoint]
    items: list[SalesItemSummary]
    details: list[SalesDetailRow]


def _line_rate(
    session: Session,
    inv_type: str,
    item_id: int,
    cache: dict[tuple[str, int], Optional[float]],
) -> Optional[float]:
    key = (inv_type, item_id)
    if key in cache:
        return cache[key]
    rate: Optional[float] = None
    if inv_type in {"raw_material", "finished_good", "semi_finished", "scrap"}:
        item = session.get(InventoryItem, item_id)
        rate = getattr(item, "rate", None) if item else None
    elif inv_type == "spare":
        variant = session.get(SpareItemVariant, item_id)
        if variant:
            rate = variant.rate
            if rate is None:
                parent = session.get(SpareItem, variant.spare_item_id)
                rate = parent.rate if parent else None
    elif inv_type == "consumable":
        item = session.get(Consumable, item_id)
        rate = getattr(item, "rate_per_unit", None) if item else None
    elif inv_type == "attachment":
        item = session.get(AttachmentItem, item_id)
        rate = getattr(item, "rate_per_unit", None) if item else None
    elif inv_type == "weeder":
        item = session.get(WeederItem, item_id)
        rate = getattr(item, "rate_per_unit", None) if item else None
    cache[key] = rate
    return rate


def _sale_date(dispatch: Dispatch) -> Optional[date]:
    raw = (dispatch.dispatch_date or "").strip()
    if raw:
        try:
            return date.fromisoformat(raw[:10])
        except ValueError:
            pass
    created = dispatch.created_at
    if created:
        try:
            return datetime.fromisoformat(created.replace("Z", "+00:00")).date()
        except ValueError:
            pass
    return None


def _bucket_key(day: date, granularity: str) -> str:
    if granularity == "daily":
        return day.isoformat()
    if granularity == "monthly":
        return f"{day.year:04d}-{day.month:02d}"
    return f"{day.year:04d}"


def _bucket_label(key: str, granularity: str) -> str:
    if granularity == "daily":
        try:
            return date.fromisoformat(key).strftime("%d %b %Y")
        except ValueError:
            return key
    if granularity == "monthly":
        try:
            return datetime.strptime(key, "%Y-%m").strftime("%b %Y")
        except ValueError:
            return key
    return key


def _period_keys(anchor: date, granularity: str) -> list[str]:
    if granularity == "daily":
        return [
            (anchor - timedelta(days=offset)).isoformat()
            for offset in range(29, -1, -1)
        ]
    if granularity == "monthly":
        keys: list[str] = []
        year, month = anchor.year, anchor.month
        for _ in range(12):
            keys.append(f"{year:04d}-{month:02d}")
            month -= 1
            if month == 0:
                month = 12
                year -= 1
        return list(reversed(keys))
    return [f"{year:04d}" for year in range(anchor.year - 4, anchor.year + 1)]


def build_sales_graph(
    session: Session,
    *,
    granularity: str,
    inv_type: Optional[str],
    item_id: Optional[int],
    allowed_types: Optional[set[str]],
    include_value: bool,
) -> SalesGraphResponse:
    if granularity not in VALID_GRANULARITIES:
        granularity = "monthly"

    stmt = (
        select(Dispatch, DispatchItem)
        .join(DispatchItem, DispatchItem.dispatch_id == Dispatch.id)
        .where(
            Dispatch.status.in_(SALES_STATUSES),  # type: ignore[union-attr]
            DispatchItem.inv_type.is_not(None),  # type: ignore[union-attr]
            DispatchItem.inv_item_id.is_not(None),  # type: ignore[union-attr]
        )
    )
    if allowed_types is not None:
        stmt = stmt.where(DispatchItem.inv_type.in_(allowed_types))  # type: ignore[union-attr]
    if inv_type:
        stmt = stmt.where(DispatchItem.inv_type == inv_type)

    rows = list(session.exec(stmt).all())
    rate_cache: dict[tuple[str, int], Optional[float]] = {}
    unit_cache: dict[int, Optional[str]] = {}

    item_totals: dict[tuple[str, int], dict[str, object]] = {}
    series_totals: dict[str, dict[str, float]] = {}
    details: list[tuple[date, int, SalesDetailRow]] = []
    total_qty = 0.0
    total_value = 0.0
    latest_date: Optional[date] = None

    for dispatch, line in rows:
        qty = float(line.quantity or 0)
        if qty <= 0:
            continue
        line_type = line.inv_type or ""
        line_item_id = line.inv_item_id
        if not line_type or line_item_id is None:
            continue
        sale_date = _sale_date(dispatch)
        if sale_date is None:
            continue
        item_name = (line.item_name or "").strip() or f"Item #{line_item_id}"
        unit = None
        if line.unit_id:
            if line.unit_id not in unit_cache:
                unit_row = session.get(Unit, line.unit_id)
                unit_cache[line.unit_id] = unit_row.name if unit_row else None
            unit = unit_cache[line.unit_id]
        line_rate = _line_rate(session, line_type, line_item_id, rate_cache) if include_value else None
        line_value: Optional[float]
        if line_rate is not None:
            line_value = round(qty * line_rate, 2)
        else:
            line_value = None

        # Per-item breakdown (always computed within the type/all filter so the
        # dashboard item picker can list selectable items even when one is chosen).
        key = (line_type, line_item_id)
        bucket = item_totals.setdefault(key, {
            "item_name": item_name,
            "quantity": 0.0,
            "value": 0.0,
            "has_value": False,
            "dispatch_ids": set(),
        })
        bucket["quantity"] = float(bucket["quantity"]) + qty  # type: ignore[arg-type]
        if line_value is not None:
            bucket["value"] = float(bucket["value"]) + line_value  # type: ignore[arg-type]
            bucket["has_value"] = True
        ids: set[int] = bucket["dispatch_ids"]  # type: ignore[assignment]
        if dispatch.id is not None:
            ids.add(dispatch.id)

        if item_id is not None and line_item_id != item_id:
            continue

        period = _bucket_key(sale_date, granularity)
        period_bucket = series_totals.setdefault(period, {"quantity": 0.0, "value": 0.0, "dispatch_ids": set()})
        period_bucket["quantity"] += qty
        if line_value is not None:
            period_bucket["value"] += line_value
        period_ids: set[int] = period_bucket["dispatch_ids"]  # type: ignore[assignment]
        if dispatch.id is not None:
            period_ids.add(dispatch.id)

        total_qty += qty
        if line_value is not None:
            total_value += line_value
        if latest_date is None or sale_date > latest_date:
            latest_date = sale_date

        party_name = dispatch.vendor_name if dispatch.party_type == "vendor" else dispatch.supplier_name
        details.append((sale_date, dispatch.id or 0, SalesDetailRow(
            dispatch_id=dispatch.id or 0,
            dispatch_number=dispatch.dispatch_number,
            dispatch_date=sale_date.isoformat(),
            party_type=dispatch.party_type,
            party_name=party_name,
            customer_name=dispatch.customer_name,
            item_name=item_name,
            inv_type=line_type,
            inv_item_id=line_item_id,
            quantity=round(qty, 4),
            unit=unit,
            value=line_value if include_value else None,
        )))

    anchor = latest_date or now().date()
    period_keys = _period_keys(anchor, granularity)
    series: list[SalesSeriesPoint] = []
    for period in period_keys:
        bucket = series_totals.get(period, {"quantity": 0.0, "value": 0.0, "dispatch_ids": set()})
        series.append(SalesSeriesPoint(
            period=period,
            label=_bucket_label(period, granularity),
            quantity=round(float(bucket["quantity"]), 4),
            value=round(float(bucket["value"]), 2) if include_value else None,
            dispatch_count=len(bucket["dispatch_ids"]),  # type: ignore[arg-type]
        ))
    # Include any periods with data that fall outside the filled window.
    known_periods = {p.period for p in series}
    for period in sorted(series_totals):
        if period in known_periods:
            continue
        bucket = series_totals[period]
        series.append(SalesSeriesPoint(
            period=period,
            label=_bucket_label(period, granularity),
            quantity=round(float(bucket["quantity"]), 4),
            value=round(float(bucket["value"]), 2) if include_value else None,
            dispatch_count=len(bucket["dispatch_ids"]),  # type: ignore[arg-type]
        ))
    series.sort(key=lambda point: point.period)

    items = [
        SalesItemSummary(
            inv_type=key[0],
            item_id=key[1],
            item_name=str(bucket["item_name"]),
            quantity=round(float(bucket["quantity"]), 4),
            value=round(float(bucket["value"]), 2) if include_value and bucket["has_value"] else None,
            dispatch_count=len(bucket["dispatch_ids"]),  # type: ignore[arg-type]
        )
        for key, bucket in item_totals.items()
    ]
    items.sort(key=lambda entry: (-entry.quantity, entry.item_name.lower()))

    details.sort(key=lambda entry: (entry[0], entry[1]), reverse=True)
    detail_rows = [row for _, _, row in details[:MAX_DETAIL_ROWS]]

    return SalesGraphResponse(
        granularity=granularity,
        inv_type=inv_type or None,
        item_id=item_id,
        total_quantity=round(total_qty, 4),
        total_value=round(total_value, 2) if include_value else None,
        series=series,
        items=items,
        details=detail_rows,
    )
