"""Add location and salary range to job descriptions.

Revision ID: 4d89d91a9f31
Revises: bf373fe43b08
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "4d89d91a9f31"
down_revision: str | Sequence[str] | None = "bf373fe43b08"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("job_descriptions", schema=None) as batch_op:
        batch_op.add_column(sa.Column("location", sa.String(length=100), nullable=True))
        batch_op.add_column(sa.Column("salary_range", sa.String(length=100), nullable=True))
        batch_op.create_index(
            batch_op.f("ix_job_descriptions_location"), ["location"], unique=False
        )


def downgrade() -> None:
    with op.batch_alter_table("job_descriptions", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_job_descriptions_location"))
        batch_op.drop_column("salary_range")
        batch_op.drop_column("location")
