"""Contracts for structured JD parsing and role profiles."""

from pydantic import BaseModel, Field

from custom_kit.domain.llm import CloudProviderName
from custom_kit.domain.models import JDRead, Language


class JDParsedOutput(BaseModel):
    """Structured signals from a single job description."""

    summary: str = ""
    skills: list[str] = Field(default_factory=list)
    must_have_skills: list[str] = Field(default_factory=list)
    nice_to_have_skills: list[str] = Field(default_factory=list)
    responsibilities: list[str] = Field(default_factory=list)


class JDParseRequest(BaseModel):
    use_llm: bool = True
    llm_provider: CloudProviderName | None = None


class JDParseResult(BaseModel):
    jd: JDRead
    parsed: JDParsedOutput
    used_llm: bool


class SkillWeight(BaseModel):
    """Number and fraction of job descriptions mentioning a skill."""

    skill: str
    count: int
    weight: float


class CapabilityWeight(BaseModel):
    key: str
    label: str
    count: int
    weight: float
    matched_skills: list[str] = Field(default_factory=list)


class RoleProfileResponse(BaseModel):
    role_category: str | None
    location: str | None = None
    total_jds: int
    top_skills: list[SkillWeight]
    capabilities: list[CapabilityWeight] = Field(default_factory=list)
    location_distribution: dict[str, int] = Field(default_factory=dict)
    salary_samples: list[str] = Field(default_factory=list)
    tags_distribution: dict[str, int]


class JDBatchParseRequest(BaseModel):
    jd_ids: list[str] | None = None
    role_category: str | None = None
    location: str | None = None
    only_unparsed: bool = False
    use_llm: bool = False
    llm_provider: CloudProviderName | None = None
    lang: Language = "en"


class JDBatchParseResult(BaseModel):
    processed_count: int
    updated_jd_ids: list[str]
    profile: RoleProfileResponse
