"""Contracts for structured JD parsing and role profiles."""

from pydantic import BaseModel, Field

from custom_kit.domain.models import JDRead


class JDParsedOutput(BaseModel):
    """Structured signals from a single job description."""

    summary: str = ""
    skills: list[str] = Field(default_factory=list)
    must_have_skills: list[str] = Field(default_factory=list)
    nice_to_have_skills: list[str] = Field(default_factory=list)
    responsibilities: list[str] = Field(default_factory=list)


class JDParseRequest(BaseModel):
    use_llm: bool = True


class JDParseResult(BaseModel):
    jd: JDRead
    parsed: JDParsedOutput
    used_llm: bool


class SkillWeight(BaseModel):
    """Number and fraction of job descriptions mentioning a skill."""

    skill: str
    count: int
    weight: float


class RoleProfileResponse(BaseModel):
    role_category: str | None
    total_jds: int
    top_skills: list[SkillWeight]
    tags_distribution: dict[str, int]
