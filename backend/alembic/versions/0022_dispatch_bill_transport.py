"""Add dispatch Bill No./Transport fields and configurable transport options.

Revision ID: 0022
Revises: 0021
"""

from datetime import datetime, timezone
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "0022"
down_revision: Union[str, Sequence[str], None] = "0021"
branch_labels = None
depends_on = None

DEFAULT_TRANSPORT_OPTIONS = (
    "AKE",
    "NSS",
    "VRL",
    "Pathindia",
    "A1 Transport",
    "Navata Transport",
    "Jasmine",
    "Nava Mata Transport",
    "Spartan Transport",
    "TCI",
    "SRMP",
    "Kerala Road Service",
    "Ekadantha Transport",
    "Professional Courier",
    "DTDC Courier",
    "Speed Post Courier",
    "Delhivery Courier",
)


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _columns(table: str) -> set[str]:
    if table not in _tables():
        return set()
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    # ── Dispatch fields ───────────────────────────────────────────
    dispatch_cols = _columns("dispatch")
    if "dispatch" in _tables() and "bill_no" not in dispatch_cols:
        with op.batch_alter_table("dispatch") as batch_op:
            batch_op.add_column(sa.Column("bill_no", sa.String(), nullable=True))
    if "dispatch" in _tables() and "transport" not in dispatch_cols:
        with op.batch_alter_table("dispatch") as batch_op:
            batch_op.add_column(sa.Column("transport", sa.String(), nullable=True))

    # ── Transport options table ───────────────────────────────────
    if "transport_option" not in _tables():
        op.create_table(
            "transport_option",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("name", sa.String(), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("1")),
            sa.Column("created_by", sa.String(), nullable=True),
            sa.Column("created_at", sa.String(), nullable=True),
        )
        op.create_index("ix_transport_option_name", "transport_option", ["name"], unique=True)

    # Seed defaults idempotently (case-insensitive check so a manually added
    # variant of a default name is not duplicated).
    bind = op.get_bind()
    created_at = datetime.now(timezone.utc).isoformat()
    for name in DEFAULT_TRANSPORT_OPTIONS:
        existing = bind.execute(
            sa.text("SELECT id FROM transport_option WHERE LOWER(name) = LOWER(:name)"),
            {"name": name},
        ).first()
        if existing:
            continue
        bind.execute(
            sa.text(
                "INSERT INTO transport_option (name, is_active, created_by, created_at) "
                "VALUES (:name, :active, :created_by, :created_at)"
            ),
            {"name": name, "active": True, "created_by": "system", "created_at": created_at},
        )


def downgrade() -> None:
    if "transport_option" in _tables():
        indexes = {i["name"] for i in sa.inspect(op.get_bind()).get_indexes("transport_option")}
        if "ix_transport_option_name" in indexes:
            op.drop_index("ix_transport_option_name", table_name="transport_option")
        op.drop_table("transport_option")
    dispatch_cols = _columns("dispatch")
    if "dispatch" in _tables():
        with op.batch_alter_table("dispatch") as batch_op:
            if "transport" in dispatch_cols:
                batch_op.drop_column("transport")
            if "bill_no" in dispatch_cols:
                batch_op.drop_column("bill_no")
