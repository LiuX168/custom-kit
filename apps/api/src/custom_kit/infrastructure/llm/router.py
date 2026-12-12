"""Privacy-aware hybrid LLM router enforcing local vs cloud security boundaries."""

import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TypeVar, get_args

from pydantic import BaseModel, ValidationError

from custom_kit.core.config import Settings
from custom_kit.core.exceptions import LLMProviderError, PrivacyViolationError
from custom_kit.domain.llm import (
    ChatMessage,
    CloudProviderName,
    LLMRequest,
    LLMResponse,
    LLMTaskTier,
    OpenAIApiMode,
    ReasoningEffort,
)
from custom_kit.infrastructure.llm.base import LLMProvider
from custom_kit.infrastructure.llm.mock import MockLLMProvider
from custom_kit.infrastructure.llm.openai_compatible import OpenAICompatibleProvider, is_local_url

SchemaT = TypeVar("SchemaT", bound=BaseModel)

_THINK_BLOCK_PATTERN = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)
_CODE_FENCE_PATTERN = re.compile(r"^```(?:json)?\s*(.*?)\s*```$", re.DOTALL)


def _strip_json_fences(raw_text: str) -> str:
    """Remove optional reasoning blocks and Markdown code fences around JSON payloads."""
    cleaned = _THINK_BLOCK_PATTERN.sub("", raw_text).strip()
    match = _CODE_FENCE_PATTERN.match(cleaned)
    return match.group(1).strip() if match else cleaned


@dataclass(frozen=True)
class _CloudProfile:
    """Use one source for provider construction and the public model picker."""

    id: CloudProviderName
    label: str
    api_key_env: str
    api_key: str = field(repr=False)
    base_url: str = field(repr=False)
    model: str
    presets: tuple[str, ...] = ()
    api_mode: OpenAIApiMode = "chat_completions"
    reasoning_effort: ReasoningEffort | None = None
    supported_efforts: tuple[ReasoningEffort, ...] = ()

    @property
    def configured(self) -> bool:
        return bool(self.api_key or is_local_url(self.base_url))

    def describe(self, active_id: CloudProviderName) -> dict[str, object]:
        return {
            "id": self.id,
            "label": self.label,
            "model": self.model,
            "available_models": list(dict.fromkeys((self.model, *self.presets))),
            "api_mode": self.api_mode,
            "reasoning_effort": self.reasoning_effort,
            "supported_efforts": list(self.supported_efforts),
            "configured": self.configured,
            "is_default": self.id == active_id,
        }


def _cloud_profiles(settings: Settings) -> tuple[_CloudProfile, ...]:
    # Order determines auto selection when multiple keys are configured.
    return (
        _CloudProfile(
            id="deepseek",
            label="DeepSeek",
            api_key_env="CK_DEEPSEEK_API_KEY",
            api_key=settings.deepseek_api_key.strip(),
            base_url=settings.deepseek_base_url,
            model=settings.deepseek_model,
            presets=("deepseek-flash", "deepseek-v4-pro", "deepseek-chat", "deepseek-reasoner"),
            reasoning_effort=settings.deepseek_reasoning_effort,
            supported_efforts=("low", "medium", "high"),
        ),
        _CloudProfile(
            id="openai",
            label="OpenAI",
            api_key_env="CK_OPENAI_API_KEY",
            api_key=settings.openai_api_key.strip(),
            base_url=settings.openai_base_url,
            model=settings.openai_model,
            presets=(
                "gpt-5.4-mini",
                "gpt-5.4",
                "gpt-5.4-nano",
                "gpt-5.4-pro",
                "gpt-5.2",
                "gpt-4.1",
            ),
            api_mode=settings.openai_api_mode,
            reasoning_effort=settings.openai_reasoning_effort,
            supported_efforts=get_args(ReasoningEffort),
        ),
        _CloudProfile(
            id="openai_compatible",
            label="OpenAI-Compatible",
            api_key_env="CK_CLOUD_LLM_API_KEY",
            api_key=settings.cloud_llm_api_key.strip(),
            base_url=settings.cloud_llm_base_url,
            model=settings.cloud_llm_model,
        ),
    )


def _resolve_cloud_provider(
    settings: Settings,
    profiles: tuple[_CloudProfile, ...],
    *,
    override: CloudProviderName | None,
    cloud_model: str | None,
    reasoning_effort: ReasoningEffort | None,
) -> tuple[LLMProvider, CloudProviderName]:
    selected = override or settings.cloud_llm_provider
    if selected == "auto":
        selected = next((profile.id for profile in profiles if profile.api_key), "mock")

    model = (cloud_model or "").strip()
    if selected == "mock":
        return MockLLMProvider(model=model or f"mock-cloud:{settings.cloud_llm_model}"), "mock"

    profile = next(profile for profile in profiles if profile.id == selected)
    if override is not None and not profile.configured:
        raise LLMProviderError(f"Missing {profile.api_key_env} in .env.")

    provider = OpenAICompatibleProvider(
        base_url=profile.base_url,
        api_key=profile.api_key,
        model=model or profile.model,
        timeout_seconds=settings.llm_timeout_seconds,
        provider_label=None if selected == "openai_compatible" else selected,
        api_mode=profile.api_mode,
        default_reasoning_effort=reasoning_effort or profile.reasoning_effort,
    )
    return provider, profile.id


