"""Recruiter layouts, traceability and atomic, evidence-backed V3 refinements."""

import json
from copy import deepcopy
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from custom_kit.core.config import Settings
from custom_kit.domain.evidence import EvidenceRead
from custom_kit.domain.llm import LLMRequest, LLMResponse
from custom_kit.domain.models import ResumeBullet
from custom_kit.domain.resume import (
    ResumeDensity,
    ResumeGenerateRequest,
    ResumeProject,
    ResumeTemplateName,
    SkillAlignmentItem,
    SkillGroup,
    StructuredResumePayload,
    WorkExperienceItem,
)
from custom_kit.infrastructure.llm.mock import MockLLMProvider
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines import pdf_renderer
from custom_kit.pipelines.resume_engine import (
    generate_tailored_resume,
    render_resume_markdown,
    unsupported_numbers,
    validate_resume_traceability,
)
from custom_kit.services.resume import ResumeService

RESUMES = "/api/v1/resumes"
STYLE_KEY = "style_exemplars_only_do_not_copy_facts"
WRITTEN = "Built Python search handlers serving requests in 45 ms."
REFINED = "**Latency**: Tuned Python search handlers to serve requests in **45 ms**."
PRIVATE_NOTE = "PRIVATE_RECRUITER_NOTE"
PRIVATE_ALIGNMENT = "PRIVATE_ALIGNMENT_NOTE"
TARGETS = ["Python", "FastAPI", "Rust"]


@pytest.fixture()
def card(client: TestClient) -> EvidenceRead:
    created = client.post(
        "/api/v1/evidence",
        json={
            "title": "Search service",
            "source_ref": "private/search-notes.md",
            "raw_content": "Tuned Python search handlers and verified the response time.",
            "tech_stack": ["FastAPI"],
            "metrics": {"latency": "45ms", "services": "8 个"},
        },
    )
    key = created.json()["evidence"]["id"]
    result = client.patch(
        f"/api/v1/evidence/{key}/approval", json={"privacy_status": "approved_sanitized"}
    )
    return EvidenceRead.model_validate(result.json())


def _project(card: EvidenceRead, text: str = WRITTEN) -> ResumeProject:
    return ResumeProject(
        title="Catalog search",
        role_or_context="API development",
        summary="The search service responds in **45 ms**.",
        tech_stack=["Python", "FastAPI"],
        bullets=[ResumeBullet(text=text, evidence_ids=[card.id])],
    )


def test_inline_bold_escape_first_and_preserve_verifiable_units(card: EvidenceRead) -> None:
    inline = pdf_renderer.render_inline_bold_html
    assert inline('**<script>"x"&**') == "<strong>&lt;script&gt;&quot;x&quot;&amp;</strong>"
    assert (
        inline("**Latency** at **45 ms**") == "<strong>Latency</strong> at <strong>45 ms</strong>"
    )
    for malformed in ("****", "**two\nlines**", "**inner*star**", "unfinished**"):
        assert inline(malformed) == malformed
    assert not unsupported_numbers("**8 个**服务，延迟 **45 ms**。", [card])
    assert not unsupported_numbers("**45** ms", [card])
    assert unsupported_numbers("**99.9%**", [card]) == {"99.9%"}
    assert unsupported_numbers("**45** seconds", [card]) == {"45s"}


