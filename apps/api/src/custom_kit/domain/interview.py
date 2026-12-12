"""Project interview generation and saved question contracts."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from custom_kit.domain.evidence import EvidenceRead
from custom_kit.domain.llm import CloudProviderName
from custom_kit.domain.models import Language

InterviewCategory = Literal[
    "project_deep_dive", "architecture_tradeoff", "jd_gap", "reliability_testing"
]


class InterviewGenerateRequest(BaseModel):
    resume_version_id: str = Field(min_length=1)
    count: int = Field(default=5, ge=1, le=15)
    use_llm: bool = True
    llm_provider: CloudProviderName | None = None
    lang: Language = "en"


class GeneratedInterviewItem(BaseModel):
    category: InterviewCategory
    question: str = Field(min_length=1)
    follow_up_chain: list[str] = Field(min_length=3, max_length=5)
    answer_outline: str = Field(min_length=1)
    evidence_ids: list[str] = Field(min_length=1)


class GeneratedInterviewBatch(BaseModel):
    items: list[GeneratedInterviewItem] = Field(default_factory=list)


class InterviewQuestionUpdate(BaseModel):
    answer_outline: str | None = None
    follow_up_chain: list[str] | None = None


class InterviewQuestionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    resume_version_id: str | None
    category: str
    question: str
    follow_up_chain: list[str]
    answer_outline: str
    evidence_ids: list[str]
    created_at: datetime
    updated_at: datetime


class InterviewPracticeRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    answer: str = Field(min_length=1, max_length=5000)
    follow_up_index: int = Field(default=0, ge=0, le=10)
    use_llm: bool = False
    llm_provider: CloudProviderName | None = None
    lang: Language = "en"


class InterviewCoaching(BaseModel):
    """Optional model suggestions. Scoring and progression stay local."""

    model_config = ConfigDict(str_strip_whitespace=True)

    strengths: list[str] = Field(default_factory=list, max_length=2)
    gaps: list[str] = Field(default_factory=list, max_length=2)


class InterviewPracticeFeedback(BaseModel):
    score: int = Field(ge=0, le=100)
    star_coverage: dict[str, bool]
    strengths: list[str]
    gaps: list[str]
    next_follow_up: str | None
    is_complete: bool
    used_llm: bool


class InterviewRetrospectiveRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    notes: str = Field(min_length=1, max_length=5000)
    captured_metrics: dict[str, str] = Field(default_factory=dict)
    save_to_evidence: bool = True
    lang: Language = "en"


class InterviewRetrospectiveResult(BaseModel):
    question: InterviewQuestionRead
    created_evidence: EvidenceRead | None
