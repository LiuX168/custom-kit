"""JD extraction, privacy boundaries, persisted parsing, and role profiles."""

import json
from datetime import UTC, datetime

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from custom_kit.core.config import Settings
from custom_kit.domain.jd import JDParsedOutput, SkillWeight
from custom_kit.domain.llm import ChatMessage, LLMRequest, LLMResponse, LLMTaskTier
from custom_kit.domain.models import JDCreate, JDRead, JDSourceType
from custom_kit.domain.privacy import PrivacyRuleCreate, RedactionRuleInput
from custom_kit.infrastructure.db.tables import JobDescriptionTable
from custom_kit.infrastructure.llm.mock import MockLLMProvider
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines.jd_analyzer import aggregate_jd_profile, extract_jd_signals, parse_jd
from custom_kit.repositories.privacy_rule import PrivacyRuleRepository
from custom_kit.services.job_description import JobDescriptionService

JDS = "/api/v1/jds"
AUDIT = "/api/v1/system/audit-logs"


def test_extract_jd_signals_mixed_languages_and_boundaries() -> None:
    text = (
        "A good knowledge of JavaScript and PostgreSQL\n"
        "- 负责Python自动化测试和微服务维护\n"
        "2. Build CI/CD with GitHub Actions and Node.js"
    )
    parsed = extract_jd_signals(text, [" python ", "PyTest", "  API   testing ", "", "-"])
    assert parsed.skills == [
        "JavaScript",
        "PostgreSQL",
        "Python",
        "Microservices",
        "CI/CD",
        "GitHub Actions",
        "Node.js",
        "pytest",
        "API testing",
    ]
    assert parsed.summary.startswith("A good knowledge")
    assert parsed.responsibilities == [
        "负责Python自动化测试和微服务维护",
        "Build CI/CD with GitHub Actions and Node.js",
    ]


def test_extract_jd_signals_limits_lines_but_scans_full_text() -> None:
    text = "Design test suites\n" * 10 + "熟悉Go和Java开发, deploy on K8s and Kubernetes."
    parsed = extract_jd_signals(text)
    assert len(parsed.responsibilities) == 8
    assert parsed.skills == ["Go", "Java", "Kubernetes"]


def test_aggregate_profile_counts_each_skill_once_and_prefers_parsed_skills() -> None:
    now = datetime.now(UTC)
    first = JDRead(
        id="1",
        title="SDET",
        company="Example",
        role_category="sdet",
        source_type=JDSourceType.MANUAL_PASTE,
        source_url=None,
        raw_content="Ignore Java when already parsed",
        parsed_skills=["python", "PYTHON", "Gatling", " gatling "],
        tags=["test", "test"],
        created_at=now,
        updated_at=now,
    )
    second = first.model_copy(update={"id": "2", "parsed_skills": ["GATLING", "Rust"]})
    third = first.model_copy(
        update={"id": "3", "parsed_skills": [], "raw_content": "Python and Go", "tags": []}
    )
    profile = aggregate_jd_profile([first, second, third])
    assert profile.total_jds == 3
    assert profile.top_skills == [
        SkillWeight(skill="Gatling", count=2, weight=0.667),
        SkillWeight(skill="Python", count=2, weight=0.667),
        SkillWeight(skill="Go", count=1, weight=0.333),
        SkillWeight(skill="Rust", count=1, weight=0.333),
    ]
    assert profile.tags_distribution == {"test": 2}


def test_empty_profile() -> None:
    profile = aggregate_jd_profile([], role_category="sdet")
    assert profile.role_category == "sdet"
    assert profile.total_jds == 0
    assert profile.top_skills == []
    assert profile.tags_distribution == {}


async def test_mock_structured_jd_and_generic_responses() -> None:
    provider = MockLLMProvider()
    request = LLMRequest(
        tier=LLMTaskTier.CLOUD_REASONING,
        task_name="jd_parse",
        messages=[ChatMessage(role="user", content="JSON_SCHEMA_REQUEST")],
    )
    response = await provider.generate(request)
    assert set(json.loads(response.content)) == set(JDParsedOutput.model_fields)
    request.task_name = "other"
    response = await provider.generate(request)
    assert set(json.loads(response.content)) == {"summary", "skills"}
    request.messages = [ChatMessage(role="user", content="plain text")]
    response = await provider.generate(request)
    assert response.content.startswith("[mock:cloud_reasoning:other]")