@pytest.mark.parametrize("template", ["classic", "latex", "modern"])
@pytest.mark.parametrize("density", ["standard", "compact"])
def test_all_layouts_are_escape_safe_single_column_a4(
    card: EvidenceRead, template: ResumeTemplateName, density: ResumeDensity
) -> None:
    unsafe = '<script>alert("x")</script>'
    project = _project(card, REFINED + " " + unsafe)
    project.period = "2023.05"
    project.summary += " " + unsafe
    project.tech_stack.append(unsafe)
    resume = StructuredResumePayload(
        template=template,
        density=density,
        candidate_name="J. Lee",
        location="深圳",
        contact_line="lee@example.org",
        target_title="Search Engineer",
        summary="**Search** & **quality** " + unsafe,
        skill_groups=[SkillGroup(category="Tools", skills=["Python", unsafe])],
        work_experience=[
            WorkExperienceItem(
                company="Demo", role="Engineer", period="2022.07 \u2013 至今", location="深圳"
            )
        ],
        projects=[project],
        review_notes=[PRIVATE_NOTE],
        alignment_map=[SkillAlignmentItem(skill="Rust", status="gap", note=PRIVATE_ALIGNMENT)],
    )
    html = pdf_renderer.render_resume_html(resume)
    markdown = render_resume_markdown(resume)
    assert f'<body class="t-{template} d-{density}">' in html
    margins = "10mm 13mm" if density == "compact" else "13mm 15mm"
    assert f"@page {{ size: A4; margin: {margins}; }}" in html
    assert "default-src 'none'; style-src 'unsafe-inline'" in html
    assert 'class="period">2022.07 \u2013 至今 · 深圳' in html
    assert "grid-template-columns: 116px" in html and "tabular-nums" in html
    assert '<p class="background">The search service responds in <strong>45 ms</strong>' in html
    assert "<strong>Latency</strong>" in html and "**" not in html
    assert REFINED in markdown and "**Search** &amp; **quality**" in markdown
    assert "The search service responds in **45 ms**." in markdown
    assert "Python, FastAPI" in markdown
    if template == "latex":
        assert "lee@example.org | 深圳" in html and '<span class="tech">[Python]</span>' in html
        assert "text-transform: uppercase" in html
    else:
        assert "lee@example.org<br>深圳" in html and '<span class="tech">Python</span>' in html
    if template == "modern":
        assert "print-color-adjust: exact" in html and "background: #14283c" in html
    if template == "classic":
        assert "border-left: 3pt solid #1d5b8c" in html
    for document in (html, markdown):
        assert "<script>" not in document and document.count("&lt;script&gt;") == 5
        assert all(secret not in document for secret in (PRIVATE_NOTE, PRIVATE_ALIGNMENT, "Rust"))
    if pdf_renderer.find_browser_executable() is not None:
        pdf = pdf_renderer.render_html_to_pdf(html)
        assert pdf.startswith(b"%PDF-") and b"%%EOF" in pdf
        assert PRIVATE_NOTE.encode() not in pdf and PRIVATE_ALIGNMENT.encode() not in pdf


def test_export_overrides_are_independent_and_do_not_modify_a_snapshot(
    client: TestClient, card: EvidenceRead, monkeypatch: pytest.MonkeyPatch
) -> None:
    body = {"name": "Snapshot", "use_llm": False, "template": "modern", "density": "compact"}
    saved = client.post(f"{RESUMES}/generate", json=body).json()
    fields = saved["structured_payload"]
    assert (fields["template"], fields["density"]) == ("modern", "compact")
    assert fields["review_notes"] == fields["alignment_map"] == []
    fields["review_notes"] = [PRIVATE_NOTE]
    fields["alignment_map"] = [{"skill": "Rust", "status": "gap", "note": PRIVATE_ALIGNMENT}]
    fields["projects"][0]["summary"] = "Served queries in **45 ms**."
    fields["projects"][0]["tech_stack"] = ["Python", "FastAPI"]
    url = f"{RESUMES}/{saved['id']}"
    response = client.patch(url, json={"structured_payload": fields})
    assert response.status_code == 200
    stored = response.json()
    assert PRIVATE_NOTE in response.text and PRIVATE_ALIGNMENT in response.text
    export = f"{url}/export"
    assert 'class="t-modern d-compact"' in client.get(export).text
    assert 'class="t-classic d-compact"' in client.get(f"{export}?template=classic").text
    assert 'class="t-modern d-standard"' in client.get(f"{export}?density=standard").text
    assert client.get(f"{export}?template=custom").status_code == 422
    assert client.get(f"{export}?density=invalid").status_code == 422
    for param in ({"template": "custom"}, {"density": "other"}):
        assert client.post(f"{RESUMES}/generate", json={**body, **param}).status_code == 422

    def capture_pdf(document: str) -> bytes:
        assert 'class="t-latex d-standard"' in document
        assert PRIVATE_NOTE not in document and PRIVATE_ALIGNMENT not in document
        return b"%PDF-print"

    monkeypatch.setattr(pdf_renderer, "render_html_to_pdf", capture_pdf)
    assert (
        client.get(f"{export}?format=pdf&template=latex&density=standard").content == b"%PDF-print"
    )
    markdown = client.get(f"{export}?format=markdown&template=classic").text
    assert PRIVATE_NOTE not in markdown and PRIVATE_ALIGNMENT not in markdown
    assert "Served queries in **45 ms**." in markdown
    assert client.get(url).json() == stored
    for edit in ({"summary": "Reached **99.9%**."}, {"tech_stack": ["Rust"]}):
        invalid = deepcopy(fields)
        invalid["projects"][0].update(edit)
        assert client.patch(url, json={"structured_payload": invalid}).status_code == 422
    assert client.get(url).json() == stored


