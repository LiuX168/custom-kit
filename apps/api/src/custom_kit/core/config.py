"""Application configuration backed by environment variables."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from custom_kit.domain.llm import OpenAIApiMode, ReasoningEffort

# Resolve repository root `.env` when running from `apps/api`, repo root, or Docker `/app`.
_API_ROOT = Path(__file__).resolve().parents[3]
_REPO_ROOT = _API_ROOT.parent.parent if _API_ROOT.parent.name == "apps" else _API_ROOT
_ROOT_ENV = _REPO_ROOT / ".env"
_API_ENV = _API_ROOT / ".env"
_LOCAL_ENV = Path(".env")


class Settings(BaseSettings):
    """Typed application settings with `CK_` env prefix."""

    model_config = SettingsConfigDict(
        env_prefix="CK_",
        env_file=(_ROOT_ENV, _API_ENV, _LOCAL_ENV),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Application
    app_name: str = "custom-kit"
    env: Literal["development", "test", "production"] = "development"
    log_level: str = "INFO"
    api_host: str = "127.0.0.1"
    api_port: int = 8000
    cors_origins: list[str] = Field(
        default_factory=lambda: [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:3000",
        ]
    )

    # Storage (SQLite local-first by default)
    database_url: str = "sqlite:///./data/custom_kit.db"

    # Three-Layer Privacy Firewall settings
    privacy_strict_mode: bool = True
    privacy_allow_cloud_for_sensitive: bool = False

    # Local Sensitive Tier LLM (for closed-source repo/document abstraction)
    local_llm_provider: Literal["mock", "openai_compatible"] = "mock"
    local_llm_base_url: str = "http://localhost:11434/v1"
    local_llm_api_key: str = "ollama"
    local_llm_model: str = "qwen2.5-coder:7b"

    # Cloud Reasoning Tier LLM (for sanitized JD analysis, resume tailoring & interview prep)
    # "auto" selects DeepSeek -> OpenAI -> openai_compatible -> mock based on configured API keys.
    cloud_llm_provider: Literal["auto", "mock", "deepseek", "openai", "openai_compatible"] = "mock"
    cloud_llm_base_url: str = "https://api.deepseek.com/v1"
    cloud_llm_api_key: str = ""
    cloud_llm_model: str = "deepseek-chat"

    # Named cloud provider profiles (fill API keys in `.env`; leave blank when unused)
    deepseek_api_key: str = ""
    deepseek_base_url: str = "https://api.deepseek.com/v1"
    deepseek_model: str = "deepseek-flash"
    deepseek_reasoning_effort: ReasoningEffort | None = None

    openai_api_key: str = ""
    openai_base_url: str = "https://api.openai.com/v1"
    openai_model: str = "gpt-5.4-mini"
    openai_api_mode: OpenAIApiMode = "responses"
    openai_reasoning_effort: ReasoningEffort | None = "medium"

    llm_timeout_seconds: float = 60.0

    @field_validator("openai_reasoning_effort", "deepseek_reasoning_effort", mode="before")
    @classmethod
    def normalize_effort(cls, value: object) -> object:
        """A blank setting leaves effort up to the provider. 'none' is an explicit choice."""
        if isinstance(value, str):
            return value.strip() or None
        return value


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
