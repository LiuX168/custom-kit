"""Profile snapshots, grounded model rewrites and bidirectional V2 edits."""

import json
from copy import deepcopy
from html import escape
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from custom_kit.core.config import Settings
from custom_kit.domain.evidence import EvidenceRead
from custom_kit.domain.llm import LLMRequest, LLMResponse
from custom_kit.domain.models import Language, PrivacyApprovalStatus, ResumeBullet
from custom_kit.domain.resume import (
    CandidateProfileRead,
    EducationItem,
    ResumeProject,
    ResumeSection,
    SkillGroup,
    StructuredResumePayload,
    WorkExperienceItem,
)
from custom_kit.infrastructure.db.tables import CandidateProfileTable
from custom_kit.infrastructure.llm.mock import MockLLMProvider
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines.pdf_renderer import render_resume_html
from custom_kit.pipelines.resume_engine import (
    evidence_bullet_text,
    generate_tailored_resume,
    render_resume_markdown,
    unsupported_numbers,
    validate_resume_traceability,
)

RESUMES = "/api/v1/resumes"
PROFILE = f"{RESUMES}/profile"
PROFILE_DATA = {
    "full_name": "  Jamie Lee  ",
    "headline": "  Quality Engineer ",
    "contact_line": " jamie@example.org | +1 555 0100 ",
    "location": " Seattle ",
    "work_experience": [
        {
            "company": " Example Inc. ",
            "role": " Engineer ",
            "period": " 2021 - Present ",
            "location": " Remote ",
            "summary": " Owned the internal tooling platform. ",
        }
    ],
    "education": [
        {
            "school": " Lake College ",
            "degree": " BS ",
            "major": " Computer Science ",
            "period": " 2017 - 2021 ",
            "highlights": [" High honors ", "  "],
        }
    ],
}
REWRITE = "To keep search responsive, optimized Python handlers to serve queries in 45 ms."
SECOND = "Exercised the FastAPI search flow with pytest to protect availability at 99.9%."


def _card(client: TestClient, status: str = "approved_sanitized") -> EvidenceRead:
    response = client.post(
        "/api/v1/evidence",
        json={
            "title": "Search service",
            "source_ref": "private/design.md",
            "raw_content": "Optimized Python search queries and tested them with pytest.",
            "tech_stack": ["FastAPI"],
            "metrics": {"latency": "45ms", "availability": "99.9%"},
        },
    )
    assert response.status_code == 201
    url = f"/api/v1/evidence/{response.json()['evidence']['id']}/approval"
    approved = client.patch(url, json={"privacy_status": status})
    assert approved.status_code == 200
    return EvidenceRead.model_validate(approved.json())


class _Provider(MockLLMProvider):
    def __init__(self, reply: str) -> None:
        super().__init__()
        self.reply = reply
        self.requests: list[LLMRequest] = []

    @property
    def is_local(self) -> bool:
        return False

    async def generate(self, request: LLMRequest) -> LLMResponse:
        self.requests.append(request)
        response = await super().generate(request)
        response.content = self.reply
        return response


