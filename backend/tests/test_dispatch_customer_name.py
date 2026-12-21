"""Manual customer name on dispatch + Alembic 0023 upgrade from an existing DB."""

from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from app.core.config import settings
from tests.conftest import login


def _headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _alembic_config(database_url: str) -> Config:
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.set_main_option("sqlalchemy.url", database_url)
    return config


def test_dispatch_customer_name_create_update_search_and_clear(client, session, admin_token):
    payload = {
        "party_type": "vendor",
        "vendor_name": "Acme OEM",
        "customer_name": "  Bright Traders  ",
        "items": [{"item_name": "Widget", "quantity": 1}],
    }
    created = client.post("/api/v1/dispatch", json=payload, headers=_headers(admin_token))
    assert created.status_code == 201, created.json()
    data = created.json()
    assert data["customer_name"] == "Bright Traders"

    listed = client.get("/api/v1/dispatch", headers=_headers(admin_token)).json()["items"]
    assert next(row for row in listed if row["id"] == data["id"])["customer_name"] == "Bright Traders"

    searched = client.get("/api/v1/dispatch?search=Bright", headers=_headers(admin_token)).json()["items"]
    assert any(row["id"] == data["id"] for row in searched)

    updated = client.put(
        f"/api/v1/dispatch/{data['id']}",
        json={"customer_name": "  New Customer  "},
        headers=_headers(admin_token),
    )
    assert updated.status_code == 200, updated.json()
    assert updated.json()["customer_name"] == "New Customer"

    cleared = client.put(
        f"/api/v1/dispatch/{data['id']}",
        json={"customer_name": ""},
        headers=_headers(admin_token),
    )
    assert cleared.status_code == 200, cleared.json()
    assert cleared.json()["customer_name"] is None


def test_migration_0023_adds_customer_name_to_existing_dispatch_table(tmp_path, monkeypatch):
    path = tmp_path / "existing-before-0023.db"
    url = f"sqlite:///{path}"
    engine = create_engine(url)
    with engine.begin() as connection:
        connection.execute(text("""
            CREATE TABLE dispatch (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                dispatch_number TEXT NOT NULL UNIQUE,
                party_type TEXT NOT NULL DEFAULT 'vendor',
                product_name TEXT NOT NULL DEFAULT '',
                quantity REAL NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'pending'
            )
        """))
        connection.execute(text(
            "INSERT INTO dispatch (dispatch_number, product_name, quantity, status) "
            "VALUES ('DSP-OLD-1', 'Widget', 2, 'pending')"
        ))

    monkeypatch.setattr(settings, "database_url", url)
    config = _alembic_config(url)
    command.stamp(config, "0022")
    command.upgrade(config, "head")

    with engine.connect() as connection:
        columns = {row[1] for row in connection.execute(text("PRAGMA table_info(dispatch)"))}
        old_row = connection.execute(text(
            "SELECT dispatch_number, customer_name FROM dispatch WHERE dispatch_number = 'DSP-OLD-1'"
        )).one()
        revision = connection.execute(text("SELECT version_num FROM alembic_version")).scalar_one()

    assert "customer_name" in columns
    assert old_row == ("DSP-OLD-1", None)
    assert revision == "0023"

    command.downgrade(config, "0022")
    with engine.connect() as connection:
        downgraded_columns = {row[1] for row in connection.execute(text("PRAGMA table_info(dispatch)"))}
    assert "customer_name" not in downgraded_columns
