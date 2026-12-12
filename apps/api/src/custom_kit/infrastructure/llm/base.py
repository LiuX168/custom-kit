"""Protocol definition for pluggable LLM providers."""

from typing import Protocol

from custom_kit.domain.llm import LLMRequest, LLMResponse


class LLMProvider(Protocol):
    """Minimal contract every LLM backend adapter must implement."""

    @property
    def provider_name(self) -> str:
        """Human-readable adapter identifier."""
        ...

    @property
    def model_name(self) -> str:
        """Configured model identifier."""
        ...

    @property
    def is_local(self) -> bool:
        """Whether inference runs strictly on the local machine (no external network egress)."""
        ...

    async def generate(self, request: LLMRequest) -> LLMResponse:
        """Execute a chat completion request and return a normalized response."""
        ...
