"""Exercise the discovery override migration on an existing SQLite session."""

from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import String, create_engine, inspect, text

from custom_kit.core import config
from custom_kit.core.config import Settings


def test_discovery_llm_migration_round_trip(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    database_url = f"sqlite:///{tmp_path.as_posix()}/discovery.sqlite"
    settings = Settings(_env_file=None, database_url=database_url)
    monkeypatch.setattr(config, "get_settings", lambda: settings)
    migration = Config()
    migration.set_main_option("script_location", str(Path(__file__).parents[1] / "alembic"))
    previous = "c87f5bce61ad"
    command.upgrade(migration, previous)
    engine = create_engine(database_url)
    try:
        with engine.begin() as connection:
            connection.execute(
                text(
                    """INSERT INTO discovery_sessions (
                        id, title, repo_paths, privacy_mode, llm_provider, auto_approve_commands,
                        status, messages, draft_cards, created_at, updated_at
                    ) VALUES (
                        'legacy', 'Existing', '[]', 'cloud_redacted', 'openai', 0,
                        'idle', '[]', '[]', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                    )"""
                )
            )
        command.upgrade(migration, "head")
        columns = {c["name"]: c for c in inspect(engine).get_columns("discovery_sessions")}
        for name, length in (("llm_model", 120), ("reasoning_effort", 32)):
            assert columns[name]["nullable"] is True
            column_type = columns[name]["type"]
            assert isinstance(column_type, String) and column_type.length == length
        with engine.begin() as connection:
            assert connection.execute(
                text("SELECT llm_provider, llm_model, reasoning_effort FROM discovery_sessions")
            ).one() == ("openai", None, None)
            connection.execute(
                text("UPDATE discovery_sessions SET llm_model='gpt-5.4', reasoning_effort='high'")
            )

        command.downgrade(migration, previous)
        inspector = inspect(engine)
        remaining = {c["name"] for c in inspector.get_columns("discovery_sessions")}
        assert {"llm_model", "reasoning_effort"}.isdisjoint(remaining)
        assert inspector.get_indexes("discovery_sessions")[0]["column_names"] == ["target_jd_id"]
        assert (
            inspector.get_foreign_keys("discovery_sessions")[0]["referred_table"]
            == "job_descriptions"
        )
        with engine.connect() as connection:
            assert connection.execute(
                text("SELECT id, title, llm_provider FROM discovery_sessions")
            ).one() == ("legacy", "Existing", "openai")
    finally:
        engine.dispose()
