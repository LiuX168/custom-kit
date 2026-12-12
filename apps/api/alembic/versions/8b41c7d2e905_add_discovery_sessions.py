"""Add discovery_sessions table for interactive multi-repo codebase mining.

Revision ID: 8b41c7d2e905
Revises: 4d89d91a9f31
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "8b41c7d2e905"
down_revision: str | Sequence[str] | None = "4d89d91a9f31"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "discovery_sessions",
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("repo_paths", sa.JSON(), nullable=False),
        sa.Column("author_filter", sa.String(length=200), nullable=True),
        sa.Column("target_jd_id", sa.String(length=36), nullable=True),
        sa.Column("privacy_mode", sa.String(length=32), nullable=False),
        sa.Column("llm_provider", sa.String(length=32), nullable=True),
        sa.Column("auto_approve_commands", sa.Boolean(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("messages", sa.JSON(), nullable=False),
        sa.Column("draft_cards", sa.JSON(), nullable=False),
        sa.Column("pending_approval", sa.JSON(), nullable=True),
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["target_jd_id"], ["job_descriptions.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_discovery_sessions_target_jd_id"),
        "discovery_sessions",
        ["target_jd_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_discovery_sessions_target_jd_id"), table_name="discovery_sessions")
    op.drop_table("discovery_sessions")
