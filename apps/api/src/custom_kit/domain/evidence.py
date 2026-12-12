"""Local evidence ingestion, review, and metric interview contracts."""

from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from custom_kit.core.exceptions import PrivacyViolationError
from custom_kit.domain.models import EvidenceSourceType, Language, PrivacyApprovalStatus
from custom_kit.domain.privacy import RedactionPreviewResponse


class GitScanRequest(BaseModel):
    """Bounded scan of a local Git working tree."""

    repo_path: str = Field(min_length=1, max_length=1000)
    author_filter: str | None = Field(default=None, max_length=200)
    max_commits: int = Field(default=100, ge=1, le=500)
    title: str | None = Field(default=None, max_length=200)
    extra_aliases: dict[str, str] = Field(default_factory=dict)
    lang: Language = "en"


class EvidenceCreate(BaseModel):
    """Text supplied locally for redaction and review."""

    title: str = Field(min_length=1, max_length=200)
    source_type: EvidenceSourceType = EvidenceSourceType.MARKDOWN_DOC
    source_ref: str = Field(min_length=1, max_length=1000)
    raw_content: str = Field(min_length=1)
    tech_stack: list[str] = Field(default_factory=list)
    metrics: dict[str, str] = Field(default_factory=dict)
    extra_aliases: dict[str, str] = Field(default_factory=dict)
    lang: Language = "en"


class EvidenceUpdate(BaseModel):
    """Partial edits to an evidence card."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    sanitized_summary: str | None = None
    tech_stack: list[str] | None = None
    metrics: dict[str, str] | None = None


class EvidenceApprovalUpdate(BaseModel):
    """Explicit review decision for the current evidence card."""

    privacy_status: PrivacyApprovalStatus


class MetricPrompt(BaseModel):
    """A follow-up question for one missing engineering metric."""

    metric_key: str
    question: str
    rationale: str


class EvidenceRead(BaseModel):
    """Local card including provenance that must stay on this device."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    source_type: EvidenceSourceType
    source_ref: str
    raw_local_metadata: dict[str, Any]
    sanitized_summary: str
    tech_stack: list[str]
    metrics: dict[str, str]
    privacy_status: PrivacyApprovalStatus
    created_at: datetime
    updated_at: datetime

    def approved_facts(self) -> dict[str, Any]:
        """Allowlist the reviewed fields shared with reasoning providers."""
        if self.privacy_status != PrivacyApprovalStatus.APPROVED_SANITIZED:
            raise PrivacyViolationError(f"Evidence '{self.id}' has not been approved.")
        return self.model_dump(
            include={"id", "title", "sanitized_summary", "tech_stack", "metrics"}
        )


class EvidenceScanResult(BaseModel):
    """Newly ingested card and its local-only review material."""

    evidence: EvidenceRead
    redaction: RedactionPreviewResponse
    metric_prompts: list[MetricPrompt]