class _RemoteProvider:
    provider_name = "fake_remote"
    model_name = "fake-cloud-model"
    is_local = False
    request: LLMRequest | None = None

    async def generate(self, request: LLMRequest) -> LLMResponse:
        self.request = request
        return LLMResponse(
            content=JDParsedOutput(
                summary="Test automation",
                skills=["PYTHON", "Gatling", "gatling"],
                must_have_skills=["python"],
                nice_to_have_skills=["redis"],
                responsibilities=["Develop tests"],
            ).model_dump_json(),
            provider=self.provider_name,
            model=self.model_name,
            tier=request.tier,
        )


async def test_parse_redacts_before_remote_generation_and_merges_skills() -> None:
    remote = _RemoteProvider()
    router = HybridLLMRouter(local_provider=MockLLMProvider(), cloud_provider=remote)
    text = (
        "Develop Python and Playwright tests for ProjectOrchid. Contact dev@company.example "
        "at https://ci.internal.company.example/jobs or build.corp.example:8443 "
        "with API_KEY=sk-abcdef0123456789"
    )
    parsed, used_llm = await parse_jd(
        text,
        router=router,
        tags=["LocalOnlyTag"],
        privacy_rules=[RedactionRuleInput(pattern="ProjectOrchid", replacement="[PROJECT]")],
    )
    assert used_llm is True
    request = remote.request
    assert request is not None
    assert request.tier == LLMTaskTier.CLOUD_REASONING
    assert request.task_name == "jd_parse"
    assert request.sanitized_approved is True
    prompt = "\n".join(message.content for message in request.messages)
    for raw in (
        "ProjectOrchid",
        "dev@",
        "company.example",
        "build.corp",
        "sk-abcdef0123456789",
        "LocalOnlyTag",
    ):
        assert raw not in prompt
    assert request.messages[-1].content == (
        "Develop Python and Playwright tests for [PROJECT]. Contact [REDACTED_EMAIL] "
        "at [REDACTED_INTERNAL_URL] or [REDACTED_INTERNAL_URL] with [REDACTED_SECRET]"
    )
    assert parsed.skills == ["Python", "Playwright", "LocalOnlyTag", "Gatling", "Redis"]
    assert parsed.must_have_skills == ["Python"]
    assert parsed.nice_to_have_skills == ["Redis"]
    assert parsed.summary == "Test automation"
    assert parsed.responsibilities == ["Develop tests"]


async def test_service_applies_only_enabled_rules(
    db_session: Session, test_settings: Settings
) -> None:
    rules = PrivacyRuleRepository(db_session)
    rules.create(PrivacyRuleCreate(pattern="Orchid", replacement="[PROJECT]"))
    rules.create(PrivacyRuleCreate(pattern="Python", replacement="[LANG]", enabled=False))
    service = JobDescriptionService(db_session)
    jd = service.create_jd(JDCreate(title="SDET", raw_content="Python for Orchid"))
    remote = _RemoteProvider()
    router = HybridLLMRouter(local_provider=MockLLMProvider(), cloud_provider=remote)
    result = await service.parse_jd(jd.id, settings=test_settings, router=router)
    assert remote.request is not None
    assert remote.request.messages[-1].content == "Python for [PROJECT]"
    assert (
        service.get_jd(jd.id).parsed_skills
        == result.parsed.skills
        == ["Python", "Gatling", "Redis"]
    )
    assert result.jd.raw_content == jd.raw_content


def _create_jd(
    client: TestClient, text: str, *, role: str = "sdet", tags: tuple[str, ...] = ()
) -> str:
    response = client.post(
        JDS, json={"title": "Engineer", "role_category": role, "raw_content": text, "tags": tags}
    )
    assert response.status_code == 201
    return JDRead.model_validate(response.json()).id


