"""JD extraction, privacy boundaries, persisted parsing, and role profiles."""

import json
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from custom_kit.core.config import Settings
from custom_kit.core.exceptions import LLMProviderError
from custom_kit.domain.jd import JDParsedOutput, SkillWeight
from custom_kit.domain.llm import ChatMessage, LLMRequest, LLMResponse, LLMTaskTier
from custom_kit.domain.models import JDCreate, JDRead, JDSourceType
from custom_kit.domain.privacy import PrivacyRuleCreate, RedactionRuleInput
from custom_kit.infrastructure.db.tables import JobDescriptionTable
from custom_kit.infrastructure.llm.mock import MockLLMProvider
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines.jd_analyzer import (
    aggregate_jd_profile,
    extract_jd_signals,
    extract_location,
    extract_salary_range,
    parse_jd,
)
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


@pytest.mark.parametrize(
    "salary", ["20-40K", "30\u201350K·15薪", "45-70k*13薪", "20k-40k", "20~40K"]
)
def test_salary_and_location_are_metadata_not_skills(salary: str) -> None:
    text = f"AI Agent 工程师 | 深圳·南山区 | {salary}\n熟悉 MCP、RAG"
    assert extract_location(text) == "深圳"
    assert extract_location(text, ["成都"]) == "成都"
    assert extract_salary_range(text) == salary
    assert extract_salary_range(text, ["薪资：35-55K"]) == "35-55K"
    tags = [
        "深圳",
        "成都",
        "Remote",
        "远程",
        salary,
        " SDET ",
        "ai_engineer",
        "backend",
        "frontend",
        "fullstack",
        "Gatling",
        "API testing",
    ]
    assert extract_jd_signals(text, tags).skills == [
        "Agent",
        "MCP",
        "RAG",
        "Gatling",
        "API testing",
    ]


def test_technical_aliases_and_metadata_boundaries() -> None:
    text = (
        "Multi-agent / agentic, Model Context Protocol, Prompt Engineering, LangGraph, LangChain, "
        "PyTorch, SFT, RLHF, CUDA, cpp, C++, LLVM, SaaS, 自动化测试、性能测试、接口测试、持续集成"
    )
    assert extract_jd_signals(text).skills == [
        "Agent",
        "MCP",
        "Prompt Engineering",
        "LangGraph",
        "LangChain",
        "PyTorch",
        "SFT",
        "RLHF",
        "CUDA",
        "C++",
        "LLVM",
        "SaaS",
        "自动化测试",
        "性能测试",
        "接口测试",
        "持续集成",
    ]
    assert extract_jd_signals("CI, CI/CD, ci").skills == ["持续集成", "CI/CD"]
    assert extract_jd_signals("C++17 and C++20 for LLMs").skills == ["C++", "LLM"]
    assert (
        extract_jd_signals("social city agency agentive ci.internal.example 20-40KB").skills == []
    )
    text = "Engineer\nBuild software\nDevelop tests\n与北京团队合作，支持上海客户"
    assert extract_location(text) is None
    assert extract_location(text + "\n工作地点：杭州市西湖区") == "杭州"
    assert extract_location(text + "\nLocation: Remote") == "Remote"
    assert extract_location("上海 | Database developer") == "上海"
    assert extract_location("地点：深圳南山区") == "深圳"
    assert extract_location("工作模式：远程办公") == "远程"
    assert extract_location("Build remote services", ["Remote Procedure Call"]) is None
    assert extract_jd_signals("", ["Remote Procedure Call"]).skills == ["Remote Procedure Call"]
    assert extract_salary_range("20\n-40K") is None
    assert extract_salary_range("3-5 years and buffers of 20-40KB") is None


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
    assert (
        not profile.capabilities
        and not profile.location_distribution
        and not profile.salary_samples
    )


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
                skills=["PYTHON", "Gatling", "gatling", "成都"],
                must_have_skills=["python", "sdet"],
                nice_to_have_skills=["redis", "20-40K"],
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
        "location": None,
        "location_distribution": {},
        "salary_samples": [],
        "capabilities": [
            {
                "key": "backend_distributed",
                "label": "Backend & Distributed Systems",
                "count": 2,
                "weight": 1.0,
                "matched_skills": ["Python"],
            },
            {
                "key": "qa_automation",
                "label": "Test Automation & Quality Engineering",
                "count": 2,
                "weight": 1.0,
                "matched_skills": ["pytest", "Playwright"],
            },
        ],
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