class HybridLLMRouter:
    """Routes requests by security tier and enforces privacy firewall guardrails."""

    def __init__(
        self,
        *,
        local_provider: LLMProvider,
        cloud_provider: LLMProvider,
        privacy_strict_mode: bool = True,
        allow_cloud_for_sensitive: bool = False,
        audit_hook: Callable[[LLMRequest, LLMResponse], None] | None = None,
        cloud_providers: list[dict[str, object]] | None = None,
    ) -> None:
        self._local_provider = local_provider
        self._cloud_provider = cloud_provider
        self._privacy_strict_mode = privacy_strict_mode
        self._allow_cloud_for_sensitive = allow_cloud_for_sensitive
        self._audit_hook = audit_hook
        self._cloud_providers = cloud_providers or []

    @classmethod
    def from_settings(
        cls,
        settings: Settings,
        *,
        audit_hook: Callable[[LLMRequest, LLMResponse], None] | None = None,
        cloud_provider: CloudProviderName | None = None,
        cloud_model: str | None = None,
        reasoning_effort: ReasoningEffort | None = None,
    ) -> "HybridLLMRouter":
        """Build a router instance directly from typed application settings."""
        local_provider: LLMProvider
        if settings.local_llm_provider == "openai_compatible":
            local_provider = OpenAICompatibleProvider(
                base_url=settings.local_llm_base_url,
                api_key=settings.local_llm_api_key,
                model=settings.local_llm_model,
                timeout_seconds=settings.llm_timeout_seconds,
            )
        else:
            local_provider = MockLLMProvider(model=f"mock-local:{settings.local_llm_model}")

        profiles = _cloud_profiles(settings)
        resolved_cloud, active_cloud_id = _resolve_cloud_provider(
            settings,
            profiles,
            override=cloud_provider,
            cloud_model=cloud_model,
            reasoning_effort=reasoning_effort,
        )

        return cls(
            local_provider=local_provider,
            cloud_provider=resolved_cloud,
            privacy_strict_mode=settings.privacy_strict_mode,
            allow_cloud_for_sensitive=settings.privacy_allow_cloud_for_sensitive,
            audit_hook=audit_hook,
            cloud_providers=[
                profile.describe(active_cloud_id)
                for profile in profiles
                if profile.id != "openai_compatible"
                or profile.configured
                or profile.id in (settings.cloud_llm_provider, active_cloud_id)
            ],
        )

    def _select_provider(self, request: LLMRequest) -> LLMProvider:
        if request.tier == LLMTaskTier.LOCAL_SENSITIVE:
            provider = self._local_provider
            if (
                self._privacy_strict_mode
                and not self._allow_cloud_for_sensitive
                and not provider.is_local
            ):
                raise PrivacyViolationError(
                    "LOCAL_SENSITIVE tier cannot route to a non-local endpoint when "
                    "CK_PRIVACY_STRICT_MODE=true. Configure a local Ollama/vLLM endpoint or "
                    "explicitly opt in via CK_PRIVACY_ALLOW_CLOUD_FOR_SENSITIVE=true."
                )
            return provider

        provider = self._cloud_provider
        if self._privacy_strict_mode and not provider.is_local and not request.sanitized_approved:
            raise PrivacyViolationError(
                "Cloud LLM request blocked by Privacy Firewall: set sanitized_approved=True "
                "after passing redaction and user confirmation."
            )
        return provider

    async def generate(self, request: LLMRequest) -> LLMResponse:
        """Route request after privacy validation."""
        provider = self._select_provider(request)
        response = await provider.generate(request)
        if self._audit_hook is not None:
            self._audit_hook(request, response)
        return response

    async def generate_structured(
        self,
        request: LLMRequest,
        schema: type[SchemaT],
    ) -> tuple[SchemaT, LLMResponse]:
        """Request JSON conforming to a Pydantic model and validate strictly."""
        schema_json = json.dumps(schema.model_json_schema(), ensure_ascii=False)
        instruction = ChatMessage(
            role="system",
            content=(
                "Return ONLY a valid JSON object strictly matching this JSON Schema "
                f"(no markdown prose): {schema_json}"
            ),
        )
        enriched_request = request.model_copy(update={"messages": [instruction, *request.messages]})
        response = await self.generate(enriched_request)
        cleaned = _strip_json_fences(response.content)
        try:
            parsed = schema.model_validate_json(cleaned)
        except ValidationError as exc:
            raise LLMProviderError(
                f"Structured output validation failed for {schema.__name__}: {exc}"
            ) from exc
        return parsed, response

    def describe_posture(self) -> dict[str, object]:
        """Return non-secret routing & privacy posture metadata for status/doctor commands."""
        return {
            "privacy_strict_mode": self._privacy_strict_mode,
            "allow_cloud_for_sensitive": self._allow_cloud_for_sensitive,
            "local_tier": {
                "provider": self._local_provider.provider_name,
                "model": self._local_provider.model_name,
                "is_local": self._local_provider.is_local,
            },
            "cloud_tier": {
                "provider": self._cloud_provider.provider_name,
                "model": self._cloud_provider.model_name,
                "is_local": self._cloud_provider.is_local,
                "api_mode": getattr(self._cloud_provider, "api_mode", "mock"),
                "reasoning_effort": getattr(self._cloud_provider, "default_reasoning_effort", None),
            },
            "cloud_providers": self._cloud_providers,
        }
