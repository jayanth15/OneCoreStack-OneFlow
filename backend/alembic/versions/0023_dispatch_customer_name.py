"""Add manual customer name column to dispatch.

Revision ID: 0023
Revises: 0022
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "0023"
down_revision: Union[str, Sequence[str], None] = "0022"
branch_labels = None
depends_on = None


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _columns(table: str) -> set[str]:
    if table not in _tables():
        return set()
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    if "dispatch" in _tables() and "customer_name" not in _columns("dispatch"):
        with op.batch_alter_table("dispatch") as batch_op:
            batch_op.add_column(sa.Column("customer_name", sa.String(), nullable=True))


def downgrade() -> None:
    if "dispatch" in _tables() and "customer_name" in _columns("dispatch"):
        with op.batch_alter_table("dispatch") as batch_op:
            batch_op.drop_column("customer_name")
