"""Shared pytest fixtures providing isolated in-memory SQLite and FastAPI TestClient."""

from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from custom_kit.core.config import Settings, get_settings
from custom_kit.infrastructure.db import tables as _tables  # noqa: F401
from custom_kit.infrastructure.db.base import Base
from custom_kit.infrastructure.db.session import get_db
from custom_kit.main import create_app


@pytest.fixture()
def test_settings() -> Settings:
    """Return isolated test settings with strict privacy and deterministic mock providers."""
    return Settings(
        env="test",
        database_url="sqlite:///:memory:",
        privacy_strict_mode=True,
        privacy_allow_cloud_for_sensitive=False,
        local_llm_provider="mock",
        cloud_llm_provider="mock",
    )


@pytest.fixture()
def db_session() -> Generator[Session, None, None]:
    """Create a fresh in-memory SQLite schema per test function."""
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    session_local = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    session = session_local()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


@pytest.fixture()
def client(
    test_settings: Settings,
    db_session: Session,
) -> Generator[TestClient, None, None]:
    """Provide FastAPI TestClient wired to the isolated test DB and settings."""
    app = create_app(settings=test_settings)

    def _override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = _override_get_db
    app.dependency_overrides[get_settings] = lambda: test_settings

    with TestClient(app) as test_client:
        yield test_client
