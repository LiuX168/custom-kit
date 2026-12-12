"""Domain models for JDs, personal evidence, resumes, and interview prep."""

from datetime import datetime
from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Language = Literal["zh", "en"]


class JDSourceType(StrEnum):
    """Supported acquisition channels for job descriptions."""

    MANUAL_PASTE = "manual_paste"
    MARKDOWN_FILE = "markdown_file"
    BROWSER_EXTENSION = "browser_extension"
    PUBLIC_URL = "public_url"


class EvidenceSourceType(StrEnum):
    """Supported sources for the user's master experience repository."""

    GIT_REPO = "git_repo"
    MARKDOWN_DOC = "markdown_doc"
    EXISTING_RESUME = "existing_resume"
    METRIC_INTERVIEW = "metric_interview"


class PrivacyApprovalStatus(StrEnum):
    """Approval gate state before an evidence card may be sent to cloud LLMs."""

    PENDING_REVIEW = "pending_review"
    APPROVED_SANITIZED = "approved_sanitized"
    LOCAL_ONLY = "local_only"


class JDCreate(BaseModel):
    """Input payload for ingesting a new job description."""

    title: str = Field(min_length=1, max_length=200, description="Target job title")
    company: str = Field(default="Unknown", max_length=200, description="Hiring company")
    role_category: str = Field(
        default="sdet",
        max_length=64,
        description="Tech role track, e.g. sdet, backend, frontend, fullstack, ai_engineer",
    )
    location: str | None = Field(default=None, max_length=100)
    salary_range: str | None = Field(default=None, max_length=100)
    source_type: JDSourceType = JDSourceType.MANUAL_PASTE
    source_url: str | None = Field(default=None, max_length=1000)
    raw_content: str = Field(min_length=10, description="Full raw JD text")
    tags: list[str] = Field(default_factory=list)


class JDRead(BaseModel):
    """Persisted job description read contract."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    company: str
    role_category: str
    location: str | None = Field(default=None, max_length=100)
    salary_range: str | None = Field(default=None, max_length=100)
    source_type: JDSourceType
    source_url: str | None
    raw_content: str
    parsed_skills: list[str]
    tags: list[str]
    created_at: datetime
    updated_at: datetime


class EvidenceCard(BaseModel):
    """Sanitized, verifiable experience artifact extracted from repos/docs."""

    id: str
    title: str
    source_type: EvidenceSourceType
    source_ref: str = Field(description="Local repo path, commit range, or doc path")
    sanitized_summary: str
    tech_stack: list[str] = Field(default_factory=list)
    metrics: dict[str, str] = Field(default_factory=dict)
    privacy_status: PrivacyApprovalStatus = PrivacyApprovalStatus.PENDING_REVIEW


class ResumeBullet(BaseModel):
    """Traceable resume bullet point bound to verifiable evidence IDs."""

    text: str
    evidence_ids: list[str] = Field(
        min_length=1,
        description="Anti-hallucination traceability links back to EvidenceCard IDs",
    )
    matched_jd_keywords: list[str] = Field(default_factory=list)
