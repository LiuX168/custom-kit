"""Add the reusable local candidate profile.

Revision ID: b519d8ea6c27
Revises: 8b41c7d2e905
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b519d8ea6c27"
down_revision: str | Sequence[str] | None = "8b41c7d2e905"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "candidate_profiles",
        sa.Column("profile_key", sa.String(length=32), nullable=False),
        sa.Column("full_name", sa.String(length=120), nullable=False),
        sa.Column("headline", sa.String(length=200), nullable=False),
        sa.Column("contact_line", sa.String(length=300), nullable=False),
        sa.Column("location", sa.String(length=100), nullable=False),
        sa.Column("education", sa.JSON(), nullable=False),
        sa.Column("work_experience", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("profile_key"),
    )


def downgrade() -> None:
    op.drop_table("candidate_profiles")
