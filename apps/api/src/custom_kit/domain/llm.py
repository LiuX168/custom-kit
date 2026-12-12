"""LLM routing contracts and structured output envelopes."""

from datetime import datetime
from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class LLMTaskTier(StrEnum):
    """Security-aware routing tiers separating sensitive local scans from cloud reasoning."""

    LOCAL_SENSITIVE = "local_sensitive"
    CLOUD_REASONING = "cloud_reasoning"


CloudProviderName = Literal["deepseek", "openai", "openai_compatible", "mock"]


class ChatMessage(BaseModel):
    """Standard chat message payload."""

    role: Literal["system", "user", "assistant"]
    content: str


class LLMUsage(BaseModel):
    """Token consumption accounting for observability and cost tracking."""

    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0


class LLMRequest(BaseModel):
    """Unified generation request passed through the LLMRouter."""

    tier: LLMTaskTier
    task_name: str = Field(min_length=1, description="Audit identifier, e.g. jd_parse")
    messages: list[ChatMessage] = Field(min_length=1)
    temperature: float = Field(default=0.2, ge=0.0, le=2.0)
    max_tokens: int | None = Field(default=None, ge=1)
    sanitized_approved: bool = Field(
        default=False,
        description="Explicitly certifies that user-sensitive payloads passed privacy redaction",
    )


class LLMResponse(BaseModel):
    """Unified generation response returned by any LLMProvider."""

    content: str
    model: str
    provider: str
    tier: LLMTaskTier
    usage: LLMUsage = Field(default_factory=LLMUsage)


class LLMAuditLogRead(BaseModel):
    """Routing and usage metadata, excluding prompt and response content."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    task_name: str
    tier: LLMTaskTier
    provider: str
    model: str
    sanitized_approved: bool
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    created_at: datetime