def test_jd_stores_explicit_and_inferred_fields(client: TestClient, db_session: Session) -> None:
    text = "后端工程师\n工作地点：成都\n薪资：30-50K·15薪\n熟悉 Python"
    explicit = client.post(
        JDS,
        json={
            "title": "Engineer",
            "location": "Seattle",
            "salary_range": "$100k/year",
            "tags": ["Seattle", "$100k/year", "深圳", "20-40K"],
            "raw_content": text,
        },
    ).json()
    parsed = client.post(f"{JDS}/{explicit['id']}/parse", json={"use_llm": False}).json()
    assert parsed["jd"]["location"] == "Seattle"
    assert parsed["jd"]["salary_range"] == "$100k/year"
    assert parsed["parsed"]["skills"] == ["Python"]
    inferred = _create_jd(client, text)
    tagged = _create_jd(client, text, tags=("深圳", "20-40K"))
    for jd_id, city, salary in [(inferred, "成都", "30-50K·15薪"), (tagged, "深圳", "20-40K")]:
        row = db_session.get(JobDescriptionTable, jd_id)
        assert row and (row.location, row.salary_range) == (city, salary)
        assert client.get(JDS, params={"location": city}).json() == [
            client.get(f"{JDS}/{jd_id}").json()
        ]
    for key in ("location", "salary_range"):
        response = client.post(JDS, json={"title": "QA", "raw_content": text, key: "x" * 101})
        assert response.status_code == 422


def test_legacy_rows_are_clean_before_parsing_and_backfilled_on_parse(
    client: TestClient, db_session: Session
) -> None:
    legacy = JobDescriptionTable(
        title="SDET",
        raw_content="Build Python and pytest suites",
        tags=["上海", "20k-40k", "sdet", "Gatling"],
        parsed_skills=["上海", "20k-40k", "sdet", "Python", "pytest", "Gatling"],
    )
    db_session.add(legacy)
    db_session.commit()
    _create_jd(client, "Build Python services.", tags=("成都",))
    _create_jd(client, "Build Go services.", tags=("上海",))
    params = {"location": "上海"}
    page = client.get(JDS, params={**params, "offset": 1, "limit": 1}).json()
    assert [item["id"] for item in page] == [legacy.id]
    assert page[0]["location"] == "上海" and page[0]["salary_range"] == "20k-40k"
    assert page[0]["parsed_skills"] == ["Python", "pytest", "Gatling"]
    profile = client.get(f"{JDS}/profile", params=params).json()
    assert profile["total_jds"] == 2 and profile["location_distribution"] == {"上海": 2}
    assert profile["salary_samples"] == ["20k-40k"]
    assert {s["skill"] for s in profile["top_skills"]} == {"Go", "Python", "pytest", "Gatling"}
    db_session.refresh(legacy)
    assert (legacy.location, legacy.salary_range) == (None, None)
    assert "上海" in legacy.parsed_skills
    assert client.post(f"{JDS}/{legacy.id}/parse", json={"use_llm": False}).status_code == 200
    db_session.refresh(legacy)
    assert (legacy.location, legacy.salary_range) == ("上海", "20k-40k")
    assert legacy.parsed_skills == ["Python", "pytest", "Gatling"]


def test_batch_profiles_all_jds_with_localized_capabilities(client: TestClient) -> None:
    first = _create_jd(
        client,
        "AI Agent, MCP, RAG, Python, Redis, React",
        role="ai_engineer",
        tags=("深圳", "30-50K·15薪", "ai_engineer"),
    )
    second = _create_jd(client, "Python、自动化测试、pytest、Docker", tags=("深圳", "30-50K·15薪"))
    third = _create_jd(
        client, "开发智能体评测与回归测试框架，使用 CUDA、GPU", tags=("成都", "20-40K")
    )
    response = client.post(f"{JDS}/batch-parse", json={"lang": "zh"})
    assert response.status_code == 200
    result = response.json()
    assert result["processed_count"] == 3
    assert set(result["updated_jd_ids"]) == {first, second, third}
    profile = result["profile"]
    assert profile == client.get(f"{JDS}/profile", params={"lang": "zh"}).json()
    assert profile["total_jds"] == 3
    assert profile["location_distribution"] == {"深圳": 2, "成都": 1}
    assert profile["salary_samples"] == ["20-40K", "30-50K·15薪"]
    assert profile["top_skills"][0] == {"skill": "Python", "count": 2, "weight": 0.667}
    assert client.get(f"{JDS}/{first}").json()["parsed_skills"] == [
        "Agent",
        "MCP",
        "RAG",
        "Python",
        "Redis",
        "React",
    ]
    dimensions = profile["capabilities"]
    assert [(item["key"], item["count"]) for item in dimensions] == [
        ("ai_agent", 2),
        ("backend_distributed", 2),
        ("qa_automation", 2),
        ("cloud_devops", 1),
        ("data_storage", 1),
        ("frontend_fullstack", 1),
        ("systems_infra", 1),
    ]
    assert dimensions[0]["weight"] == 0.667 and dimensions[-1]["weight"] == 0.333
    assert dimensions[0]["label"] == "AI Agent 与大模型应用"
    assert dimensions[0]["matched_skills"] == ["Agent", "MCP", "RAG"]
    assert dimensions[2]["label"] == "自动化测试与质量保障"
    english = client.get(f"{JDS}/profile").json()["capabilities"]
    assert english[0]["label"] == "AI Agent & LLM Applications"
    assert english[2]["label"] == "Test Automation & Quality Engineering"
    assert client.get(AUDIT).json() == []