def test_default_parse_persists_skills_and_audits_usage(client: TestClient) -> None:
    jd_id = _create_jd(client, "Build Rust services with Kafka.", tags=("docker",))
    response = client.post(f"{JDS}/{jd_id}/parse")
    assert response.status_code == 200
    result = response.json()
    assert result["used_llm"] is True
    assert result["parsed"]["skills"] == ["Rust", "Kafka", "Docker"]
    assert result["jd"]["parsed_skills"] == result["parsed"]["skills"]
    assert client.get(f"{JDS}/{jd_id}").json() == result["jd"]

    logs = client.get(AUDIT, params={"task_name": "jd_parse", "tier": "cloud_reasoning"})
    assert logs.status_code == 200
    (entry,) = logs.json()
    assert entry["id"] and entry["created_at"]
    assert entry["task_name"] == "jd_parse"
    assert entry["tier"] == "cloud_reasoning"
    assert entry["provider"] == "mock"
    assert entry["model"].startswith("mock-cloud:")
    assert entry["sanitized_approved"] is True
    assert entry["prompt_tokens"] > 0 and entry["completion_tokens"] > 0
    assert entry["total_tokens"] == entry["prompt_tokens"] + entry["completion_tokens"]
    assert "messages" not in entry and "content" not in entry
    assert client.get(AUDIT, params={"tier": "local_sensitive"}).json() == []
    assert client.get(AUDIT, params={"task_name": "other"}).json() == []


def test_audit_log_pagination(client: TestClient) -> None:
    jd_id = _create_jd(client, "Work with TypeScript.")
    url = f"{JDS}/{jd_id}/parse"
    assert client.post(url).status_code == 200
    first = client.get(AUDIT).json()[0]
    assert client.post(url).status_code == 200
    assert client.get(AUDIT, params={"limit": 1, "offset": 1}).json() == [first]
    assert client.get(AUDIT, params={"limit": 201}).status_code == 422
    assert client.get(AUDIT, params={"offset": -1}).status_code == 422


def test_local_parse_skips_audit(client: TestClient) -> None:
    jd_id = _create_jd(client, "Use Playwright and pytest for testing.")
    response = client.post(f"{JDS}/{jd_id}/parse", json={"use_llm": False})
    assert response.status_code == 200
    result = response.json()
    assert result["used_llm"] is False
    assert result["parsed"]["skills"] == ["Playwright", "pytest"]
    assert client.get(f"{JDS}/{jd_id}").json()["parsed_skills"] == result["parsed"]["skills"]
    assert client.get(AUDIT).json() == []


def test_profile_filter_and_weights(client: TestClient) -> None:
    jd_id = _create_jd(client, "Python and pytest for API testing.", tags=("pytest",))
    assert client.post(f"{JDS}/{jd_id}/parse", json={"use_llm": False}).status_code == 200
    _create_jd(client, "Build Python and Playwright tests.", tags=("pytest",))
    _create_jd(client, "Build Go and SQL services.", role="backend", tags=("sql",))

    response = client.get(f"{JDS}/profile")
    assert response.status_code == 200
    profile = response.json()
    assert profile["role_category"] is None
    assert profile["total_jds"] == 3
    assert profile["tags_distribution"] == {"pytest": 2, "sql": 1}
    assert profile["top_skills"] == [
        {"skill": "pytest", "count": 2, "weight": 0.667},
        {"skill": "Python", "count": 2, "weight": 0.667},
        {"skill": "Go", "count": 1, "weight": 0.333},
        {"skill": "Playwright", "count": 1, "weight": 0.333},
        {"skill": "SQL", "count": 1, "weight": 0.333},
    ]
    filtered = client.get(f"{JDS}/profile", params={"role_category": "sdet"}).json()
    assert filtered == {
        "role_category": "sdet",
        "total_jds": 2,
        "tags_distribution": {"pytest": 2},
        "top_skills": [
            {"skill": "pytest", "count": 2, "weight": 1.0},
            {"skill": "Python", "count": 2, "weight": 1.0},
            {"skill": "Playwright", "count": 1, "weight": 0.5},
        ],
    }
    assert client.get(AUDIT).json() == []


def test_profile_includes_jds_beyond_first_page(client: TestClient, db_session: Session) -> None:
    db_session.add_all(
        JobDescriptionTable(title="Engineer", raw_content="Python tests") for _ in range(51)
    )
    db_session.commit()
    assert client.get(f"{JDS}/profile").json()["total_jds"] == 51


def test_parse_missing_jd(client: TestClient) -> None:
    response = client.post(f"{JDS}/missing/parse")
    assert response.status_code == 404
    assert response.json()["error_code"] == "RESOURCE_NOT_FOUND"
    assert client.get(AUDIT).json() == []
