"""Persist model and reasoning effort overrides for discovery sessions.

Revision ID: d68ad2bb89e4
Revises: c87f5bce61ad
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d68ad2bb89e4"
down_revision: str | Sequence[str] | None = "c87f5bce61ad"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("discovery_sessions") as batch_op:
        batch_op.add_column(sa.Column("llm_model", sa.String(length=120), nullable=True))
        batch_op.add_column(sa.Column("reasoning_effort", sa.String(length=32), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("discovery_sessions") as batch_op:
        batch_op.drop_column("reasoning_effort")
        batch_op.drop_column("llm_model")
