"""Privacy-aware hybrid LLM router enforcing local vs cloud security boundaries."""

import json
import re
from collections.abc import Callable
from typing import TypeVar

from pydantic import BaseModel, ValidationError

from custom_kit.core.config import Settings
from custom_kit.core.exceptions import LLMProviderError, PrivacyViolationError
from custom_kit.domain.llm import (
    ChatMessage,
    CloudProviderName,
    LLMRequest,
    LLMResponse,
    LLMTaskTier,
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


def _resolve_cloud_provider(
    settings: Settings,
    override: CloudProviderName | None = None,
) -> tuple[LLMProvider, CloudProviderName]:
    selected = override or settings.cloud_llm_provider
    if selected == "auto":
        if settings.deepseek_api_key.strip():
            selected = "deepseek"
        elif settings.openai_api_key.strip():
            selected = "openai"
        elif settings.cloud_llm_api_key.strip():
            selected = "openai_compatible"
        else:
            selected = "mock"

    if selected == "deepseek":
        api_key = settings.deepseek_api_key.strip()
        if override is not None and not api_key and not is_local_url(settings.deepseek_base_url):
            raise LLMProviderError("Missing CK_DEEPSEEK_API_KEY in .env.")
        return (
            OpenAICompatibleProvider(
                base_url=settings.deepseek_base_url,
                api_key=api_key,
                model=settings.deepseek_model,
                timeout_seconds=settings.llm_timeout_seconds,
                provider_label="deepseek",
            ),
            "deepseek",
        )

    if selected == "openai":
        api_key = settings.openai_api_key.strip()
        if override is not None and not api_key and not is_local_url(settings.openai_base_url):
            raise LLMProviderError("Missing CK_OPENAI_API_KEY in .env.")
        return (
            OpenAICompatibleProvider(
                base_url=settings.openai_base_url,
                api_key=api_key,
                model=settings.openai_model,
                timeout_seconds=settings.llm_timeout_seconds,
                provider_label="openai",
            ),
            "openai",
        )

    if selected == "openai_compatible":
        api_key = settings.cloud_llm_api_key.strip()
        if override is not None and not api_key and not is_local_url(settings.cloud_llm_base_url):
            raise LLMProviderError("Missing CK_CLOUD_LLM_API_KEY in .env.")
        return (
            OpenAICompatibleProvider(
                base_url=settings.cloud_llm_base_url,
                api_key=api_key,
                model=settings.cloud_llm_model,
                timeout_seconds=settings.llm_timeout_seconds,
            ),
            "openai_compatible",
        )

    return MockLLMProvider(model=f"mock-cloud:{settings.cloud_llm_model}"), "mock"


def _describe_cloud_profiles(
    settings: Settings, active_id: CloudProviderName
) -> list[dict[str, object]]:
    profiles: list[dict[str, object]] = [
        {
            "id": "deepseek",
            "label": "DeepSeek",
            "model": settings.deepseek_model,
            "configured": bool(
                settings.deepseek_api_key.strip() or is_local_url(settings.deepseek_base_url)
            ),
            "is_default": active_id == "deepseek",
        },
        {
            "id": "openai",
            "label": "OpenAI",
            "model": settings.openai_model,
            "configured": bool(
                settings.openai_api_key.strip() or is_local_url(settings.openai_base_url)
            ),
            "is_default": active_id == "openai",
        },
    ]
    if settings.cloud_llm_provider == "openai_compatible" or settings.cloud_llm_api_key.strip():
        profiles.append(
            {
                "id": "openai_compatible",
                "label": "OpenAI-Compatible",
                "model": settings.cloud_llm_model,
                "configured": bool(
                    settings.cloud_llm_api_key.strip() or is_local_url(settings.cloud_llm_base_url)
                ),
                "is_default": active_id == "openai_compatible",
            }
        )
    return profiles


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

        resolved_cloud, active_cloud_id = _resolve_cloud_provider(settings, override=cloud_provider)
        profiles = _describe_cloud_profiles(settings, active_cloud_id)

        return cls(
            local_provider=local_provider,
            cloud_provider=resolved_cloud,
            privacy_strict_mode=settings.privacy_strict_mode,
            allow_cloud_for_sensitive=settings.privacy_allow_cloud_for_sensitive,
            audit_hook=audit_hook,
            cloud_providers=profiles,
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
            },
            "cloud_providers": self._cloud_providers,
        }