def test_legacy_citation_swap_cannot_reassign_project_measurements(
    client: TestClient, card: EvidenceRead
) -> None:
    created = client.post(
        "/api/v1/evidence",
        json={
            "title": "Other search service",
            "source_ref": "private/other.md",
            "raw_content": "Built Python search handlers with FastAPI.",
            "metrics": {"latency": "12 ms"},
        },
    )
    other = created.json()["evidence"]["id"]
    assert (
        client.patch(
            f"/api/v1/evidence/{other}/approval", json={"privacy_status": "approved_sanitized"}
        ).status_code
        == 200
    )
    body = {"name": "Two projects", "use_llm": False, "evidence_ids": [card.id, other]}
    saved = client.post(f"{RESUMES}/generate", json=body).json()
    url = f"{RESUMES}/{saved['id']}"
    edit = saved["structured_payload"]
    edit["projects"][0]["summary"] = "Latency was **45 ms**."
    snapshot = client.patch(url, json={"structured_payload": edit}).json()
    legacy = deepcopy(snapshot["structured_payload"])
    legacy["sections"][0]["bullets"].reverse()
    response = client.patch(url, json={"structured_payload": legacy})
    assert response.status_code == 422 and "45ms" in response.json()["detail"]
    assert client.get(url).json() == snapshot


async def test_alignment_and_project_metadata_are_scoped_to_linked_evidence(
    card: EvidenceRead,
) -> None:
    other = card.model_copy(
        update={
            "id": "other",
            "title": "Cache",
            "sanitized_summary": "Added caching.",
            "tech_stack": ["Redis"],
            "metrics": {"result": "verified"},
        }
    )
    payload, markdown, score = await generate_tailored_resume(
        target_title="Backend",
        target_skills=["Redis", "Python", "Rust"],
        approved_evidence=[card, other],
        use_llm=False,
    )
    assert score == 67
    assert [(a.skill, a.status) for a in payload.alignment_map] == [
        ("Redis", "under_sold"),
        ("Python", "met"),
        ("Rust", "gap"),
    ]
    assert "Rust" not in markdown and not payload.review_notes
    assert "**latency 45ms**" in markdown
    assert "<strong>latency 45ms</strong>" in pdf_renderer.render_resume_html(payload)
    assert (payload.template, payload.density) == ("classic", "standard")
    assert not validate_resume_traceability(payload, [card, other])
    cache = next(project for project in payload.projects if project.title == "Cache")
    cache.summary = "Cache latency was **45 ms**."
    cache.tech_stack = ["Redis", "Python"]
    issues = validate_resume_traceability(payload, [card, other])
    assert any("Cache" in issue and "45ms" in issue for issue in issues)
    assert any("Cache" in issue and "Python" in issue for issue in issues)
    cache.bullets[0].evidence_ids.append(card.id)
    assert not validate_resume_traceability(payload, [card, other])


class _Provider(MockLLMProvider):
    def __init__(self, card: EvidenceRead, *, name: str = "fake-cloud") -> None:
        super().__init__()
        self.name = name
        self.requests: list[LLMRequest] = []
        self.writer: dict[str, Any] = {
            "summary": "Python developer.",
            "projects": [_project(card).model_dump()],
        }
        self.review: dict[str, Any] = {
            "refined_summary": "Tuned **Python** search latency to **45 ms**.",
            "refined_projects": [_project(card, REFINED).model_dump()],
            "review_notes": [PRIVATE_NOTE],
            "alignment_updates": [
                {"skill": "Python", "status": "mislabeled", "note": PRIVATE_ALIGNMENT},
                {"skill": "FastAPI", "status": "under_sold", "note": "Name the framework."},
            ],
        }

    @property
    def provider_name(self) -> str:
        return self.name

    @property
    def is_local(self) -> bool:
        return False

    async def generate(self, request: LLMRequest) -> LLMResponse:
        self.requests.append(request)
        response = await super().generate(request)
        assert request.task_name in {"resume_tailor", "resume_review"}
        response.content = json.dumps(
            self.writer if request.task_name == "resume_tailor" else self.review
        )
        return response

    def router(self) -> HybridLLMRouter:
        return HybridLLMRouter(local_provider=MockLLMProvider(), cloud_provider=self)


