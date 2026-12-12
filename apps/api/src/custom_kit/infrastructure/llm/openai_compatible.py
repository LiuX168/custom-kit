"""Unified OpenAI-compatible HTTP provider supporting DeepSeek, Qwen, OpenAI, vLLM, and Ollama."""

from typing import Any
from urllib.parse import urlparse

import httpx

from custom_kit.core.exceptions import LLMProviderError
from custom_kit.domain.llm import LLMRequest, LLMResponse, LLMUsage

_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "host.docker.internal"}
_REASONING_MODEL_PREFIXES = ("o1", "o3", "o4", "gpt-5")


def _uses_reasoning_params(model: str) -> bool:
    """OpenAI reasoning models omit temperature and expect max_completion_tokens."""
    name = model.strip().rsplit("/", 1)[-1].lower()
    return name.startswith(_REASONING_MODEL_PREFIXES)


def is_local_url(base_url: str) -> bool:
    """Return True when the target endpoint resolves to a loopback/local host."""
    parsed = urlparse(base_url)
    hostname = (parsed.hostname or "").lower()
    return hostname in _LOCAL_HOSTS


class OpenAICompatibleProvider:
    """Lightweight, transparent HTTP client for OpenAI-compatible `/chat/completions` endpoints."""

    def __init__(
        self,
        *,
        base_url: str,
        api_key: str,
        model: str,
        timeout_seconds: float = 60.0,
        provider_label: str | None = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._api_key = api_key
        self._model = model
        self._timeout = timeout_seconds
        self._provider_label = provider_label

    @property
    def provider_name(self) -> str:
        if self._provider_label:
            return self._provider_label
        return "ollama_local" if self.is_local else "openai_compatible"

    @property
    def model_name(self) -> str:
        return self._model

    @property
    def is_local(self) -> bool:
        return is_local_url(self._base_url)

    async def generate(self, request: LLMRequest) -> LLMResponse:
        if not self.is_local and not self._api_key:
            raise LLMProviderError(
                f"Missing API key for remote OpenAI-compatible endpoint ({self._base_url})."
            )

        endpoint = f"{self._base_url}/chat/completions"
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if self._api_key:
            headers["Authorization"] = f"Bearer {self._api_key}"

        body: dict[str, Any] = {
            "model": self._model,
            "messages": [{"role": m.role, "content": m.content} for m in request.messages],
        }
        if _uses_reasoning_params(self._model):
            if request.max_tokens is not None:
                body["max_completion_tokens"] = request.max_tokens
        else:
            body["temperature"] = request.temperature
            if request.max_tokens is not None:
                body["max_tokens"] = request.max_tokens

        try:
            async with httpx.AsyncClient(timeout=self._timeout) as client:
                response = await client.post(endpoint, headers=headers, json=body)
                response.raise_for_status()
                data = response.json()
        except httpx.HTTPError as exc:
            raise LLMProviderError(f"LLM HTTP request failed: {exc}") from exc
        except ValueError as exc:
            raise LLMProviderError(f"LLM returned invalid JSON payload: {exc}") from exc

        try:
            content = str(data["choices"][0]["message"]["content"])
        except (KeyError, IndexError, TypeError) as exc:
            raise LLMProviderError(
                "Unexpected LLM response schema: missing message content"
            ) from exc

        raw_usage = data.get("usage") or {}
        usage = LLMUsage(
            prompt_tokens=int(raw_usage.get("prompt_tokens", 0)),
            completion_tokens=int(raw_usage.get("completion_tokens", 0)),
            total_tokens=int(raw_usage.get("total_tokens", 0)),
        )
        return LLMResponse(
            content=content,
            model=str(data.get("model", self._model)),
            provider=self.provider_name,
            tier=request.tier,
            usage=usage,
        )
