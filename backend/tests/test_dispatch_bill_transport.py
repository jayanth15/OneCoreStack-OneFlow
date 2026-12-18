"""Dispatch Bill No./Transport fields, transport options, and admin-only cancel."""

from app.core.security import hash_password
from app.models.dispatch import Dispatch
from app.models.dispatch_item import DispatchItem
from app.models.transport_option import TransportOption
from app.models.user import User
from app.services.transport_options import DEFAULT_TRANSPORT_OPTIONS
from sqlmodel import select
from tests.conftest import login


def _headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _create_dispatcher(session, username: str = "dispatcher") -> User:
    user = User(
        username=username,
        password_hash=hash_password("test123"),
        role="worker",
        is_active=True,
        dispatch_access=True,
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def test_dispatch_create_update_and_list_bill_no_and_transport(client, session, admin_token):
    payload = {
        "party_type": "vendor",
        "vendor_name": "Acme OEM",
        "bill_no": "INV-1001",
        "transport": "VRL",
        "dispatch_date": "2026-12-18",
        "vehicle_number": "MH12AB1234",
        "driver_name": "Ravi",
        "items": [{"item_name": "Widget", "quantity": 2}],
    }
    created = client.post("/api/v1/dispatch", json=payload, headers=_headers(admin_token))
    assert created.status_code == 201, created.json()
    data = created.json()
    assert data["bill_no"] == "INV-1001"
    assert data["transport"] == "VRL"

    listed = client.get("/api/v1/dispatch", headers=_headers(admin_token))
    assert listed.status_code == 200
    row = next(item for item in listed.json()["items"] if item["id"] == data["id"])
    assert row["bill_no"] == "INV-1001"
    assert row["transport"] == "VRL"

    # Search matches the new fields
    by_bill = client.get("/api/v1/dispatch?search=INV-1001", headers=_headers(admin_token))
    assert any(item["id"] == data["id"] for item in by_bill.json()["items"])
    by_transport = client.get("/api/v1/dispatch?search=VRL", headers=_headers(admin_token))
    assert any(item["id"] == data["id"] for item in by_transport.json()["items"])

    updated = client.put(
        f"/api/v1/dispatch/{data['id']}",
        json={"bill_no": "INV-2002", "transport": "TCI"},
        headers=_headers(admin_token),
    )
    assert updated.status_code == 200, updated.json()
    assert updated.json()["bill_no"] == "INV-2002"
    assert updated.json()["transport"] == "TCI"

    cleared = client.put(
        f"/api/v1/dispatch/{data['id']}",
        json={"bill_no": "", "transport": ""},
        headers=_headers(admin_token),
    )
    assert cleared.status_code == 200, cleared.json()
    assert cleared.json()["bill_no"] is None
    assert cleared.json()["transport"] is None


def test_transport_options_are_seeded_and_can_be_added_manually(client, session, admin_token):
    _create_dispatcher(session)
    token = login(client, "dispatcher", "test123")

    listed = client.get("/api/v1/dispatch/transport-options", headers=_headers(token))
    assert listed.status_code == 200, listed.json()
    names = [row["name"] for row in listed.json()]
    assert set(DEFAULT_TRANSPORT_OPTIONS).issubset(set(names))
    assert len(names) == len(set(name.lower() for name in names))

    created = client.post(
        "/api/v1/dispatch/transport-options",
        json={"name": "  My Custom Transport  "},
        headers=_headers(token),
    )
    assert created.status_code == 201, created.json()
    assert created.json()["name"] == "My Custom Transport"

    duplicate = client.post(
        "/api/v1/dispatch/transport-options",
        json={"name": "my custom transport"},
        headers=_headers(token),
    )
    assert duplicate.status_code == 201
    assert duplicate.json()["id"] == created.json()["id"]
    assert duplicate.json()["name"] == "My Custom Transport"
    rows = session.exec(select(TransportOption).where(TransportOption.name.ilike("my custom transport"))).all()
    assert len(rows) == 1

    listed_again = client.get("/api/v1/dispatch/transport-options", headers=_headers(token))
    assert "My Custom Transport" in [row["name"] for row in listed_again.json()]

    blank = client.post(
        "/api/v1/dispatch/transport-options",
        json={"name": "   "},
        headers=_headers(token),
    )
    assert blank.status_code == 422


def test_transport_options_require_dispatch_access(client, session, admin_token):
    user = User(
        username="no_dispatch",
        password_hash=hash_password("test123"),
        role="worker",
        is_active=True,
        dispatch_access=False,
    )
    session.add(user)
    session.commit()
    token = login(client, "no_dispatch", "test123")
    listed = client.get("/api/v1/dispatch/transport-options", headers=_headers(token))
    assert listed.status_code == 403
    created = client.post(
        "/api/v1/dispatch/transport-options",
        json={"name": "Blocked"},
        headers=_headers(token),
    )
    assert created.status_code == 403


def test_only_admin_can_cancel_dispatch_via_status(client, session, admin_token):
    _create_dispatcher(session)
    token = login(client, "dispatcher", "test123")
    dispatch = Dispatch(
        dispatch_number="DSP-CANCEL-1",
        party_type="vendor",
        product_name="Widget",
        quantity=1,
        status="pending",
    )
    session.add(dispatch)
    session.commit()
    session.refresh(dispatch)
    session.add(DispatchItem(
        dispatch_id=dispatch.id,
        item_name="Widget",
        quantity=1,
    ))
    session.commit()

    denied = client.put(
        f"/api/v1/dispatch/{dispatch.id}",
        json={"status": "cancelled"},
        headers=_headers(token),
    )
    assert denied.status_code == 403
    assert "Only admins can cancel dispatches" in denied.json()["detail"]
    session.refresh(dispatch)
    assert dispatch.status == "pending"

    allowed = client.put(
        f"/api/v1/dispatch/{dispatch.id}",
        json={"status": "cancelled"},
        headers=_headers(admin_token),
    )
    assert allowed.status_code == 200, allowed.json()
    assert allowed.json()["status"] == "cancelled"
    session.refresh(dispatch)
    assert dispatch.status == "cancelled"
