"""Store custom resume style exemplars.

Revision ID: c87f5bce61ad
Revises: b519d8ea6c27
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c87f5bce61ad"
down_revision: str | Sequence[str] | None = "b519d8ea6c27"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "resume_exemplars",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("role_category", sa.String(length=64), nullable=False),
        sa.Column("source_url", sa.String(length=1000), nullable=True),
        sa.Column("style_notes", sa.Text(), nullable=False),
        sa.Column("bullet_patterns", sa.JSON(), nullable=False),
        sa.Column("section_tips", sa.JSON(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_resume_exemplars_role_category", "resume_exemplars", ["role_category"])


def downgrade() -> None:
    op.drop_index("ix_resume_exemplars_role_category", table_name="resume_exemplars")
    op.drop_table("resume_exemplars")
