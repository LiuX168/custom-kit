"""System diagnostics and health check service."""

from sqlalchemy import text
from sqlalchemy.orm import Session

from custom_kit import __version__
from custom_kit.core.config import Settings
from custom_kit.infrastructure.llm.router import HybridLLMRouter


def check_database_health(session: Session) -> bool:
    """Execute a lightweight SQLite/SQL probe to verify DB connectivity."""
    try:
        session.execute(text("SELECT 1"))
        return True
    except Exception:
        return False


def build_system_status(settings: Settings, session: Session) -> dict[str, object]:
    """Assemble safe, non-secret diagnostic snapshot of API, DB, and privacy routing."""
    router = HybridLLMRouter.from_settings(settings)
    db_ok = check_database_health(session)
    return {
        "app_name": settings.app_name,
        "version": __version__,
        "environment": settings.env,
        "database_ok": db_ok,
        "privacy_and_llm": router.describe_posture(),
    }
