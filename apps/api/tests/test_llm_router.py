"""Unit tests verifying Privacy Firewall routing boundaries and structured LLM outputs."""

import pytest
from pydantic import BaseModel

from custom_kit.core.config import _ROOT_ENV, Settings
from custom_kit.core.exceptions import LLMProviderError, PrivacyViolationError
from custom_kit.domain.llm import ChatMessage, LLMRequest, LLMResponse, LLMTaskTier
from custom_kit.infrastructure.llm.mock import MockLLMProvider
from custom_kit.infrastructure.llm.openai_compatible import (
    OpenAICompatibleProvider,
    _uses_reasoning_params,
    is_local_url,
)
from custom_kit.infrastructure.llm.router import HybridLLMRouter, _strip_json_fences


class _FakeRemoteProvider:
    """Stub remote provider to verify privacy firewall enforcement without real HTTP calls."""

    def __init__(self, reply: str = '{"summary": "ok", "skills": ["Python"]}') -> None:
        self._reply = reply
        self.called = False

    @property
    def provider_name(self) -> str:
        return "fake_remote"

    @property
    def model_name(self) -> str:
        return "fake-cloud-model"

    @property
    def is_local(self) -> bool:
        return False

    async def generate(self, request: LLMRequest) -> LLMResponse:
        self.called = True
        return LLMResponse(
            content=self._reply,
            model=self.model_name,
            provider=self.provider_name,
            tier=request.tier,
        )


class _ParsedSkillsSchema(BaseModel):
    summary: str
    skills: list[str]


def test_root_env_resolves_to_repository_root() -> None:
    assert _ROOT_ENV.name == ".env"
    assert (_ROOT_ENV.parent / ".env.example").is_file()


def test_is_local_url_detection() -> None:
    assert is_local_url("http://localhost:11434/v1") is True
    assert is_local_url("http://127.0.0.1:11434/v1") is True
    assert is_local_url("https://api.deepseek.com/v1") is False
    assert is_local_url("https://api.openai.com/v1") is False


async def test_local_sensitive_blocks_misconfigured_remote_provider() -> None:
    remote_provider = OpenAICompatibleProvider(
        base_url="https://api.deepseek.com/v1",
        api_key="sk-test",
        model="deepseek-chat",
    )
    router = HybridLLMRouter(
        local_provider=remote_provider,
        cloud_provider=MockLLMProvider(),
        privacy_strict_mode=True,
        allow_cloud_for_sensitive=False,
    )
    req = LLMRequest(
        tier=LLMTaskTier.LOCAL_SENSITIVE,
        task_name="scan_closed_source_repo",
        messages=[ChatMessage(role="user", content="proprietary repo summary")],
    )

    with pytest.raises(PrivacyViolationError):
        await router.generate(req)


async def test_cloud_reasoning_requires_sanitized_approval_in_strict_mode() -> None:
    fake_cloud = _FakeRemoteProvider()
    router = HybridLLMRouter(
        local_provider=MockLLMProvider(),
        cloud_provider=fake_cloud,
        privacy_strict_mode=True,
    )
    unapproved_req = LLMRequest(
        tier=LLMTaskTier.CLOUD_REASONING,
        task_name="tailor_resume",
        messages=[ChatMessage(role="user", content="unreviewed payload")],
        sanitized_approved=False,
    )

    with pytest.raises(PrivacyViolationError):
        await router.generate(unapproved_req)
    assert fake_cloud.called is False

    approved_req = unapproved_req.model_copy(update={"sanitized_approved": True})
    response = await router.generate(approved_req)
    assert fake_cloud.called is True
    assert response.provider == "fake_remote"


