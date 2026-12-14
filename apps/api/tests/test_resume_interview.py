"""Privacy, grounding and end-to-end resume, export and interview workflows."""

import json
import subprocess
from html import escape
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from typer.testing import CliRunner

from custom_kit import cli
from custom_kit.core.config import Settings
from custom_kit.core.exceptions import PDFRenderError
from custom_kit.domain.evidence import EvidenceRead
from custom_kit.domain.interview import InterviewQuestionRead
from custom_kit.domain.llm import LLMRequest, LLMResponse, LLMTaskTier
from custom_kit.domain.models import (
    EvidenceSourceType,
    JDCreate,
    PrivacyApprovalStatus,
    ResumeBullet,
)
from custom_kit.domain.resume import ResumeSection, StructuredResumePayload
from custom_kit.infrastructure.db.base import Base
from custom_kit.infrastructure.db.session import DatabaseManager
from custom_kit.infrastructure.db.tables import EvidenceItemTable
from custom_kit.infrastructure.llm.mock import MockLLMProvider
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines import pdf_renderer
from custom_kit.pipelines.interview_engine import generate_interview_questions
from custom_kit.pipelines.resume_engine import (
    diagnose_fit,
    generate_tailored_resume,
    validate_resume_traceability,
)
from custom_kit.repositories.llm_audit import LLMAuditRepository
from custom_kit.services.job_description import JobDescriptionService
from custom_kit.services.resume import ResumeService

EVIDENCE = "/api/v1/evidence"
JDS = "/api/v1/jds"
RESUMES = "/api/v1/resumes"
INTERVIEWS = "/api/v1/interviews"
AUDIT = "/api/v1/system/audit-logs"
RULES = "/api/v1/privacy/rules"
DOCUMENT = {
    "title": "Search API",
    "source_ref": "private/engineering/notes.md",
    "raw_content": "Built Python 3.12 search endpoints and tested them with pytest.",
    "tech_stack": ["FastAPI"],
    "metrics": {"latency": "45ms", "availability": "99.9%"},
}


def _card(client: TestClient, status: str = "approved_sanitized") -> EvidenceRead:
    response = client.post(EVIDENCE, json=DOCUMENT)
    assert response.status_code == 201
    card = response.json()["evidence"]
    approval = client.patch(f"{EVIDENCE}/{card['id']}/approval", json={"privacy_status": status})
    assert approval.status_code == 200
    return EvidenceRead.model_validate(approval.json())


def _payload(card: EvidenceRead, text: str) -> StructuredResumePayload:
    bullet = ResumeBullet(text=text, evidence_ids=[card.id])
    return StructuredResumePayload(
        target_title="Engineer",
        summary="Search",
        sections=[ResumeSection(heading="Projects", bullets=[bullet])],
    )


@pytest.mark.parametrize("status", ["pending_review", "local_only"])
def test_privacy_gate_blocks_unapproved_and_missing_cards(client: TestClient, status: str) -> None:
    blocked = _card(client, status)
    for action, body in (("diagnose", {}), ("generate", {"name": "Test"})):
        url = f"{RESUMES}/{action}"
        empty = client.post(url, json=body)
        assert empty.status_code == 422
        assert "approve at least one" in empty.json()["detail"].lower()
        denied = client.post(url, json={**body, "evidence_ids": [blocked.id]})
        assert denied.status_code == 403
        assert denied.json()["error_code"] == "PRIVACY_POLICY_VIOLATION"
        missing = client.post(url, json={**body, "evidence_ids": ["unknown"]})
        assert missing.status_code == 404
    approved = _card(client)
    for ids, code in (([approved.id, blocked.id], 403), ([approved.id, "missing"], 404), ([], 422)):
        response = client.post(
            f"{RESUMES}/generate", json={"name": "Mixed", "evidence_ids": ids, "use_llm": False}
        )
        assert response.status_code == code
    assert client.get(AUDIT).json() == []
    assert client.get(RESUMES).json() == []


def test_role_profile_uses_all_approved_cards(client: TestClient, db_session: Session) -> None:
    first = _card(client)
    db_session.add_all(
        [
            EvidenceItemTable(title="Unreviewed", source_ref="local", source_type="markdown_doc")
            for _ in range(51)
        ]
    )
    db_session.commit()
    for role, text in (("backend", "Build with PYTHON and k8s."), ("other", "Design with React.")):
        job = client.post(
            JDS, json={"title": "Engineer", "role_category": role, "raw_content": text}
        )
        assert job.status_code == 201
    diagnosis = client.post(f"{RESUMES}/diagnose", json={"role_category": "backend"}).json()
    assert diagnosis["target_label"] == "backend"
    assert diagnosis["used_evidence_ids"] == [first.id]
    assert diagnosis["skipped_unapproved_count"] == 51
    assert diagnosis["match_score"] == 50
    assert diagnosis["missing_skills"] == ["Kubernetes"]
    assert client.post(f"{RESUMES}/diagnose", json={"jd_id": "missing"}).status_code == 404