def test_profile_is_a_single_local_snapshot_with_explicit_overrides(
    client: TestClient, db_session: Session
) -> None:
    empty = client.get(PROFILE)
    assert empty.status_code == 200 and empty.json() == CandidateProfileRead().model_dump()
    assert db_session.get(CandidateProfileTable, "default") is None
    result = client.put(PROFILE, json=PROFILE_DATA)
    assert result.status_code == 200
    profile = result.json()
    assert client.get(PROFILE).json() == profile
    assert profile["full_name"] == "Jamie Lee" and profile["location"] == "Seattle"
    assert profile["contact_line"] == "jamie@example.org | +1 555 0100"
    assert profile["work_experience"][0]["company"] == "Example Inc."
    assert profile["education"][0]["highlights"] == ["High honors"]
    for invalid in (
        {"education": [{"school": "  "}]},
        {"work_experience": [{"company": "A", "role": ""}]},
    ):
        assert client.put(PROFILE, json=invalid).status_code == 422
    assert client.get(PROFILE).json() == profile

    card = _card(client)
    options = {"name": "General", "use_llm": False}
    saved = client.post(f"{RESUMES}/generate", json=options).json()
    payload = saved["structured_payload"]
    assert payload["candidate_name"] == profile["full_name"]
    assert payload["target_title"] == "Quality Engineer"
    for key in ("contact_line", "location", "work_experience", "education"):
        assert payload[key] == profile[key]
    assert payload["projects"][0]["title"] == card.title
    assert "FastAPI" in payload["projects"][0]["role_or_context"]
    assert payload["projects"][0]["bullets"] == payload["sections"][0]["bullets"]
    assert {"Backend & Distributed Systems", "Test Automation & Quality Engineering"} == {
        group["category"] for group in payload["skill_groups"]
    }
    override = {**options, "lang": "zh", "candidate_name": "Candidate", "contact_line": ""}
    fields = client.post(f"{RESUMES}/generate", json=override).json()["structured_payload"]
    assert fields["candidate_name"] == "Candidate" and fields["contact_line"] == ""
    assert fields["education"] == profile["education"]

    updated = client.put(PROFILE, json={**profile, "full_name": "New Name", "education": []})
    assert updated.json()["full_name"] == "New Name" and not updated.json()["education"]
    assert db_session.scalars(select(CandidateProfileTable.profile_key)).all() == ["default"]
    assert client.get(PROFILE).json() == updated.json()
    assert client.get(f"{RESUMES}/{saved['id']}").json() == saved