async def test_generate_structured_parses_fenced_json() -> None:
    fake_cloud = _FakeRemoteProvider(
        reply='```json\n{"summary": "Strong SDET fit", "skills": ["Python", "Playwright"]}\n```'
    )
    router = HybridLLMRouter(
        local_provider=MockLLMProvider(),
        cloud_provider=fake_cloud,
        privacy_strict_mode=True,
    )
    req = LLMRequest(
        tier=LLMTaskTier.CLOUD_REASONING,
        task_name="parse_jd",
        messages=[ChatMessage(role="user", content="JSON_SCHEMA_REQUEST")],
        sanitized_approved=True,
    )

    parsed, response = await router.generate_structured(req, _ParsedSkillsSchema)
    assert parsed.summary == "Strong SDET fit"
    assert parsed.skills == ["Python", "Playwright"]
    assert response.provider == "fake_remote"


async def test_generate_structured_raises_on_invalid_schema() -> None:
    fake_cloud = _FakeRemoteProvider(reply="not valid json at all")
    router = HybridLLMRouter(
        local_provider=MockLLMProvider(),
        cloud_provider=fake_cloud,
        privacy_strict_mode=True,
    )
    req = LLMRequest(
        tier=LLMTaskTier.CLOUD_REASONING,
        task_name="parse_jd",
        messages=[ChatMessage(role="user", content="parse this")],
        sanitized_approved=True,
    )

    with pytest.raises(LLMProviderError):
        await router.generate_structured(req, _ParsedSkillsSchema)


def test_strip_json_fences_handles_think_blocks() -> None:
    raw = '<think>reasoning steps</think>\n```json\n{"summary": "ok", "skills": ["Go"]}\n```'
    assert _strip_json_fences(raw) == '{"summary": "ok", "skills": ["Go"]}'


def test_uses_reasoning_params_detects_openai_reasoning_models() -> None:
    assert _uses_reasoning_params("gpt-4o-mini") is False
    assert _uses_reasoning_params("deepseek-chat") is False
    assert _uses_reasoning_params("gpt-5-mini") is True
    assert _uses_reasoning_params("o4-mini") is True
    assert _uses_reasoning_params("openai/o3-mini") is True


def test_from_settings_resolves_deepseek_openai_and_auto() -> None:
    base = Settings(
        _env_file=None,
        cloud_llm_provider="auto",
        deepseek_api_key="",
        openai_api_key="",
        cloud_llm_api_key="",
    )
    mock_router = HybridLLMRouter.from_settings(base)
    posture = mock_router.describe_posture()
    assert posture["cloud_tier"]["provider"] == "mock"  # type: ignore[index]
    profiles = posture["cloud_providers"]
    assert isinstance(profiles, list)
    assert [p["id"] for p in profiles] == ["deepseek", "openai"]
    assert all(p["configured"] is False for p in profiles)

    both = Settings(
        _env_file=None,
        cloud_llm_provider="auto",
        deepseek_api_key="sk-ds-test",
        deepseek_model="deepseek-chat",
        openai_api_key="sk-oa-test",
        openai_model="gpt-4.1-mini",
    )
    auto_router = HybridLLMRouter.from_settings(both)
    assert auto_router.describe_posture()["cloud_tier"] == {
        "provider": "deepseek",
        "model": "deepseek-chat",
        "is_local": False,
    }

    openai_router = HybridLLMRouter.from_settings(both, cloud_provider="openai")
    assert openai_router.describe_posture()["cloud_tier"] == {
        "provider": "openai",
        "model": "gpt-4.1-mini",
        "is_local": False,
    }


def test_from_settings_rejects_unconfigured_explicit_provider() -> None:
    settings = Settings(
        _env_file=None,
        cloud_llm_provider="auto",
        deepseek_api_key="",
        openai_api_key="",
    )
    with pytest.raises(LLMProviderError, match="CK_OPENAI_API_KEY"):
        HybridLLMRouter.from_settings(settings, cloud_provider="openai")
    with pytest.raises(LLMProviderError, match="CK_DEEPSEEK_API_KEY"):
        HybridLLMRouter.from_settings(settings, cloud_provider="deepseek")
