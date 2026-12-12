"""LLM routing contracts and structured output envelopes."""

from datetime import datetime
from enum import StrEnum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, field_validator


class LLMTaskTier(StrEnum):
    """Security-aware routing tiers separating sensitive local scans from cloud reasoning."""

    LOCAL_SENSITIVE = "local_sensitive"
    CLOUD_REASONING = "cloud_reasoning"


CloudProviderName = Literal["deepseek", "openai", "openai_compatible", "mock"]
OpenAIApiMode = Literal["responses", "chat_completions"]
ReasoningEffort = Literal["none", "minimal", "low", "medium", "high", "xhigh"]


class CloudLLMOptions(BaseModel):
    """Optional cloud profile overrides shared by AI workflows and discovery sessions."""

    llm_provider: CloudProviderName | None = None
    llm_model: str | None = Field(default=None, max_length=120)
    reasoning_effort: ReasoningEffort | None = None

    @field_validator("llm_model")
    @classmethod
    def normalize_model(cls, model: str | None) -> str | None:
        return (model or "").strip() or None


class ToolCall(BaseModel):
    """Structured tool invocation emitted by an LLM."""

    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    arguments: str = "{}"
    # Only the originating adapter can replay its context. Never serialize it into a transcript.
    _provider_context: dict[object, Any] = PrivateAttr(default_factory=dict)


class ChatMessage(BaseModel):
    """Standard chat message payload with optional OpenAI-compatible tool call fields."""

    role: Literal["system", "user", "assistant", "tool"]
    content: str = ""
    tool_calls: list[ToolCall] = Field(default_factory=list)
    tool_call_id: str | None = None
    name: str | None = None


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
    tools: list[dict[str, Any]] | None = None
    temperature: float = Field(default=0.2, ge=0.0, le=2.0)
    max_tokens: int | None = Field(default=None, ge=1)
    reasoning_effort: ReasoningEffort | None = None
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
    tool_calls: list[ToolCall] = Field(default_factory=list)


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
