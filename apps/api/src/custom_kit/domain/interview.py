"""Project interview generation and saved question contracts."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

InterviewCategory = Literal[
    "project_deep_dive", "architecture_tradeoff", "jd_gap", "reliability_testing"
]


class InterviewGenerateRequest(BaseModel):
    resume_version_id: str = Field(min_length=1)
    count: int = Field(default=5, ge=1, le=15)
    use_llm: bool = True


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
