"""Sales graph endpoint: completed-dispatch aggregation per inventory item."""

from app.core.security import hash_password
from app.models.dispatch import Dispatch
from app.models.dispatch_item import DispatchItem
from app.models.inventory import InventoryItem
from app.models.user import User
from tests.conftest import login


def _headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _item(session, code: str = "FG-1", rate: float = 100.0) -> InventoryItem:
    item = InventoryItem(
        code=code,
        name="Widget",
        item_type="finished_good",
        quantity_on_hand=10,
        reorder_level=2,
        rate=rate,
    )
    session.add(item)
    session.commit()
    session.refresh(item)
    return item


def _dispatch(session, number: str, item: InventoryItem, qty: float, *,
              status: str = "dispatched", dispatch_date: str | None = "2026-12-20",
              customer_name: str | None = None) -> Dispatch:
    dispatch = Dispatch(
        dispatch_number=number,
        party_type="vendor",
        vendor_name="Acme OEM",
        customer_name=customer_name,
        product_name="Widget",
        quantity=qty,
        dispatch_date=dispatch_date,
        status=status,
        created_at="2026-12-20T10:00:00+00:00",
    )
    session.add(dispatch)
    session.commit()
    session.refresh(dispatch)
    session.add(DispatchItem(
        dispatch_id=dispatch.id,
        item_name="Widget",
        inv_type="finished_good",
        inv_item_id=item.id,
        quantity=qty,
    ))
    session.commit()
    return dispatch


def test_sales_graph_aggregates_completed_dispatches(client, session, admin_token):
    item = _item(session)
    _dispatch(session, "DSP-1", item, 5, dispatch_date="2026-12-20", customer_name="Retail Co")
    _dispatch(session, "DSP-2", item, 2, status="delivered", dispatch_date="2026-12-21")
    # Pending and cancelled dispatches are not sales.
    _dispatch(session, "DSP-3", item, 9, status="pending", dispatch_date="2026-12-21")
    _dispatch(session, "DSP-4", item, 9, status="cancelled", dispatch_date="2026-12-21")

    resp = client.get("/api/v1/dashboard/sales-graph?granularity=daily", headers=_headers(admin_token))
    assert resp.status_code == 200, resp.json()
    data = resp.json()
    assert data["granularity"] == "daily"
    assert data["total_quantity"] == 7.0
    assert data["total_value"] == 700.0
    assert len(data["details"]) == 2
    assert {row["dispatch_number"] for row in data["details"]} == {"DSP-1", "DSP-2"}
    assert next(row for row in data["details"] if row["dispatch_number"] == "DSP-1")["customer_name"] == "Retail Co"
    assert data["items"][0] == {
        "inv_type": "finished_good",
        "item_id": item.id,
        "item_name": "Widget",
        "quantity": 7.0,
        "value": 700.0,
        "dispatch_count": 2,
    }
    daily = {point["period"]: point["quantity"] for point in data["series"]}
    assert daily["2026-12-20"] == 5.0
    assert daily["2026-12-21"] == 2.0

    monthly = client.get("/api/v1/dashboard/sales-graph?granularity=monthly", headers=_headers(admin_token)).json()
    assert {p["period"]: p["quantity"] for p in monthly["series"]}["2026-12"] == 7.0

    yearly = client.get("/api/v1/dashboard/sales-graph?granularity=yearly", headers=_headers(admin_token)).json()
    assert {p["period"]: p["quantity"] for p in yearly["series"]}["2026"] == 7.0

    filtered = client.get(
        f"/api/v1/dashboard/sales-graph?granularity=monthly&inv_type=finished_good&item_id={item.id}",
        headers=_headers(admin_token),
    )
    assert filtered.status_code == 200
    assert filtered.json()["total_quantity"] == 7.0
    assert filtered.json()["item_id"] == item.id

    bad = client.get(
        "/api/v1/dashboard/sales-graph?granularity=weekly", headers=_headers(admin_token)
    )
    assert bad.status_code == 422


def test_sales_graph_respects_inventory_access_and_hides_values(client, session, admin_token):
    item = _item(session)
    _dispatch(session, "DSP-A", item, 3, dispatch_date="2026-12-20")
    user = User(
        username="sales_worker",
        password_hash=hash_password("test123"),
        role="worker",
        is_active=True,
        inventory_access="finished_good",
    )
    session.add(user)
    session.commit()
    token = login(client, "sales_worker", "test123")

    resp = client.get("/api/v1/dashboard/sales-graph?granularity=monthly", headers=_headers(token))
    assert resp.status_code == 200, resp.json()
    data = resp.json()
    assert data["total_quantity"] == 3.0
    assert data["total_value"] is None
    assert all(detail["value"] is None for detail in data["details"])
    assert all(entry["value"] is None for entry in data["items"])

    restricted = User(
        username="no_finish_goods",
        password_hash=hash_password("test123"),
        role="worker",
        is_active=True,
        inventory_access="spare",
    )
    session.add(restricted)
    session.commit()
    restricted_token = login(client, "no_finish_goods", "test123")
    hidden = client.get("/api/v1/dashboard/sales-graph?granularity=monthly", headers=_headers(restricted_token))
    assert hidden.status_code == 200
    assert hidden.json()["total_quantity"] == 0.0
    assert hidden.json()["details"] == []