@pytest.mark.parametrize(
    "edit", [{"title": "Changed title"}, {"tech_stack": ["Go"]}, {"metrics": {"latency": "12ms"}}]
)
def test_review_covers_every_outbound_field(client: TestClient, edit: dict[str, object]) -> None:
    card = _card(client)
    url = f"{EVIDENCE}/{card.id}"
    same = client.patch(url, json={"title": card.title, "metrics": card.metrics})
    assert same.json()["privacy_status"] == "approved_sanitized"
    assert client.patch(url, json=edit).json()["privacy_status"] == "pending_review"
    response = client.post(f"{RESUMES}/generate", json={"name": "Test", "evidence_ids": [card.id]})
    assert response.status_code == 403
    assert client.get(AUDIT).json() == []


async def test_git_bullet_uses_reviewed_subjects_and_metrics(client: TestClient) -> None:
    card = _card(client)
    card.source_type = EvidenceSourceType.GIT_REPO
    card.sanitized_summary = (
        "Repository: Search API\nModules: app\nStack: FastAPI\n"
        "Recent commits:\n- Bound search requests\n- Add retry tests"
    )
    card.metrics = {"p95_latency": "45ms"}
    payload, markdown, _ = await generate_tailored_resume(
        target_title="Developer", target_skills=[], approved_evidence=[card], use_llm=False
    )
    assert "Repository:" not in markdown and "Recent commits:" not in markdown
    assert "Bound search requests. Add retry tests (**latency 45ms**)." in markdown
    assert validate_resume_traceability(payload, [card]) == []


@pytest.mark.parametrize("summary", ["Measured 45\nms under load", "x" * 235 + " 45 ms under load"])
async def test_summary_clipping_never_splits_a_measurement(
    client: TestClient, summary: str
) -> None:
    card = _card(client)
    card.sanitized_summary = summary
    card.metrics = {}
    payload, _, _ = await generate_tailored_resume(
        target_title="Engineer", target_skills=[], approved_evidence=[card], use_llm=False
    )
    assert validate_resume_traceability(payload, [card]) == []


async def test_fit_ranking_and_canonicalization(client: TestClient) -> None:
    api = _card(client)
    infra = api.model_copy(
        update={
            "id": "infra",
            "tech_stack": ["K8s"],
            "title": "Platform",
            "sanitized_summary": "Deployed services.",
            "metrics": {},
        }
    )
    targets = ["python", "PyTest", "pytest", "FASTAPI", "Kubernetes", "Rust"]
    result = diagnose_fit(targets, "Backend", [infra, api])
    assert result.match_score == 80
    assert result.matched_skills == ["Python", "pytest", "FastAPI", "Kubernetes"]
    assert result.missing_skills == ["Rust"]
    assert any("Rust" in text for text in result.recommendations)
    assert any("Platform" in text for text in result.recommendations)
    payload, markdown, score = await generate_tailored_resume(
        target_title="Backend", target_skills=targets, approved_evidence=[infra, api], use_llm=False
    )
    assert score == result.match_score
    assert payload.used_evidence_ids == [api.id, infra.id]
    assert payload.sections[0].bullets[0].matched_jd_keywords == ["Python", "pytest", "FastAPI"]
    assert "Rust" not in markdown and api.id not in markdown
    assert validate_resume_traceability(payload, [infra, api]) == []


def test_numbers_must_be_supported_by_the_exact_linked_cards(client: TestClient) -> None:
    api = _card(client).model_copy(
        update={
            "title": "Search for 500 users",
            "tech_stack": ["FastAPI", "Tool 10x"],
            "sanitized_summary": "Built with Python 3.12 on 195 hosts.",
        }
    )
    other = api.model_copy(update={"id": "other", "metrics": {"speed": "95%"}})
    payload = _payload(api, "1. Python 3.12, 45 ms, 99.9%, 500 users, 10x.")
    assert validate_resume_traceability(payload, [api]) == []
    bullet = payload.sections[0].bullets[0]
    for number in ("95%", "95", "9%", "12", "45%", "50", "3.1", "99.99%"):
        bullet.text = f"Improved speed by {number}"
        errors = validate_resume_traceability(payload, [api, other])
        assert any(number in error for error in errors)
    bullet.text = "Improved by 95%"
    bullet.evidence_ids = [api.id, other.id]
    assert validate_resume_traceability(payload, [api, other]) == []
    other.privacy_status = PrivacyApprovalStatus.LOCAL_ONLY
    assert any("other" in err for err in validate_resume_traceability(payload, [api, other]))
    bullet.text = "Built search"
    for ids in ([], ["fake"], [api.id, "fake"]):
        bullet.evidence_ids = ids
        assert validate_resume_traceability(payload, [api])