async def _generate(
    card: EvidenceRead, provider: _Provider, *, review_pass: bool = True
) -> tuple[StructuredResumePayload, str, int]:
    return await generate_tailored_resume(
        target_title="Backend Engineer",
        role_category="backend",
        target_skills=TARGETS,
        approved_evidence=[card],
        router=provider.router(),
        review_pass=review_pass,
    )


async def test_valid_refinement_is_saved_with_private_feedback_and_role_matched_styles(
    client: TestClient, db_session: Session, test_settings: Settings, card: EvidenceRead
) -> None:
    job = client.post(
        "/api/v1/jds",
        json={
            "title": "PrivateCo Backend Engineer",
            "role_category": "backend",
            "raw_content": "Python, FastAPI, Rust. Call hiring@example.org.",
        },
    ).json()
    assert (
        client.post(
            "/api/v1/privacy/rules", json={"pattern": "PrivateCo", "replacement": "[ORG]"}
        ).status_code
        == 201
    )
    for role, enabled, text in [
        ("backend", True, "Guide A"),
        ("backend", True, "Guide B"),
        ("backend", False, "Disabled"),
        ("sdet", True, "Wrong role"),
    ]:
        item = client.post(
            f"{RESUMES}/exemplars",
            json={
                "title": "Nonpublic title",
                "raw_text": "## Skills\n- **Risk**: Action",
                "role_category": role,
                "source_url": "https://github.com/author/repo/blob/main/resume.md",
            },
        ).json()
        result = client.patch(
            f"{RESUMES}/exemplars/{item['id']}",
            json={
                "style_notes": text,
                "enabled": enabled,
            },
        )
        assert result.status_code == 200
    provider = _Provider(card)
    request = ResumeGenerateRequest(
        name="Local version",
        candidate_name="Private Candidate",
        contact_line="private@example.org",
        target_jd_id=job["id"],
        template="modern",
        density="compact",
    )
    saved = await ResumeService(db_session).generate_resume(
        request, settings=test_settings, router=provider.router()
    )
    payload = StructuredResumePayload.model_validate(saved.structured_payload)
    assert [r.task_name for r in provider.requests] == ["resume_tailor", "resume_review"]
    writer, reviewer = provider.requests
    for call in provider.requests:
        prompt = call.messages[-1].content
        assert call.sanitized_approved and json.loads(prompt)["evidence"] == [card.approved_facts()]
        assert json.loads(prompt)["target_title"] == "[ORG] Backend Engineer"
        for private in (
            "Private Candidate",
            "PrivateCo",
            "hiring@example.org",
            "private@example.org",
            "Nonpublic title",
            "Local version",
            card.source_ref,
            "github.com",
            "Disabled",
            "Wrong role",
        ):
            assert private not in prompt
    styles = json.loads(writer.messages[-1].content)[STYLE_KEY]
    assert len(styles) == 3
    assert {"Guide A", "Guide B"} <= {s["style_notes"] for s in styles}
    assert all(set(style) == {"style_notes", "bullet_patterns", "section_tips"} for style in styles)
    assert (
        "Never copy" in writer.messages[-2].content and "tech_stack" in writer.messages[-2].content
    )
    assert (
        WRITTEN in reviewer.messages[-1].content and STYLE_KEY not in reviewer.messages[-1].content
    )
    assert saved.match_score == 67 and payload.used_evidence_ids == [card.id]
    assert payload.review_notes == [PRIVATE_NOTE]
    assert [(a.skill, a.status) for a in payload.alignment_map] == [
        ("Python", "mislabeled"),
        ("FastAPI", "under_sold"),
        ("Rust", "gap"),
    ]
    assert payload.summary == provider.review["refined_summary"]
    assert payload.projects[0].bullets == payload.sections[0].bullets
    assert payload.sections[0].bullets[0].matched_jd_keywords == ["Python", "FastAPI"]
    assert REFINED in saved.content_markdown and WRITTEN not in saved.content_markdown
    assert not validate_resume_traceability(payload, [card])
    html = client.get(f"{RESUMES}/{saved.id}/export").text
    assert "<strong>Latency</strong>" in html and '<body class="t-modern d-compact">' in html
    for document in (html, saved.content_markdown):
        assert all(secret not in document for secret in (PRIVATE_NOTE, PRIVATE_ALIGNMENT, "Rust"))

    provider.requests.clear()
    request.include_exemplars = False
    request.review_pass = False
    await ResumeService(db_session).generate_resume(
        request, settings=test_settings, router=provider.router()
    )
    (only_writer,) = provider.requests
    assert STYLE_KEY not in json.loads(only_writer.messages[-1].content)


