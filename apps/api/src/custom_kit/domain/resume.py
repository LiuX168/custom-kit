"""Role-fit diagnosis and traceable resume version contracts."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.json_schema import SkipJsonSchema

from custom_kit.domain.llm import CloudProviderName
from custom_kit.domain.models import Language, ResumeBullet

ResumeExportFormat = Literal["html", "pdf", "markdown"]
ResumeTemplateName = Literal["classic", "latex", "modern"]
ResumeDensity = Literal["standard", "compact"]


class ResumeExemplarStyle(BaseModel):
    """Only these abstract fields may be used as writing guidance."""

    style_notes: str = ""
    bullet_patterns: list[str] = Field(default_factory=list)
    section_tips: list[str] = Field(default_factory=list)


class ResumeExemplarRead(ResumeExemplarStyle):
    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    role_category: str
    source_url: str | None = None
    enabled: bool = True
    is_builtin: bool = False
    created_at: datetime | None = None
    updated_at: datetime | None = None


class ResumeExemplarImportRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    title: str = Field(min_length=1, max_length=200)
    role_category: str = Field(default="ai_engineer", min_length=1, max_length=64)
    raw_text: str = ""
    source_url: str | None = Field(default=None, max_length=1000)
    use_llm: bool = False
    llm_provider: CloudProviderName | None = None
    lang: Language = "zh"


class ResumeExemplarUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=200)
    role_category: str | None = Field(default=None, min_length=1, max_length=64)
    style_notes: str | None = None
    bullet_patterns: list[str] | None = None
    section_tips: list[str] | None = None
    enabled: bool | None = None


class EducationItem(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    school: str = Field(min_length=1)
    degree: str = ""
    major: str = ""
    period: str = ""
    highlights: list[str] = Field(default_factory=list)

    @field_validator("highlights")
    @classmethod
    def omit_blank_lines(cls, highlights: list[str]) -> list[str]:
        return [line for line in highlights if line]


class WorkExperienceItem(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    company: str = Field(min_length=1)
    role: str = Field(min_length=1)
    period: str = ""
    location: str = ""
    summary: str = ""


class CandidateProfileUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    full_name: str = Field(default="", max_length=120)
    headline: str = Field(default="", max_length=200)
    contact_line: str = Field(default="", max_length=300)
    location: str = Field(default="", max_length=100)
    education: list[EducationItem] = Field(default_factory=list)
    work_experience: list[WorkExperienceItem] = Field(default_factory=list)


class CandidateProfileRead(CandidateProfileUpdate):
    model_config = ConfigDict(from_attributes=True)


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


class SkillGroup(BaseModel):
    category: str
    skills: list[str]


class SkillAlignmentItem(BaseModel):
    skill: str
    status: Literal["met", "under_sold", "mislabeled", "gap"]
    note: str = ""


class ResumeProject(BaseModel):
    title: str
    role_or_context: str = ""
    period: str = ""
    summary: str = ""
    tech_stack: list[str] = Field(default_factory=list)
    bullets: list[ResumeBullet] = Field(min_length=1)


class ResumeLLMProposal(BaseModel):
    """Only the parts of a resume that a reasoning provider may propose."""

    summary: str = ""
    skill_groups: list[SkillGroup] = Field(default_factory=list)
    projects: list[ResumeProject] = Field(default_factory=list)
    # Accept old excerpt-only responses without asking providers to emit both formats.
    sections: SkipJsonSchema[list[ResumeSection]] = Field(default_factory=list, exclude=True)


class ResumeReviewProposal(BaseModel):
    """A refinement can change the copy, never identity, score or verified skills."""

    model_config = ConfigDict(extra="forbid")

    refined_summary: str = ""
    refined_projects: list[ResumeProject] = Field(default_factory=list)
    review_notes: list[str] = Field(default_factory=list)
    alignment_updates: list[SkillAlignmentItem] = Field(default_factory=list)


class StructuredResumePayload(BaseModel):
    lang: Language = "en"
    template: ResumeTemplateName = "classic"
    density: ResumeDensity = "standard"
    review_notes: list[str] = Field(default_factory=list)
    alignment_map: list[SkillAlignmentItem] = Field(default_factory=list)
    candidate_name: str = "Candidate"
    contact_line: str = ""
    location: str = ""
    target_title: str
    summary: str
    skills: list[str] = Field(default_factory=list)
    skill_groups: list[SkillGroup] = Field(default_factory=list)
    work_experience: list[WorkExperienceItem] = Field(default_factory=list)
    projects: list[ResumeProject] = Field(default_factory=list)
    education: list[EducationItem] = Field(default_factory=list)
    sections: list[ResumeSection] = Field(default_factory=list)
    matched_skills: list[str] = Field(default_factory=list)
    missing_skills: list[str] = Field(default_factory=list)
    used_evidence_ids: list[str] = Field(default_factory=list)

    def sync_sections(self) -> None:
        """Expose the project bullets in their display order to legacy readers."""
        if self.projects:
            self.sections = [
                ResumeSection(
                    heading="项目经历" if self.lang == "zh" else "Projects",
                    bullets=[bullet for project in self.projects for bullet in project.bullets],
                )
            ]

    def bullet_groups(self) -> list[ResumeSection | ResumeProject]:
        """Include both representations, even when they disagree on an incoming edit."""
        return [*self.sections, *self.projects]

    def linked_evidence_ids(self) -> list[str]:
        """Derive provenance from the bullets, independent of editable summary fields."""
        return list(
            dict.fromkeys(
                evidence_id
                for section in self.bullet_groups()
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
    template: ResumeTemplateName = "classic"
    density: ResumeDensity = "standard"
    review_pass: bool = True
    include_exemplars: bool = True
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