class _Remote:
    provider_name = "remote"
    model_name = "test"
    is_local = False

    def __init__(self, reply: str) -> None:
        self.requests: list[LLMRequest] = []
        self.reply = reply

    async def generate(self, request: LLMRequest) -> LLMResponse:
        self.requests.append(request)
        return LLMResponse(
            content=self.reply,
            model=self.model_name,
            provider=self.provider_name,
            tier=request.tier,
        )


async def test_provider_allowlist_and_grounded_fallback(client: TestClient) -> None:
    card = _card(client)
    card.raw_local_metadata = {"secret": "never-send"}
    remote = _Remote(_payload(card, "Improved latency by 95%").model_dump_json())
    router = HybridLLMRouter(local_provider=MockLLMProvider(), cloud_provider=remote)
    payload, markdown, score = await generate_tailored_resume(
        target_title="Local title",
        target_skills=["Python", "Kafka"],
        approved_evidence=[card],
        candidate_name="Local name",
        contact_line="private@example.org",
        router=router,
    )
    assert "95%" not in markdown and "45ms" in markdown and score == 50
    assert payload.sections[0].bullets[0].evidence_ids == [card.id]
    payload.sections[0].bullets[0].text = "private edit"
    remote.reply = "not JSON"
    unrelated = card.model_copy(update={"id": "unused", "title": "Other project"})
    questions = await generate_interview_questions(
        resume_payload=payload, approved_evidence=[card, unrelated], count=5, router=router
    )
    assert len(questions) == 5
    assert all(item.evidence_ids == [card.id] for item in questions)
    assert [r.task_name for r in remote.requests] == ["resume_tailor", "interview_generate"]
    for request in remote.requests:
        assert request.sanitized_approved and request.tier == LLMTaskTier.CLOUD_REASONING
        prompt = "\n".join(m.content for m in request.messages)
        for secret in (
            "raw_local_metadata",
            "source_ref",
            card.source_ref,
            "never-send",
            "Local name",
            "private@example.org",
            "private edit",
        ):
            assert secret not in prompt
        data = json.loads(request.messages[-1].content)
        if request.task_name == "resume_tailor":
            assert data["target_title"] == "Local title"
            assert data["target_skills"] == ["Python", "Kafka"]
            assert data["matched_skills"] == ["Python"]
            assert data["missing_skills"] == ["Kafka"]
            assert data["capabilities"] == {"Backend & Distributed Systems": ["Python", "Kafka"]}
        else:
            assert "Local title" not in prompt
        assert data["evidence"] == [
            card.model_dump(include={"id", "title", "sanitized_summary", "tech_stack", "metrics"})
        ]
    assert data["bullets"][0]["evidence_ids"] == [card.id]


@pytest.mark.parametrize(
    "reply", ["Invented a distributed payment platform", "malformed", "fake ID"]
)
async def test_model_claim_cannot_borrow_a_valid_link(client: TestClient, reply: str) -> None:
    card = _card(client)
    proposal = _payload(card, reply)
    if reply == "fake ID":
        proposal.sections[0].bullets[0].evidence_ids = ["fake"]
    remote = _Remote("invalid" if reply == "malformed" else proposal.model_dump_json())
    router = HybridLLMRouter(local_provider=MockLLMProvider(), cloud_provider=remote)
    payload, markdown, _ = await generate_tailored_resume(
        target_title="Developer", target_skills=["Python"], approved_evidence=[card], router=router
    )
    assert reply not in markdown and "45ms" in markdown
    assert payload.linked_evidence_ids() == [card.id]