def test_batch_intersects_filters_and_only_updates_selected_rows(
    client: TestClient, db_session: Session
) -> None:
    legacy = JobDescriptionTable(
        title="SDET",
        raw_content="自动化测试与 pytest",
        tags=["深圳", "20-40K", "sdet"],
        parsed_skills=["深圳", "20-40K", "sdet"],
    )
    db_session.add(legacy)
    db_session.commit()
    other = _create_jd(client, "Build tests with Playwright", tags=("深圳",))
    remote = _create_jd(client, "Use Selenium and pytest", tags=("成都",))
    agent = _create_jd(client, "Build AI agents", role="ai_engineer", tags=("深圳",))
    url = f"{JDS}/batch-parse"
    filters = {"role_category": "sdet", "location": "深圳"}
    selection = [legacy.id, legacy.id, remote, agent, "unknown"]
    selected = client.post(url, json={**filters, "jd_ids": selection, "only_unparsed": True}).json()
    assert selected["updated_jd_ids"] == [legacy.id]
    assert selected["profile"]["total_jds"] == 1
    assert selected["profile"]["location"] == "深圳"
    db_session.refresh(legacy)
    assert (legacy.location, legacy.salary_range) == ("深圳", "20-40K")
    assert legacy.parsed_skills == ["自动化测试", "pytest"]
    for jd_id in [other, remote, agent]:
        assert not client.get(f"{JDS}/{jd_id}").json()["parsed_skills"]
    remaining = client.post(url, json={**filters, "only_unparsed": True, "use_llm": True}).json()
    assert remaining["processed_count"] == 1 and remaining["updated_jd_ids"] == [other]
    assert remaining["profile"] == client.get(f"{JDS}/profile", params=filters).json()
    assert remaining["profile"]["total_jds"] == 2
    assert client.post(url, json={**filters, "only_unparsed": True}).json()["processed_count"] == 0
    assert len(client.get(AUDIT).json()) == 1
    empty = client.post(url, json={"jd_ids": []}).json()
    assert empty["updated_jd_ids"] == [] and empty["profile"]["total_jds"] == 0


def test_batch_has_no_page_limit_and_caps_salary_samples(
    client: TestClient, db_session: Session
) -> None:
    db_session.add_all(
        JobDescriptionTable(title="AI", raw_content="Build AI agents.", tags=[f"{i}-{i + 10}K"])
        for i in range(10, 65)
    )
    db_session.commit()
    result = client.post(f"{JDS}/batch-parse", json={}).json()
    assert result["processed_count"] == result["profile"]["total_jds"] == 55
    assert len(set(result["profile"]["salary_samples"])) == 12


def test_failed_batch_keeps_audits_without_partially_saving_jds(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    original = MockLLMProvider.generate
    prompts: list[str] = []

    async def fail_second(provider: MockLLMProvider, request: LLMRequest) -> LLMResponse:
        prompts.append(request.messages[-1].content)
        if len(prompts) == 2:
            raise LLMProviderError("Unavailable")
        return await original(provider, request)

    monkeypatch.setattr(MockLLMProvider, "generate", fail_second)
    for skill in ("Python", "Docker"):
        _create_jd(client, f"{skill} for dev@company.example", tags=("LocalOnlyTag",))
    response = client.post(f"{JDS}/batch-parse", json={"use_llm": True})
    assert response.status_code == 502
    assert len(prompts) == 2 and all(text.endswith("for [REDACTED_EMAIL]") for text in prompts)
    assert len(client.get(AUDIT).json()) == 1
    assert all(jd["parsed_skills"] == [] for jd in client.get(JDS).json())
