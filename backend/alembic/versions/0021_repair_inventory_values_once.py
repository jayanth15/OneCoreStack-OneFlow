"""Run the inventory value repair once for every upgraded database.

Revision ID: 0021
Revises: 0020

Previously the idempotent repair in ``app.core.inventory_repair`` ran on every
application startup. Moving it into a migration keeps existing upgraded
databases fixed while avoiding a full-table scan on every boot.
"""

from typing import Sequence, Union

from alembic import op

from app.core import inventory_repair


revision: str = "0021"
down_revision: Union[str, Sequence[str], None] = "0020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    inventory_repair.repair_inventory_on_connection(conn)


def downgrade() -> None:
    # Data repair is intentionally irreversible and idempotent.
    pass