async def test_valid_polish_and_partial_interview_batch(client: TestClient) -> None:
    card = _card(client)
    proposal = _payload(card, "Built Python 3.12 search endpoints.")
    proposal.candidate_name = "Invented"
    proposal.summary = "Invented 95% improvement"
    proposal.used_evidence_ids = ["wrong"]
    remote = _Remote(proposal.model_dump_json())
    router = HybridLLMRouter(local_provider=MockLLMProvider(), cloud_provider=remote)
    payload, markdown, _ = await generate_tailored_resume(
        target_title="Developer", target_skills=["Python"], approved_evidence=[card], router=router
    )
    assert "Invented" not in markdown
    assert payload.used_evidence_ids == [card.id]
    assert payload.sections[0].bullets[0].text == "Built Python 3.12 search endpoints."
    assert payload.sections[0].bullets[0].matched_jd_keywords == ["Python"]
    item = {
        "category": "project_deep_dive",
        "question": "How did you test the Search API?",
        "answer_outline": "Explain how pytest exercises FastAPI.",
        "follow_up_chain": ["What failed?", "How did you fix it?", "How did you verify it?"],
        "evidence_ids": [card.id],
    }
    remote.reply = json.dumps(
        {
            "items": [
                item,
                {**item, "question": "Forged?", "evidence_ids": [card.id, "wrong"]},
                {**item, "question": "How did you cut latency by 95%?"},
                item,
            ]
        }
    )
    questions = await generate_interview_questions(
        resume_payload=payload, approved_evidence=[card], count=4, router=router
    )
    assert questions[0].question == item["question"]
    assert "FastAPI" in questions[0].answer_outline and "45ms" in questions[0].answer_outline
    request = json.loads(remote.requests[-1].messages[-1].content)
    assert request["bullets"][0]["text"] == "Built Python 3.12 search endpoints."
    assert len({q.question for q in questions}) == 4
    assert all(q.evidence_ids == [card.id] and "95%" not in q.question for q in questions)
    remote.reply = json.dumps({"items": [{**item, "follow_up_chain": ["Too short?"]}]})
    fallback = await generate_interview_questions(
        resume_payload=payload, approved_evidence=[card], count=15, router=router
    )
    assert len(fallback) == 15
    assert all(3 <= len(q.follow_up_chain) <= 5 for q in fallback)


def test_resume_and_interview_flow(client: TestClient) -> None:
    jd = client.post(
        JDS,
        json={
            "title": "Backend Engineer",
            "raw_content": "Build Python, FastAPI, pytest and K8s tools.",
        },
    )
    assert jd.status_code == 201
    jd_id = jd.json()["id"]
    assert client.post(f"{JDS}/{jd_id}/parse").status_code == 200
    card = _card(client)
    _card(client, "pending_review")
    fit = client.post(f"{RESUMES}/diagnose", json={"jd_id": jd_id})
    assert fit.status_code == 200
    assert fit.json()["skipped_unapproved_count"] == 1
    assert fit.json()["matched_skills"] == ["Python", "FastAPI", "pytest"]
    assert fit.json()["missing_skills"] == ["Kubernetes"]
    generated = client.post(
        f"{RESUMES}/generate",
        json={
            "name": "Backend",
            "target_jd_id": jd_id,
            "candidate_name": "Taylor",
            "contact_line": "candidate@example.org",
        },
    )
    assert generated.status_code == 201
    resume = generated.json()
    assert resume["match_score"] == fit.json()["match_score"] == 75
    structured = resume["structured_payload"]
    assert structured["used_evidence_ids"] == [card.id]
    bullet = structured["sections"][0]["bullets"][0]
    assert bullet["evidence_ids"] == [card.id] and "45ms" in bullet["text"]
    assert "Kubernetes" not in resume["content_markdown"]
    url = f"{RESUMES}/{resume['id']}"
    assert client.get(url).json() == resume
    assert client.get(RESUMES, params={"target_jd_id": jd_id, "limit": 1}).json() == [resume]
    assert client.get(RESUMES, params={"target_jd_id": "unknown"}).json() == []
    assert client.get(RESUMES, params={"offset": 1}).json() == []
    structured["candidate_name"] = "Taylor <script>alert('x')</script>"
    structured["used_evidence_ids"] = ["fake"]
    edited = client.patch(url, json={"name": "Draft", "structured_payload": structured})
    assert edited.status_code == 200
    assert edited.json()["name"] == "Draft"
    assert edited.json()["structured_payload"]["used_evidence_ids"] == [card.id]
    assert "Taylor" in edited.json()["content_markdown"]
    assert edited.json()["content_markdown"] != resume["content_markdown"]
    html = client.get(f"{url}/export")
    assert html.status_code == 200 and html.headers["content-type"].startswith("text/html")
    assert "<script>" not in html.text and escape(structured["candidate_name"]) in html.text
    assert "45ms" in html.text and card.id not in html.text
    assert "@page { size: A4; margin: 13mm 15mm; }" in html.text
    assert "https://" not in html.text
    assert client.get(f"{url}/export?format=docx").status_code == 422
    markdown = client.get(f"{url}/export?format=markdown")
    assert markdown.headers["content-type"].startswith("text/markdown")
    assert markdown.text == edited.json()["content_markdown"]
    if pdf_renderer.find_browser_executable() is not None:
        pdf = client.get(f"{url}/export?format=pdf")
        assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF-")
        assert pdf.headers["content-type"] == "application/pdf"
    manual = client.patch(
        url, json={"structured_payload": structured, "content_markdown": "# Custom"}
    )
    assert manual.json()["content_markdown"] == "# Custom"
    assert client.get(f"{url}/export?format=markdown").text == "# Custom"
    response = client.post(f"{INTERVIEWS}/generate", json={"resume_version_id": resume["id"]})
    assert response.status_code == 201
    questions = response.json()
    assert len(questions) == 5
    assert {q["category"] for q in questions} == {
        "project_deep_dive",
        "architecture_tradeoff",
        "jd_gap",
        "reliability_testing",
    }
    for question in questions:
        assert question["resume_version_id"] == resume["id"]
        assert question["evidence_ids"] == [card.id]
        assert card.title in question["question"]
        assert 3 <= len(question["follow_up_chain"]) <= 5
        assert "FastAPI" in question["answer_outline"] and "45ms" in question["answer_outline"]
    gap = next(q for q in questions if q["category"] == "jd_gap")
    assert "Kubernetes" in gap["question"]
    filters = {"resume_version_id": resume["id"], "category": "jd_gap", "limit": 1}
    assert client.get(INTERVIEWS, params=filters).json() == [gap]
    assert client.get(INTERVIEWS, params={**filters, "offset": 1}).json() == []
    assert client.get(INTERVIEWS, params={"resume_version_id": "missing"}).json() == []
    question_url = f"{INTERVIEWS}/{gap['id']}"
    assert client.get(question_url).json() == gap
    changes = {"answer_outline": "Prototype a deployment", "follow_up_chain": ["How?", "Why?"]}
    updated = client.patch(question_url, json=changes)
    assert updated.status_code == 200
    assert all(updated.json()[key] == value for key, value in changes.items())
    logs = client.get(AUDIT).json()
    assert {log["task_name"] for log in logs} == {"jd_parse", "resume_tailor", "interview_generate"}
    assert len(logs) == 3
    assert all(log["sanitized_approved"] and log["total_tokens"] > 0 for log in logs)
    assert client.delete(question_url).status_code == 204
    assert client.delete(url).status_code == 204
    for missing in (
        client.get(question_url),
        client.patch(question_url, json=changes),
        client.delete(question_url),
        client.get(url),
        client.patch(url, json={"name": "Gone"}),
        client.delete(url),
        client.get(f"{url}/export"),
        client.post(f"{INTERVIEWS}/generate", json={"resume_version_id": resume["id"]}),
    ):
        assert missing.status_code == 404


