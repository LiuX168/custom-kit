"""Database engine, SQLite pragmas, and FastAPI session dependency."""

from collections.abc import Generator
from pathlib import Path
from typing import Any

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker

from custom_kit.core.config import Settings, get_settings


def ensure_sqlite_directory(database_url: str) -> None:
    """Create parent directory for file-backed SQLite databases if missing."""
    url = make_url(database_url)
    if url.drivername.startswith("sqlite") and url.database and url.database != ":memory:":
        db_path = Path(url.database)
        db_path.parent.mkdir(parents=True, exist_ok=True)


def build_engine(database_url: str) -> Engine:
    """Create SQLAlchemy engine with local-first SQLite optimizations."""
    ensure_sqlite_directory(database_url)
    url = make_url(database_url)
    connect_args: dict[str, Any] = {}
    if url.drivername.startswith("sqlite"):
        connect_args["check_same_thread"] = False

    engine = create_engine(
        database_url,
        connect_args=connect_args,
        future=True,
    )

    if url.drivername.startswith("sqlite"):

        @event.listens_for(engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection: Any, _connection_record: Any) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            if url.database != ":memory:":
                cursor.execute("PRAGMA journal_mode=WAL")
            cursor.close()

    return engine


class DatabaseManager:
    """Holds engine and session factory so tests can cleanly override DB instances."""

    def __init__(self, settings: Settings) -> None:
        self.engine = build_engine(settings.database_url)
        self.session_factory = sessionmaker(
            bind=self.engine,
            autoflush=False,
            autocommit=False,
            expire_on_commit=False,
        )

    def get_session(self) -> Generator[Session, None, None]:
        """Yield a scoped SQLAlchemy session."""
        session = self.session_factory()
        try:
            yield session
        finally:
            session.close()


_default_db_manager: DatabaseManager | None = None


def get_db_manager() -> DatabaseManager:
    """Return singleton DatabaseManager initialized from app settings."""
    global _default_db_manager
    if _default_db_manager is None:
        _default_db_manager = DatabaseManager(get_settings())
    return _default_db_manager


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency providing a request-scoped database session."""
    yield from get_db_manager().get_session()
