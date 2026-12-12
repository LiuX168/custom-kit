"""Health check and system status endpoints."""

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from custom_kit import __version__
from custom_kit.core.config import Settings, get_settings
from custom_kit.infrastructure.db.session import get_db
from custom_kit.services.health import build_system_status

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
