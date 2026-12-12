"""Health check and system status endpoints."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from custom_kit import __version__
from custom_kit.core.config import Settings, get_settings
from custom_kit.domain.llm import LLMAuditLogRead
from custom_kit.infrastructure.db.session import get_db
from custom_kit.services.health import build_system_status, list_audit_logs

router = APIRouter()


@router.get("/health")
def health_check() -> dict[str, str]:
    """Liveness probe for local checks and container orchestration."""
    return {"status": "ok", "version": __version__}


@router.get("/system/status")
def system_status(
    settings: Annotated[Settings, Depends(get_settings)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, object]:
    """Inspect database health, privacy firewall posture, and active LLM tiers."""
    return build_system_status(settings=settings, session=db)


@router.get("/system/audit-logs", response_model=list[LLMAuditLogRead])
def get_audit_logs(
    db: Annotated[Session, Depends(get_db)],
    task_name: str | None = Query(default=None),
    tier: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> list[LLMAuditLogRead]:
    """List metadata for recent LLM calls, newest first."""
    return list_audit_logs(db, task_name=task_name, tier=tier, limit=limit, offset=offset)
