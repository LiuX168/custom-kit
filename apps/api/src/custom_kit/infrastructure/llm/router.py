"""Privacy-aware hybrid LLM router enforcing local vs cloud security boundaries."""

import json
import re
from collections.abc import Callable
from typing import TypeVar

from pydantic import BaseModel, ValidationError

from custom_kit.core.config import Settings
from custom_kit.core.exceptions import LLMProviderError, PrivacyViolationError
from custom_kit.domain.llm import ChatMessage, LLMRequest, LLMResponse, LLMTaskTier
from custom_kit.infrastructure.llm.base import LLMProvider
from custom_kit.infrastructure.llm.mock import MockLLMProvider
from custom_kit.infrastructure.llm.openai_compatible import OpenAICompatibleProvider

SchemaT = TypeVar("SchemaT", bound=BaseModel)

_CODE_FENCE_PATTERN = re.compile(r"^```(?:json)?\s*(.*?)\s*```$", re.DOTALL)


def _strip_json_fences(raw_text: str) -> str:
    """Remove optional Markdown fenced code block wrappers around JSON payloads."""
    cleaned = raw_text.strip()
    match = _CODE_FENCE_PATTERN.match(cleaned)
    return match.group(1).strip() if match else cleaned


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
    ) -> None:
        self._local_provider = local_provider
        self._cloud_provider = cloud_provider
        self._privacy_strict_mode = privacy_strict_mode
        self._allow_cloud_for_sensitive = allow_cloud_for_sensitive
        self._audit_hook = audit_hook

    @classmethod
    def from_settings(
        cls,
        settings: Settings,
        *,
        audit_hook: Callable[[LLMRequest, LLMResponse], None] | None = None,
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

        cloud_provider: LLMProvider
        if settings.cloud_llm_provider == "openai_compatible":
            cloud_provider = OpenAICompatibleProvider(
                base_url=settings.cloud_llm_base_url,
                api_key=settings.cloud_llm_api_key,
                model=settings.cloud_llm_model,
                timeout_seconds=settings.llm_timeout_seconds,
            )
        else:
            cloud_provider = MockLLMProvider(model=f"mock-cloud:{settings.cloud_llm_model}")

        return cls(
            local_provider=local_provider,
            cloud_provider=cloud_provider,
            privacy_strict_mode=settings.privacy_strict_mode,
            allow_cloud_for_sensitive=settings.privacy_allow_cloud_for_sensitive,
            audit_hook=audit_hook,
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
        }