def test_edits_and_interviews_recheck_approval_and_grounding(client: TestClient) -> None:
    card = _card(client)
    blocked = _card(client, "local_only")
    resume = client.post(f"{RESUMES}/generate", json={"name": "Draft", "use_llm": False}).json()
    url = f"{RESUMES}/{resume['id']}"
    for ids, text, code in (
        ([card.id, blocked.id], "Search", 403),
        (["fake"], "Search", 422),
        ([card.id], "Saved 95%", 422),
        ([], "Search", 422),
    ):
        payload = _payload(card, text)
        payload.sections[0].bullets[0].evidence_ids = ids
        result = client.patch(
            url, json={"name": "Bad edit", "structured_payload": payload.model_dump()}
        )
        assert result.status_code == code
        assert client.get(url).json() == resume
    client.patch(f"{EVIDENCE}/{card.id}/approval", json={"privacy_status": "local_only"})
    denied = client.post(f"{INTERVIEWS}/generate", json={"resume_version_id": resume["id"]})
    assert denied.status_code == 403
    assert client.get(INTERVIEWS).json() == []
    assert client.get(AUDIT).json() == []


@pytest.fixture()
def practice_question(client: TestClient) -> InterviewQuestionRead:
    _card(client)
    resume = client.post(f"{RESUMES}/generate", json={"name": "Draft", "use_llm": False}).json()
    batch = client.post(
        f"{INTERVIEWS}/generate",
        json={"resume_version_id": resume["id"], "use_llm": False, "count": 1},
    )
    assert batch.status_code == 201
    return InterviewQuestionRead.model_validate(batch.json()[0])


def test_practice_rubric_and_follow_up_progression(
    client: TestClient, practice_question: InterviewQuestionRead
) -> None:
    url = f"{INTERVIEWS}/{practice_question.id}"
    answer = (
        "When search slowed down, my goal was to reduce latency. "
        "I implemented a FastAPI cache and reduced response time to 45 ms."
    )
    prompts = practice_question.follow_up_chain
    for index, next_prompt in enumerate([*prompts, None]):
        response = client.post(f"{url}/practice", json={"answer": answer, "follow_up_index": index})
        assert response.status_code == 200
        feedback = response.json()
        assert feedback["score"] == 100
        assert feedback["star_coverage"] == dict.fromkeys(
            ("situation", "task", "action", "result"), True
        )
        assert feedback["strengths"] and not feedback["gaps"]
        assert feedback["next_follow_up"] == next_prompt
        assert feedback["is_complete"] is (next_prompt is None)
        assert feedback["used_llm"] is False
    weak = client.post(f"{url}/practice", json={"answer": "It went well."}).json()
    assert weak["score"] == 0 and weak["gaps"] and not any(weak["star_coverage"].values())
    assert weak["next_follow_up"] == prompts[0]
    assert client.get(url).json() == practice_question.model_dump(mode="json")
    assert client.get(AUDIT).json() == []