def test_jd_rewrites_survive_with_local_identity_and_redacted_context(
    client: TestClient, test_settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    card = _card(client)
    profile = client.put(PROFILE, json=PROFILE_DATA).json()
    rule = {"pattern": "Acme", "replacement": "[ORG]"}
    assert client.post("/api/v1/privacy/rules", json=rule).status_code == 201
    job = client.post(
        "/api/v1/jds",
        json={
            "title": "Acme API Engineer",
            "raw_content": "Contact hiring@corp.example. Python, FastAPI, Rust.",
        },
    ).json()
    summary = "Python engineer delivering 45 ms search latency with FastAPI."
    reply = {
        "summary": summary,
        "skill_groups": [
            {"category": "API development", "skills": ["python", "FASTapi", "Rust"]},
            {"category": "Testing", "skills": ["pytest", "Python"]},
        ],
        "projects": [
            {
                "title": "Search reliability",
                "role_or_context": "API development",
                "bullets": [
                    {"text": text, "evidence_ids": [card.id], "matched_jd_keywords": ["Rust"]}
                    for text in (REWRITE, SECOND)
                ],
            }
        ],
        "candidate_name": "Invented",
        "contact_line": "Invented",
        "target_title": "Invented",
        "work_experience": [],
        "education": [],
        "matched_skills": ["Rust"],
        "missing_skills": [],
        "match_score": 100,
    }
    provider = _Provider(json.dumps(reply))
    test_settings.cloud_llm_provider = "openai_compatible"
    monkeypatch.setattr(
        "custom_kit.infrastructure.llm.router.OpenAICompatibleProvider", lambda **_: provider
    )
    response = client.post(
        f"{RESUMES}/generate", json={"name": "Local draft", "target_jd_id": job["id"]}
    )
    assert response.status_code == 201
    saved = response.json()
    payload = StructuredResumePayload.model_validate(saved["structured_payload"])
    assert saved["match_score"] == 67 and payload.target_title == job["title"]
    assert payload.candidate_name == profile["full_name"]
    assert payload.contact_line == profile["contact_line"]
    assert payload.work_experience[0].company == "Example Inc."
    assert payload.education[0].school == "Lake College"
    assert payload.matched_skills == ["Python", "FastAPI"] and payload.missing_skills == ["Rust"]
    assert payload.summary == summary
    assert payload.skill_groups == [
        SkillGroup(category="API development", skills=["Python", "FastAPI"]),
        SkillGroup(category="Testing", skills=["pytest"]),
    ]
    project = payload.projects[0]
    assert project.title == "Search reliability" and project.role_or_context == "API development"
    assert project.bullets == payload.sections[0].bullets
    assert [bullet.text for bullet in project.bullets] == [REWRITE, SECOND]
    for bullet in project.bullets:
        assert bullet.text not in card.sanitized_summary
        assert (
            bullet.evidence_ids == [card.id]
            and bullet.matched_jd_keywords == payload.matched_skills
        )
        assert saved["content_markdown"].count(bullet.text) == 1
    assert "Rust" not in saved["content_markdown"] and "Invented" not in saved["content_markdown"]
    assert payload.used_evidence_ids == [card.id]
    assert validate_resume_traceability(payload, [card]) == []
    (request,) = provider.requests
    assert request.task_name == "resume_tailor" and request.sanitized_approved
    assert "STAR" in request.messages[-2].content
    prompt = request.messages[-1].content
    data = json.loads(prompt)
    assert data["target_title"] == "[ORG] API Engineer"
    assert data["evidence"] == [card.approved_facts()]
    for private in (
        "Acme",
        "hiring@corp.example",
        card.source_ref,
        "Local draft",
        "Jamie Lee",
        "jamie@example.org",
        "Example Inc.",
        "Lake College",
        "Seattle",
        "Quality Engineer",
    ):
        assert private not in prompt


@pytest.mark.parametrize("fabricated", ["99.99%", "10x", "95%", "45 seconds"])
async def test_reject_bad_bullets_and_summary_without_losing_good_rewrites(
    client: TestClient, fabricated: str
) -> None:
    card = _card(client)
    extra = card.model_copy(update={"id": "uncited", "metrics": {"hit_rate": "95%"}})
    proposal = {
        "summary": f"Improved performance by {fabricated}.",
        "skill_groups": [
            {"category": "Languages", "skills": ["Rust", "Python"]},
            {"category": "Rust & Web", "skills": ["FastAPI"]},
        ],
        "projects": [
            {
                "title": "Rust migration",
                "period": "2025",
                "bullets": [
                    {"text": f"Achieved {fabricated}.", "evidence_ids": [card.id]},
                    {"text": "Rebuilt the system in Rust.", "evidence_ids": [card.id]},
                    {"text": "Missing citation.", "evidence_ids": [card.id, "unknown"]},
                    {"text": " ", "evidence_ids": [card.id]},
                    {"text": REWRITE, "evidence_ids": [card.id]},
                ],
            }
        ],
    }
    provider = _Provider(json.dumps(proposal))
    payload, markdown, _ = await generate_tailored_resume(
        target_title="Engineer",
        target_skills=["Python", "Rust"],
        approved_evidence=[card, extra],
        router=HybridLLMRouter(local_provider=MockLLMProvider(), cloud_provider=provider),
    )
    assert payload.summary == "Project experience with Python."
    assert payload.skill_groups == [
        SkillGroup(category="Languages", skills=["Python"]),
        SkillGroup(category="Backend & Distributed Systems", skills=["FastAPI"]),
    ]
    assert payload.used_evidence_ids == [card.id]
    assert payload.projects[0].title == card.title and not payload.projects[0].period
    assert [b.text for b in payload.projects[0].bullets] == [REWRITE]
    assert not any(word in markdown for word in ("Rust", fabricated, "Missing citation", "2025"))
    assert validate_resume_traceability(payload, [card, extra]) == []


async def test_empty_malformed_and_ungrounded_proposals_keep_the_local_resume(
    client: TestClient,
) -> None:
    card = _card(client)

    async def generate(
        provider: MockLLMProvider | None,
    ) -> tuple[StructuredResumePayload, str, int]:
        return await generate_tailored_resume(
            target_title="Search Engineer",
            target_skills=["Python"],
            approved_evidence=[card],
            router=HybridLLMRouter(local_provider=MockLLMProvider(), cloud_provider=provider)
            if provider
            else None,
        )

    baseline = await generate(None)
    assert baseline[0].projects and baseline[0].skill_groups
    assert await generate(MockLLMProvider()) == baseline
    for reply in (
        "not JSON",
        '{"projects": "not a list"}',
        '{"summary":"No projects"}',
        '{"projects":[{"title":"Search","bullets":[{"text":"Missing","evidence_ids":[]}]}]}',
        json.dumps(
            {
                "summary": "Discard this too.",
                "skill_groups": [{"category": "Discard", "skills": ["Python"]}],
                "projects": [
                    {
                        "title": "Bad",
                        "bullets": [{"text": "Improved by 10x.", "evidence_ids": [card.id]}],
                    }
                ],
            }
        ),
    ):
        assert await generate(_Provider(reply)) == baseline


async def test_multicard_rewrite_uses_all_and_only_its_citations(client: TestClient) -> None:
    search = _card(client)
    cache = search.model_copy(
        update={
            "id": "cache",
            "title": "Query cache",
            "sanitized_summary": "Tracked cache hits.",
            "tech_stack": ["Redis"],
            "metrics": {"hit_rate": "95%"},
        }
    )
    summary = "搜索延迟为 45 毫秒，缓存命中率为 95%。"
    proposal = {
        "summary": summary,
        "projects": [
            {
                "title": "搜索服务",
                "bullets": [
                    {"text": "用 Elixir 优化查询。", "evidence_ids": [search.id]},
                    {"text": "命中率达到 95%。", "evidence_ids": [search.id]},
                    {"text": summary, "evidence_ids": [search.id, cache.id]},
                ],
            }
        ],
    }
    provider = _Provider(json.dumps(proposal))
    payload, markdown, _ = await generate_tailored_resume(
        target_title="后端工程师",
        target_skills=["Python", "FastAPI", "Redis", "Elixir"],
        approved_evidence=[cache, search],
        router=HybridLLMRouter(local_provider=MockLLMProvider(), cloud_provider=provider),
        lang="zh",
    )
    request = json.loads(provider.requests[0].messages[-1].content)
    assert request["evidence"] == [search.approved_facts(), cache.approved_facts()]
    assert "后端服务与分布式架构" in request["capabilities"]
    assert payload.summary == summary and payload.used_evidence_ids == [search.id, cache.id]
    assert "Elixir" not in markdown and payload.missing_skills == ["Elixir"]
    (bullet,) = payload.projects[0].bullets
    assert bullet.text == summary and bullet.evidence_ids == [search.id, cache.id]
    assert bullet.matched_jd_keywords == ["Python", "FastAPI", "Redis"]


def test_each_representation_counts_for_links_and_summary_grounding(client: TestClient) -> None:
    card = _card(client)
    other = card.model_copy(update={"id": "other", "metrics": {"coverage": "85%"}})
    first = ResumeBullet(text="Served queries in 45 ms.", evidence_ids=[card.id])
    second = ResumeBullet(text="Measured 85% coverage.", evidence_ids=[other.id])
    payload = StructuredResumePayload(
        target_title="Engineer",
        summary="Achieved 85% coverage and 45 ms latency.",
        sections=[ResumeSection(heading="Legacy", bullets=[first])],
        projects=[ResumeProject(title="Search", bullets=[second])],
    )
    assert payload.linked_evidence_ids() == [card.id, other.id]
    assert validate_resume_traceability(payload, [card, other]) == []
    second.evidence_ids = [card.id]
    issues = validate_resume_traceability(payload, [card, other])
    assert any("Search" in issue and "85%" in issue for issue in issues)
    assert any("Summary" in issue and "85%" in issue for issue in issues)
    second.evidence_ids = [other.id]
    other.privacy_status = PrivacyApprovalStatus.LOCAL_ONLY
    assert any("unapproved" in e for e in validate_resume_traceability(payload, [card, other]))


def test_units_are_grounded_across_english_and_chinese(client: TestClient) -> None:
    card = _card(client)
    card.sanitized_summary = "Served 10 users and processed 5,000 requests in 8 minutes."
    card.metrics["speedup"] = "2x"
    for claim in (
        "Served 10 users at 45 milliseconds.",
        "为 10 名用户处理了 5000 次请求，耗时 8 分钟。",
        "速度提升 2 倍，延迟为 45 毫秒。",
    ):
        assert not unsupported_numbers(claim, [card])
    for claim in ("10 minutes", "10 倍", "5,000 QPS", "8 users", "2 years", "45 秒"):
        assert unsupported_numbers(claim, [card])
    assert "10 users" in evidence_bullet_text(card)
    card.sanitized_summary = "x" * 233 + " 5,000 requests per day."
    excerpt = evidence_bullet_text(card)
    assert "5,000" not in excerpt and not unsupported_numbers(excerpt, [card])


def test_patch_checks_both_copies_and_rerenders_after_a_one_sided_edit(client: TestClient) -> None:
    card = _card(client)
    blocked = _card(client, "local_only")
    saved = client.post(f"{RESUMES}/generate", json={"name": "V2", "use_llm": False}).json()
    url = f"{RESUMES}/{saved['id']}"
    for key in ("projects", "sections"):
        for change, status in (
            ({"text": "99.99% faster"}, 422),
            ({"text": " "}, 422),
            ({"evidence_ids": []}, 422),
            ({"evidence_ids": ["unknown"]}, 422),
            ({"evidence_ids": [blocked.id]}, 403),
        ):
            invalid = deepcopy(saved["structured_payload"])
            invalid[key][0]["bullets"][0].update(change)
            result = client.patch(url, json={"structured_payload": invalid})
            assert result.status_code == status
    bad_summary = {**saved["structured_payload"], "summary": "Delivered a 10x gain."}
    assert client.patch(url, json={"structured_payload": bad_summary}).status_code == 422
    assert client.get(url).json() == saved

    for key, text in (("projects", REWRITE), ("sections", SECOND)):
        edit = deepcopy(saved["structured_payload"])
        edit["used_evidence_ids"] = ["forged"]
        edit[key][0]["bullets"][0]["text"] = text
        result = client.patch(url, json={"structured_payload": edit})
        assert result.status_code == 200
        saved = result.json()
        fields = saved["structured_payload"]
        assert fields["used_evidence_ids"] == [card.id]
        assert fields["projects"][0]["bullets"] == fields["sections"][0]["bullets"]
        assert saved["content_markdown"].count(text) == 1
        assert client.get(f"{url}/export").text.count(text) == 1

    fields = deepcopy(saved["structured_payload"])
    fields["projects"][0]["bullets"][0]["text"] = "One edit"
    fields["sections"][0]["bullets"][0]["text"] = "A different edit"
    assert client.patch(url, json={"structured_payload": fields}).status_code == 422
    assert client.get(url).json() == saved


def test_patch_cannot_use_a_removed_project_to_support_summary_metrics(client: TestClient) -> None:
    search = _card(client)
    other = _card(client)
    item = f"/api/v1/evidence/{other.id}"
    assert client.patch(item, json={"metrics": {"latency": "12ms"}}).status_code == 200
    response = client.patch(f"{item}/approval", json={"privacy_status": "approved_sanitized"})
    assert response.status_code == 200
    options = {"name": "Draft", "use_llm": False, "evidence_ids": [search.id, other.id]}
    saved = client.post(f"{RESUMES}/generate", json=options).json()
    url = f"{RESUMES}/{saved['id']}"
    edit = deepcopy(saved["structured_payload"])
    edit["projects"].pop()
    edit["summary"] = "Served queries in 12 ms."
    denied = client.patch(url, json={"structured_payload": edit})
    assert denied.status_code == 422 and "12ms" in denied.json()["detail"]
    assert client.get(url).json() == saved
    edit["summary"] = "Served queries in 45 ms."
    result = client.patch(url, json={"structured_payload": edit})
    assert result.status_code == 200
    fields = result.json()["structured_payload"]
    assert fields["used_evidence_ids"] == [search.id]
    assert fields["sections"][0]["bullets"] == fields["projects"][0]["bullets"]


@pytest.mark.parametrize("lang", ["en", "zh"])
def test_ordered_escaped_single_column_exports(lang: Language, tmp_path: Path) -> None:
    unsafe = """<img src="a" onerror='bad()'>& $sections"""
    profile = CandidateProfileRead.model_validate(PROFILE_DATA)
    payload = StructuredResumePayload(
        lang=lang,
        candidate_name=profile.full_name,
        contact_line=profile.contact_line,
        location=profile.location,
        target_title="API Engineer",
        summary="Search specialist.",
        skills=["Hidden flat skill"],
        skill_groups=[SkillGroup(category="Backend", skills=["Python", "FastAPI"])],
        work_experience=profile.work_experience,
        projects=[
            ResumeProject(
                title="Query engine",
                role_or_context="API owner",
                period="2023",
                bullets=[ResumeBullet(text=REWRITE, evidence_ids=["card-id"])],
            )
        ],
        sections=[
            ResumeSection(
                heading="Hidden heading",
                bullets=[ResumeBullet(text="Hidden copy", evidence_ids=["card-id"])],
            )
        ],
        education=profile.education,
    )
    headings = (
        ["个人优势", "核心技能", "工作经历", "项目经历", "教育背景"]
        if lang == "zh"
        else ["Summary", "Skills", "Work Experience", "Projects", "Education"]
    )
    markdown = render_resume_markdown(payload)
    html = render_resume_html(payload)
    assert ("Backend：Python、FastAPI" if lang == "zh" else "Backend: Python, FastAPI") in markdown
    assert "break-inside: avoid" in html and "Microsoft YaHei" in html and "PingFang SC" in html
    # V3 aligns dates and skill labels within rows, keeping the sections in one column.
    assert "<table" not in html and "column-count:" not in html
    assert html.count("<section>") == len(headings)
    for document in (markdown, html):
        order = [
            "Jamie Lee",
            "API Engineer",
            "jamie@example.org",
            "Seattle",
            headings[0],
            "Search specialist.",
            headings[1],
            "Backend",
            "Python",
            "FastAPI",
            headings[2],
            "Example Inc.",
            "2021 - Present",
            "Remote",
            "Owned the internal tooling platform.",
            headings[3],
            "Query engine",
            "API owner",
            "2023",
            REWRITE,
            headings[4],
            "Lake College",
            "BS",
            "Computer Science",
            "2017 - 2021",
            "High honors",
        ]
        positions = [document.index(text) for text in order]
        assert positions == sorted(positions)
        assert (
            document.count(REWRITE) == 1 and "Hidden" not in document and "card-id" not in document
        )

    payload.location = unsafe
    payload.skill_groups = [SkillGroup(category=unsafe, skills=[unsafe])]
    payload.work_experience = [
        WorkExperienceItem(
            company=unsafe, role=unsafe, period=unsafe, location=unsafe, summary=unsafe
        )
    ]
    payload.projects = [
        ResumeProject(
            title=unsafe,
            role_or_context=unsafe,
            period=unsafe,
            bullets=[ResumeBullet(text=unsafe, evidence_ids=["card-id"])],
        )
    ]
    payload.education = [
        EducationItem(
            school=unsafe, degree=unsafe, major=unsafe, period=unsafe, highlights=[unsafe]
        )
    ]
    for path in (None, tmp_path / "absent.html"):
        document = render_resume_html(payload, path)
        assert "default-src 'none'" in document
        assert "<img" not in document and document.count(escape(unsafe)) == 17
    assert "<img" not in render_resume_markdown(payload)


def test_legacy_sections_and_flat_skills_still_render() -> None:
    legacy = StructuredResumePayload.model_validate(
        {
            "target_title": "Developer",
            "summary": "",
            "skills": ["Python", "SQL"],
            "sections": [
                {
                    "heading": "Relevant experience",
                    "bullets": [{"text": "Built the search API.", "evidence_ids": ["card-id"]}],
                }
            ],
        }
    )
    for document in (render_resume_markdown(legacy), render_resume_html(legacy)):
        assert "Python, SQL" in document and "Relevant experience" in document
        assert "Built the search API." in document
        assert "Projects" not in document and "Education" not in document
