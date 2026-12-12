"""Contracts for interactive multi-repository codebase discovery agent sessions."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from custom_kit.domain.llm import CloudProviderName
from custom_kit.domain.models import Language

DiscoveryPrivacyMode = Literal["cloud_direct", "cloud_redacted", "local_only"]
DiscoveryStatus = Literal["idle", "waiting_approval", "completed"]
DiscoveryEventRole = Literal["user", "assistant", "tool_call", "tool_result", "system"]


class PendingCommandApproval(BaseModel):
    """Awaiting explicit user confirmation before executing a read-only/test command."""

    tool_call_id: str = Field(min_length=1)
    repo: str = Field(min_length=1)
    command: str = Field(min_length=1)
    reason: str = ""


class DraftEvidenceCard(BaseModel):
    """Structured highlight proposed by the agent before saving to the Evidence Vault."""

    id: str = Field(min_length=1)
    title: str = Field(min_length=1, max_length=200)
    repo: str = Field(min_length=1, max_length=200)
    summary: str = Field(min_length=1, max_length=8000)
    tech_stack: list[str] = Field(default_factory=list)
    metrics: dict[str, str] = Field(default_factory=dict)
    source_refs: list[str] = Field(default_factory=list)
    saved_evidence_id: str | None = None


class DiscoveryMessage(BaseModel):
    """Persisted timeline entry for user chat, assistant answers, and tool traces."""

    id: str = Field(min_length=1)
    role: DiscoveryEventRole
    content: str = ""
    tool_name: str | None = None
    tool_call_id: str | None = None
    tool_args: dict[str, Any] | None = None
    redacted_count: int = 0
    created_at: str = ""


class DiscoverySessionCreate(BaseModel):
    """Create a multi-repo codebase discovery session."""

    model_config = ConfigDict(str_strip_whitespace=True)

    title: str | None = Field(default=None, max_length=200)
    repo_paths: list[str] = Field(min_length=1, max_length=10)
    author_filter: str | None = Field(default=None, max_length=200)
    target_jd_id: str | None = None
    privacy_mode: DiscoveryPrivacyMode = "cloud_direct"
    llm_provider: CloudProviderName | None = None
    auto_approve_commands: bool = False
    lang: Language = "zh"


class DiscoverySessionUpdate(BaseModel):
    """Update session settings between turns."""

    model_config = ConfigDict(str_strip_whitespace=True)

    title: str | None = Field(default=None, max_length=200)
    author_filter: str | None = Field(default=None, max_length=200)
    target_jd_id: str | None = None
    privacy_mode: DiscoveryPrivacyMode | None = None
    llm_provider: CloudProviderName | None = None
    auto_approve_commands: bool | None = None


class DiscoveryMessageRequest(BaseModel):
    """Send an interactive user prompt, steering note, or correction to the agent."""

    model_config = ConfigDict(str_strip_whitespace=True)

    message: str = Field(min_length=1, max_length=6000)
    llm_provider: CloudProviderName | None = None
    max_steps: int = Field(default=10, ge=1, le=20)
    lang: Language = "zh"


class CommandApprovalRequest(BaseModel):
    """Approve or deny a pending command requested by the discovery agent."""

    approved: bool
    note: str | None = Field(default=None, max_length=1000)
    llm_provider: CloudProviderName | None = None
    max_steps: int = Field(default=8, ge=1, le=20)
    lang: Language = "zh"


class DraftSaveRequest(BaseModel):
    """Optional inline edits when promoting a draft card into the Evidence Vault."""

    model_config = ConfigDict(str_strip_whitespace=True)

    title: str | None = Field(default=None, min_length=1, max_length=200)
    summary: str | None = Field(default=None, min_length=1, max_length=8000)
    tech_stack: list[str] | None = None
    metrics: dict[str, str] | None = None
    extra_aliases: dict[str, str] = Field(default_factory=dict)
    lang: Language = "zh"


class DiscoverySessionRead(BaseModel):
    """Full persisted snapshot of an interactive codebase discovery session."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    repo_paths: list[str]
    repo_aliases: dict[str, str] = Field(default_factory=dict)
    author_filter: str | None
    target_jd_id: str | None
    privacy_mode: DiscoveryPrivacyMode
    llm_provider: CloudProviderName | None
    auto_approve_commands: bool
    status: DiscoveryStatus
    messages: list[DiscoveryMessage] = Field(default_factory=list)
    draft_cards: list[DraftEvidenceCard] = Field(default_factory=list)
    pending_approval: PendingCommandApproval | None = None
    created_at: datetime
    updated_at: datetime
