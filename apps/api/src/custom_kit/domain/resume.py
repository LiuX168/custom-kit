"""Role-fit diagnosis and traceable resume version contracts."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from custom_kit.domain.llm import CloudProviderName
from custom_kit.domain.models import Language, ResumeBullet

ResumeExportFormat = Literal["html", "pdf", "markdown"]


class DiagnosisRequest(BaseModel):
    jd_id: str | None = None
    role_category: str | None = None
    evidence_ids: list[str] | None = None
    lang: Language = "en"


class DiagnosisResult(BaseModel):
    target_label: str
    match_score: int = Field(ge=0, le=100)
    matched_skills: list[str]
    missing_skills: list[str]
    used_evidence_ids: list[str]
    skipped_unapproved_count: int
    recommendations: list[str]


class ResumeSection(BaseModel):
    heading: str = Field(min_length=1)
    bullets: list[ResumeBullet] = Field(min_length=1)


class StructuredResumePayload(BaseModel):
    lang: Language = "en"
    candidate_name: str = "Candidate"
    contact_line: str = ""
    target_title: str
    summary: str
    skills: list[str] = Field(default_factory=list)
    sections: list[ResumeSection] = Field(default_factory=list)
    matched_skills: list[str] = Field(default_factory=list)
    missing_skills: list[str] = Field(default_factory=list)
    used_evidence_ids: list[str] = Field(default_factory=list)

    def linked_evidence_ids(self) -> list[str]:
        """Derive provenance from the bullets, independent of editable summary fields."""
        return list(
            dict.fromkeys(
                evidence_id
                for section in self.sections
                for bullet in section.bullets
                for evidence_id in bullet.evidence_ids
            )
        )


class ResumeGenerateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    target_jd_id: str | None = None
    role_category: str | None = None
    evidence_ids: list[str] | None = None
    candidate_name: str = Field(default="Candidate", max_length=120)
    contact_line: str = Field(default="", max_length=300)
    use_llm: bool = True
    llm_provider: CloudProviderName | None = None
    lang: Language = "en"


class ResumeUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    content_markdown: str | None = None
    structured_payload: StructuredResumePayload | None = None


class ResumeVersionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    target_jd_id: str | None
    content_markdown: str
    structured_payload: dict[str, Any]
    match_score: int | None
    created_at: datetime
    updated_at: datetime