@pytest.mark.parametrize(
    "invalid",
    [
        "metric",
        "skill",
        "stack",
        "foreign_tool",
        "keyword",
        "context",
        "project_summary",
        "summary",
        "citation",
        "gap_promotion",
        "unknown_alignment",
        "schema",
    ],
)
async def test_review_fails_atomically_retaining_the_entire_writer_draft(
    card: EvidenceRead, invalid: str
) -> None:
    baseline = await _generate(card, _Provider(card), review_pass=False)
    provider = _Provider(card)
    review = provider.review
    project = review["refined_projects"][0]
    if invalid in ("metric", "skill"):
        bad = "Improved by **99.9%**." if invalid == "metric" else "Rebuilt using **Rust**."
        project["bullets"].append({"text": bad, "evidence_ids": [card.id]})
    elif invalid in ("stack", "foreign_tool"):
        project["tech_stack"].append("Kubernetes" if invalid == "stack" else "UnknownTool")
    elif invalid == "keyword":
        project["bullets"][0]["matched_jd_keywords"] = ["Rust"]
    elif invalid == "context":
        project["role_or_context"] = "Kafka architect"
    elif invalid == "project_summary":
        project["summary"] = "Measured **45 seconds**."
    elif invalid == "summary":
        review["refined_summary"] = "Rust specialist."
    elif invalid == "citation":
        project["bullets"][0]["evidence_ids"] = ["unknown"]
    elif invalid == "schema":
        review["refined_projects"] = "not a list"
    else:
        review["alignment_updates"] = [
            {"skill": "Rust" if invalid == "gap_promotion" else "Other", "status": "met"}
        ]
    assert await _generate(card, provider) == baseline
    assert [req.task_name for req in provider.requests] == ["resume_tailor", "resume_review"]


async def test_partial_reviewer_copy_keeps_writer_metadata_and_uses_role_from_title(
    card: EvidenceRead,
) -> None:
    provider = _Provider(card)
    refined = _project(card, REFINED)
    provider.review["refined_projects"] = [refined.model_dump(include={"title", "bullets"})]
    payload, _, _ = await generate_tailored_resume(
        target_title="Senior Backend Engineer",
        target_skills=TARGETS,
        approved_evidence=[card],
        router=provider.router(),
    )
    assert payload.projects[0].tech_stack == refined.tech_stack
    assert payload.projects[0].summary == refined.summary
    assert payload.projects[0].role_or_context == refined.role_or_context
    assert payload.projects[0].bullets[0].text == REFINED
    styles = json.loads(provider.requests[0].messages[-1].content)[STYLE_KEY]
    assert 1 <= len(styles) <= 3
    assert any("{Bottleneck}" in str(style) for style in styles)


async def test_writer_filters_bad_metadata_and_skips_review_for_mock_or_invalid_drafts(
    card: EvidenceRead,
) -> None:
    provider = _Provider(card, name="mock")
    project = provider.writer["projects"][0]
    project.update(summary="Unsupported **99.9%**", tech_stack=["python", "Rust", "FakeLib"])
    payload, markdown, _ = await _generate(card, provider)
    assert len(provider.requests) == 1 and not payload.review_notes
    assert not payload.projects[0].summary and payload.projects[0].tech_stack == ["Python"]
    assert WRITTEN in markdown and "FakeLib" not in markdown
    provider = _Provider(card)
    provider.writer["projects"][0]["bullets"][0]["text"] = "Unsupported 99.9%."
    fallback = await _generate(card, provider)
    assert len(provider.requests) == 1
    assert fallback == await generate_tailored_resume(
        target_title="Backend Engineer",
        target_skills=TARGETS,
        approved_evidence=[card],
        use_llm=False,
    )