def test_practice_uses_only_current_linked_tools_and_measured_values(
    client: TestClient, practice_question: InterviewQuestionRead
) -> None:
    url = f"{INTERVIEWS}/{practice_question.id}"
    client.patch(url, json={"follow_up_chain": []})
    other = _card(client)
    client.patch(f"{EVIDENCE}/{other.id}", json={"tech_stack": ["Redis"]})
    client.patch(f"{EVIDENCE}/{other.id}/approval", json={"privacy_status": "approved_sanitized"})
    for answer, score in (("Redis 3.12", 0), ("FastAPIs", 0), ("fastapi 45ms", 30)):
        reply = client.post(f"{url}/practice", json={"answer": answer}).json()
        assert reply["score"] == score
        assert reply["is_complete"] and reply["next_follow_up"] is None
    client.patch(
        f"{EVIDENCE}/{practice_question.evidence_ids[0]}/approval",
        json={"privacy_status": "local_only"},
    )
    reply = client.post(f"{url}/practice", json={"answer": "fastapi 45ms"}).json()
    assert reply["score"] == 15


def test_practice_redacts_before_remote_coaching_and_keeps_local_control(
    client: TestClient,
    practice_question: InterviewQuestionRead,
    test_settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    remote = _Remote(
        json.dumps(
            {
                "strengths": ["Clear ownership."],
                "gaps": ["Explain the trade-off."],
                "next_follow_up": "Skip the chain.",
                "score": 100,
                "is_complete": True,
            }
        )
    )
    test_settings.cloud_llm_provider = "openai_compatible"
    monkeypatch.setattr(
        "custom_kit.infrastructure.llm.router.OpenAICompatibleProvider", lambda **_: remote
    )
    url = f"{INTERVIEWS}/{practice_question.id}"
    client.patch(url, json={"answer_outline": "private outline", "follow_up_chain": ["private?"]})
    rule = {"pattern": r"Project-\d+", "is_regex": True, "replacement": "[PROJECT]"}
    assert client.post(RULES, json=rule).status_code == 201
    disabled = {"pattern": "Public", "replacement": "[HIDDEN]", "enabled": False}
    assert client.post(RULES, json=disabled).status_code == 201
    answer = "Public Project-29 dev@corp.example build.corp 10.3.4.5 sk-abcdef0123456789"
    local = client.post(f"{url}/practice", json={"answer": answer}).json()
    assert not remote.requests
    payload = {"answer": answer, "use_llm": True}
    feedback = client.post(f"{url}/practice", json=payload).json()
    assert feedback["used_llm"] is True
    assert feedback["score"] == local["score"] < 100
    assert feedback["next_follow_up"] == "private?" and not feedback["is_complete"]
    assert feedback["strengths"] == [*local["strengths"], "Clear ownership."]
    assert feedback["gaps"] == [*local["gaps"], "Explain the trade-off."]
    (request,) = remote.requests
    assert request.task_name == "interview_practice"
    assert request.sanitized_approved and request.tier == LLMTaskTier.CLOUD_REASONING
    user_message = json.loads(request.messages[-1].content)
    assert user_message == {
        "answer": (
            "Public [PROJECT] [REDACTED_EMAIL] [REDACTED_INTERNAL_URL] "
            "[REDACTED_IP] [REDACTED_SECRET]"
        ),
        "star_coverage": local["star_coverage"],
    }
    for private in (*answer.split()[1:], "private outline", "private?", "Search API"):
        assert private not in request.model_dump_json()
    remote.reply = "invalid JSON"
    assert client.post(f"{url}/practice", json=payload).json() == local
    logs = client.get(AUDIT).json()
    assert len(logs) == 2 and all(log["task_name"] == "interview_practice" for log in logs)
    assert all(log["sanitized_approved"] and log["provider"] == "remote" for log in logs)
    assert "Project-29" not in json.dumps(logs)


def test_mock_practice_preserves_local_feedback_and_records_usage(
    client: TestClient, practice_question: InterviewQuestionRead
) -> None:
    url = f"{INTERVIEWS}/{practice_question.id}/practice"
    payload = {
        "answer": "当时接口超时。我负责排查。实现缓存后响应时间降低到45毫秒。",
        "follow_up_index": 10,
    }
    local = client.post(url, json=payload).json()
    assert all(local["star_coverage"].values()) and local["is_complete"]
    assert client.post(url, json={**payload, "use_llm": True}).json() == local
    (log,) = client.get(AUDIT).json()
    assert log["provider"] == "mock" and log["total_tokens"] > 0


def test_retrospective_appends_redacted_notes_and_requires_new_review(
    client: TestClient, practice_question: InterviewQuestionRead
) -> None:
    url = f"{INTERVIEWS}/{practice_question.id}"
    rule = {"pattern": "Acme", "replacement": "[ORG]"}
    assert client.post(RULES, json=rule).status_code == 201
    payload = {
        "notes": " At Acme, verify 10.2.3.4 with dev@corp.example. ",
        "captured_metrics": {
            " latency ": " 45 ms ",
            " Acme host ": " cache.internal ",
            "api_key": "shortValue",
            "  ": "drop",
            "empty": " ",
        },
    }
    response = client.post(f"{url}/retrospective", json=payload)
    assert response.status_code == 200
    result = response.json()
    card = result["created_evidence"]
    assert card["source_ref"] == f"interview:{practice_question.id}"
    assert card["source_type"] == "metric_interview" and card["privacy_status"] == "pending_review"
    assert card["sanitized_summary"] == "At [ORG], verify [REDACTED_IP] with [REDACTED_EMAIL]."
    assert card["metrics"] == {
        "latency": "45 ms",
        "[ORG] host": "[REDACTED_INTERNAL_URL]",
        "api_key": "[REDACTED_SECRET]",
    }
    assert client.get(f"{EVIDENCE}/{card['id']}").json() == card
    for secret in ("10.2.3.4", "dev@corp.example", "Acme", "cache.internal", "shortValue"):
        assert secret not in response.text
    outline = result["question"]["answer_outline"]
    assert outline.startswith(practice_question.answer_outline + "\n\nRetrospective")
    assert card["sanitized_summary"] in outline and "latency: 45 ms" in outline
    assert result["question"]["evidence_ids"] == practice_question.evidence_ids
    assert client.get(url).json() == result["question"]
    denied = client.post(f"{RESUMES}/diagnose", json={"evidence_ids": [card["id"]]})
    assert denied.status_code == 403
    second = client.post(
        f"{url}/retrospective", json={"notes": "Recheck Acme.", "save_to_evidence": False}
    ).json()
    assert second["created_evidence"] is None
    assert second["question"]["answer_outline"].startswith(outline)
    assert client.get(url).json()["answer_outline"].endswith("Recheck [ORG].")
    assert len(client.get(EVIDENCE).json()) == 2
    assert client.get(AUDIT).json() == []


def test_retrospective_does_not_overwrite_metrics_that_redact_to_the_same_label(
    client: TestClient, practice_question: InterviewQuestionRead
) -> None:
    url = f"{INTERVIEWS}/{practice_question.id}"
    body = {"notes": "Two hosts", "captured_metrics": {"a.corp": "7ms", "b.corp": "9ms"}}
    response = client.post(f"{url}/retrospective", json=body)
    assert response.status_code == 422
    assert "distinct after redaction" in response.json()["detail"]
    assert client.get(url).json()["answer_outline"] == practice_question.answer_outline
    assert len(client.get(EVIDENCE).json()) == 1


def test_practice_and_retrospective_validate_before_writes(client: TestClient) -> None:
    for action, field in (("practice", "answer"), ("retrospective", "notes")):
        url = f"{INTERVIEWS}/missing/{action}"
        for value in ("", "  ", "a" * 5001):
            assert client.post(url, json={field: value}).status_code == 422
        assert client.post(url, json={field: "a" * 5000}).status_code == 404
    for index in (-1, 11):
        body = {"answer": "Example", "follow_up_index": index}
        assert client.post(f"{INTERVIEWS}/missing/practice", json=body).status_code == 422
    assert client.get(EVIDENCE).json() == client.get(AUDIT).json() == []


def test_html_escapes_every_field_and_handles_missing_template(tmp_path: Path) -> None:
    unsafe = """<img src="bad" onerror='attack()'>& $sections"""
    payload = StructuredResumePayload(
        candidate_name=unsafe,
        contact_line=unsafe,
        target_title=unsafe,
        summary=unsafe,
        skills=[unsafe],
        sections=[
            ResumeSection(heading=unsafe, bullets=[ResumeBullet(text=unsafe, evidence_ids=["id"])])
        ],
    )
    for path in (None, tmp_path / "missing.html"):
        document = pdf_renderer.render_resume_html(payload, path)
        assert "<img" not in document and document.count(escape(unsafe)) >= 7
        assert "<!doctype html>" in document and "</html>" in document


def test_missing_browser_returns_clean_503(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(pdf_renderer, "find_browser_executable", lambda: None)
    with pytest.raises(PDFRenderError, match="CK_PDF_BROWSER_PATH"):
        pdf_renderer.render_html_to_pdf("<html></html>")
    _card(client)
    resume = client.post(f"{RESUMES}/generate", json={"name": "Draft", "use_llm": False}).json()
    result = client.get(f"{RESUMES}/{resume['id']}/export?format=pdf")
    assert result.status_code == 503 and result.json()["error_code"] == "PDF_RENDER_UNAVAILABLE"


def test_browser_override_and_failed_print(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    binary = tmp_path / "chrome with spaces.exe"
    binary.touch()
    monkeypatch.setenv("CK_PDF_BROWSER_PATH", str(binary))
    assert pdf_renderer.find_browser_executable() == binary
    outputs: list[Path] = []

    def bad_print(command: list[str], **kwargs: object) -> None:
        assert command[0] == str(binary) and command[-1].startswith("file:")
        assert kwargs["shell"] is False and kwargs["timeout"] == 30
        out = next(arg for arg in command if arg.startswith("--print-to-pdf="))
        outputs.append(Path(out.split("=", 1)[1]))
        outputs[-1].write_bytes(b"invalid")

    def timeout(command: list[str], **kwargs: object) -> None:
        raise subprocess.TimeoutExpired(command, 30)

    monkeypatch.setattr(subprocess, "run", bad_print)
    with pytest.raises(PDFRenderError):
        pdf_renderer.render_html_to_pdf("test")
    assert not outputs[0].parent.exists()
    monkeypatch.setattr(subprocess, "run", timeout)
    with pytest.raises(PDFRenderError):
        pdf_renderer.render_html_to_pdf("test")

    attempts = 0

    def timeout_then_succeed(command: list[str], **kwargs: object) -> None:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise subprocess.TimeoutExpired(command, 30)
        out = next(arg for arg in command if arg.startswith("--print-to-pdf="))
        Path(out.split("=", 1)[1]).write_bytes(b"%PDF-1.4\n")

    monkeypatch.setattr(subprocess, "run", timeout_then_succeed)
    assert pdf_renderer.render_html_to_pdf("test").startswith(b"%PDF-")
    assert attempts == 2


def test_cli_uses_isolated_local_database(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, test_settings: Settings
) -> None:
    settings = test_settings.model_copy(
        update={"database_url": f"sqlite:///{tmp_path.as_posix()}/cli.sqlite"}
    )
    manager = DatabaseManager(settings)
    monkeypatch.setattr(cli, "get_db_manager", lambda: manager)
    monkeypatch.setattr(cli, "get_settings", lambda: settings)
    Base.metadata.create_all(manager.engine)
    runner = CliRunner()
    try:
        assert runner.invoke(cli.app, ["doctor"]).exit_code == 0
        assert runner.invoke(cli.app, ["version"]).exit_code == 0
        preview = runner.invoke(cli.app, ["privacy-preview", "Contact me@company.example"])
        assert preview.exit_code == 0
        assert "[REDACTED_EMAIL]" in preview.output and "me@" not in preview.output
        repo = tmp_path / "demo"
        subprocess.run(["git", "init", "-q", str(repo)], check=True)
        (repo / "main.py").touch()
        scan = runner.invoke(cli.app, ["scan-git", str(repo), "--author", "Taylor"])
        assert scan.exit_code == 0
        card = json.loads(scan.output)
        assert card["privacy_status"] == "pending_review" and "Python" in card["tech_stack"]
        assert "raw_local_metadata" not in card and "source_ref" not in card
        assert runner.invoke(cli.app, ["tailor-resume", "--name", "Blocked"]).exit_code == 1
        approval = runner.invoke(cli.app, ["approve-evidence", card["id"]])
        assert approval.exit_code == 0 and "approved_sanitized" in approval.output
        with manager.session_factory() as session:
            jd = JobDescriptionService(session).create_jd(
                JDCreate(title="Developer", raw_content="Python services")
            )
        html = tmp_path / "resume.html"
        pdf = tmp_path / "resume.pdf"
        args = [
            "tailor-resume",
            "--name",
            "Local",
            "--jd-id",
            jd.id,
            "--no-llm",
            "--out-html",
            str(html),
        ]
        if pdf_renderer.find_browser_executable() is not None:
            args.extend(["--out-pdf", str(pdf)])
        result = runner.invoke(cli.app, args)
        assert result.exit_code == 0, result.output
        assert "Developer" in html.read_text(encoding="utf-8")
        if "--out-pdf" in args:
            assert pdf.read_bytes().startswith(b"%PDF-")
        with manager.session_factory() as session:
            versions = ResumeService(session).list_resumes()
            assert len(versions) == 1 and versions[0].match_score == 100
            assert LLMAuditRepository(session).list_recent() == []
        decision = runner.invoke(
            cli.app, ["approve-evidence", card["id"], "--status", "local_only"]
        )
        assert decision.exit_code == 0 and "local_only" in decision.output
    finally:
        manager.engine.dispose()
