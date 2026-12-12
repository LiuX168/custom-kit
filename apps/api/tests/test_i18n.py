"""Language selection across evidence review, saved resumes and interview practice."""

import json
import re
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from custom_kit.domain.evidence import EvidenceRead
from custom_kit.domain.llm import LLMRequest, LLMResponse
from custom_kit.domain.resume import StructuredResumePayload
from custom_kit.infrastructure.llm.mock import MockLLMProvider
from custom_kit.pipelines import pdf_renderer
from custom_kit.pipelines.resume_engine import (
    generate_tailored_resume,
    render_resume_markdown,
    validate_resume_traceability,
)

EVIDENCE = "/api/v1/evidence"
RESUMES = "/api/v1/resumes"
INTERVIEWS = "/api/v1/interviews"
DOCUMENT = {
    "lang": "zh",
    "title": "订单查询",
    "raw_content": "为查询接口实现缓存，并在持续集成流水线中补充自动化测试。",
    "source_ref": "本地/项目笔记.md",
    "tech_stack": ["FastAPI", "Redis"],
}
HAN = re.compile(r"[\u4e00-\u9fff]")


@pytest.fixture()
def approved(client: TestClient) -> EvidenceRead:
    scan = client.post(EVIDENCE, json={**DOCUMENT, "metrics": {"latency": "45 ms"}})
    assert scan.status_code == 201
    url = f"{EVIDENCE}/{scan.json()['evidence']['id']}/approval"
    response = client.patch(url, json={"privacy_status": "approved_sanitized"})
    assert response.status_code == 200
    return EvidenceRead.model_validate(response.json())


def test_chinese_metric_questions_and_language_switch(client: TestClient) -> None:
    response = client.post(EVIDENCE, json=DOCUMENT)
    assert response.status_code == 201
    scan = response.json()
    url = f"{EVIDENCE}/{scan['evidence']['id']}"
    assert scan["evidence"]["privacy_status"] == "pending_review"
    initial = scan["metric_prompts"]
    assert [p["metric_key"] for p in initial] == [
        "latency",
        "ci_duration",
        "test_coverage",
        "scale",
        "efficiency",
    ]
    assert client.get(f"{url}/metric-prompts?lang=zh").json() == initial
    english = client.get(f"{url}/metric-prompts").json()
    assert english == client.get(f"{url}/metric-prompts?lang=en").json()
    assert english[0]["question"].startswith("How did p95")
    assert client.patch(url, json={"metrics": {"latency": "45 ms"}}).status_code == 200
    updated = client.get(f"{url}/metric-prompts?lang=zh").json()
    assert updated[-1]["metric_key"] == "defect_escape_rate"
    assert all(p["metric_key"] != "latency" for p in updated)
    for prompt in [*initial, *updated]:
        assert prompt["question"].endswith("？") and HAN.search(prompt["question"])
        assert HAN.search(prompt["rationale"])
    assert client.get(f"{url}/metric-prompts?lang=fr").status_code == 422


def test_chinese_git_scan(client: TestClient, tmp_path: Path) -> None:
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    (tmp_path / "requirements.txt").write_text("fastapi\n", encoding="utf-8")
    response = client.post(f"{EVIDENCE}/scan/git", json={"repo_path": str(tmp_path), "lang": "zh"})
    assert response.status_code == 201
    data = response.json()
    assert "技术栈：" in data["evidence"]["sanitized_summary"]
    assert data["evidence"]["privacy_status"] == "pending_review"
    assert "延迟" in data["metric_prompts"][0]["question"]


def test_english_defaults_and_legacy_payloads(client: TestClient, approved: EvidenceRead) -> None:
    assert client.post(f"{RESUMES}/diagnose", json={}).json()["target_label"] == "Software Engineer"
    response = client.post(f"{RESUMES}/generate", json={"name": "Legacy", "use_llm": False})
    saved = response.json()
    payload = saved["structured_payload"]
    assert payload.pop("lang") == "en"
    assert payload["used_evidence_ids"] == [approved.id]
    legacy = StructuredResumePayload.model_validate(payload)
    assert legacy.lang == "en" and "## Skills" in render_resume_markdown(legacy)
    assert '<html lang="en">' in pdf_renderer.render_resume_html(legacy)
    assert "<h2>Skills</h2>" in client.get(f"{RESUMES}/{saved['id']}/export").text


def test_chinese_diagnosis_without_target(client: TestClient, approved: EvidenceRead) -> None:
    response = client.post(f"{RESUMES}/diagnose", json={"lang": "zh"})
    assert response.status_code == 200
    assert response.json()["target_label"] == "软件工程师"
    assert "职位描述" in response.json()["recommendations"][0]
    assert response.json()["used_evidence_ids"] == [approved.id]
    draft = client.post(f"{RESUMES}/generate", json={"name": "通用", "lang": "zh"}).json()
    assert draft["structured_payload"]["target_title"] == "软件工程师"
    assert draft["structured_payload"]["candidate_name"] == "候选人"


@pytest.mark.parametrize("use_llm", [False, True])
def test_chinese_resume_interview_and_practice(
    client: TestClient, approved: EvidenceRead, tmp_path: Path, use_llm: bool
) -> None:
    jd = client.post(
        "/api/v1/jds",
        json={"title": "后端工程师", "raw_content": "要求熟悉FastAPI、Redis和Kubernetes。"},
    ).json()
    client.post(EVIDENCE, json=DOCUMENT)
    fit = client.post(f"{RESUMES}/diagnose", json={"jd_id": jd["id"], "lang": "zh"}).json()
    assert fit["target_label"] == "后端工程师"
    assert fit["skipped_unapproved_count"] == 1 and fit["missing_skills"] == ["Kubernetes"]
    assert "项目" in fit["recommendations"][0] and "Kubernetes" in fit["recommendations"][0]
    options = {"lang": "zh", "use_llm": use_llm}
    response = client.post(
        f"{RESUMES}/generate",
        json={**options, "name": "后端版", "target_jd_id": jd["id"], "candidate_name": "李明"},
    )
    assert response.status_code == 201
    saved = response.json()
    url = f"{RESUMES}/{saved['id']}"
    payload = StructuredResumePayload.model_validate(saved["structured_payload"])
    assert saved["match_score"] == fit["match_score"] == 67
    assert payload.lang == "zh" and payload.summary == "具备 FastAPI、Redis 等项目实践经验。"
    assert payload.sections[0].heading == "项目经历"
    assert payload.linked_evidence_ids() == [approved.id]
    assert validate_resume_traceability(payload, [approved]) == []
    assert "请求延迟 45 ms" in saved["content_markdown"]
    assert "Kubernetes" not in saved["content_markdown"]
    payload.candidate_name = "李明 <script>$skills</script>"
    edited = client.patch(url, json={"structured_payload": payload.model_dump()})
    assert edited.status_code == 200
    markdown = client.get(f"{url}/export?format=markdown").text
    assert "## 核心技能" in markdown and "## 项目经历" in markdown
    for html in (
        client.get(f"{url}/export?format=html").text,
        pdf_renderer.render_resume_html(payload, tmp_path / "absent.html", lang="zh"),
    ):
        assert '<html lang="zh-CN">' in html and "<h2>项目经历</h2>" in html
        assert html.count("<h2>核心技能</h2>") == 1
        assert "&lt;script&gt;$skills&lt;/script&gt;" in html
        assert approved.id not in html and approved.source_ref not in html
    if not use_llm and pdf_renderer.find_browser_executable() is not None:
        pdf = client.get(f"{url}/export?format=pdf")
        assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF-")
        assert pdf.headers["content-type"] == "application/pdf"

    batch = client.post(
        f"{INTERVIEWS}/generate", json={**options, "resume_version_id": saved["id"], "count": 15}
    )
    assert batch.status_code == 201
    questions = batch.json()
    assert len({item["question"] for item in questions}) == 15
    assert {item["category"] for item in questions} == {
        "project_deep_dive",
        "architecture_tradeoff",
        "jd_gap",
        "reliability_testing",
    }
    for item in questions:
        assert approved.title in item["question"] and item["question"].endswith("？")
        assert len(item["follow_up_chain"]) == 3
        assert all(HAN.search(q) and q.endswith("？") for q in item["follow_up_chain"])
        assert item["evidence_ids"] == [approved.id]
        for fact in ["FastAPI", "Redis", "45 ms", approved.title, "项目"]:
            assert fact in item["answer_outline"]
    question = questions[0]
    question_url = f"{INTERVIEWS}/{question['id']}"
    answer = "当时订单接口很慢，我负责降低延迟。用 Redis 实现缓存后，响应时间降低到 45 毫秒。"
    for index, next_prompt in enumerate([*question["follow_up_chain"], None]):
        feedback = client.post(
            f"{question_url}/practice",
            json={**options, "answer": answer, "follow_up_index": index},
        ).json()
        assert feedback["score"] == 100 and all(feedback["star_coverage"].values())
        assert feedback["strengths"] and all(HAN.search(tip) for tip in feedback["strengths"])
        assert feedback["gaps"] == [] and feedback["next_follow_up"] == next_prompt
        assert feedback["is_complete"] is (next_prompt is None)
    weak = client.post(f"{question_url}/practice", json={**options, "answer": "还行"}).json()
    assert weak["score"] == 0 and all(HAN.search(tip) for tip in weak["gaps"])
    assert "情境、任务、行动、结果" in weak["gaps"][0]
    review = client.post(
        f"{question_url}/retrospective", json={"lang": "zh", "notes": "复查 dev@corp.example"}
    ).json()
    assert "面试复盘" in review["question"]["answer_outline"]
    assert review["created_evidence"]["title"].startswith("面试复盘")
    assert review["created_evidence"]["privacy_status"] == "pending_review"
    assert review["created_evidence"]["sanitized_summary"] == "复查 [REDACTED_EMAIL]"


@pytest.mark.parametrize("status", ["pending_review", "local_only"])
def test_chinese_privacy_and_numeric_grounding(
    client: TestClient, approved: EvidenceRead, status: str
) -> None:
    saved = client.post(
        f"{RESUMES}/generate", json={"lang": "zh", "name": "测试", "use_llm": False}
    ).json()
    payload = StructuredResumePayload.model_validate(saved["structured_payload"])
    payload.sections[0].bullets[0].text = "查询延迟为 45 毫秒。"
    assert validate_resume_traceability(payload, [approved]) == []
    payload.sections[0].bullets[0].text = "查询延迟为 45 秒。"
    assert validate_resume_traceability(payload, [approved])
    payload.sections[0].bullets[0].text = "查询延迟下降了 91%。"
    assert any("91%" in err for err in validate_resume_traceability(payload, [approved]))
    url = f"{RESUMES}/{saved['id']}"
    assert client.patch(url, json={"structured_payload": payload.model_dump()}).status_code == 422
    assert client.get(url).json() == saved
    client.patch(f"{EVIDENCE}/{approved.id}/approval", json={"privacy_status": status})
    selection = {"lang": "zh", "evidence_ids": [approved.id]}
    assert client.post(f"{RESUMES}/diagnose", json=selection).status_code == 403
    denied = client.post(f"{RESUMES}/generate", json={**selection, "name": "拒绝"})
    assert denied.status_code == 403
    batch = client.post(
        f"{INTERVIEWS}/generate", json={"lang": "zh", "resume_version_id": saved["id"]}
    )
    assert batch.status_code == 403 and client.get(INTERVIEWS).json() == []
    assert client.get("/api/v1/system/audit-logs").json() == []


async def test_long_chinese_excerpt_stays_traceable(approved: EvidenceRead) -> None:
    approved.sanitized_summary = "查询优化" * 59 + "12345 ms 的实测值"
    payload, markdown, _ = await generate_tailored_resume(
        lang="zh", target_title="", target_skills=[], approved_evidence=[approved], use_llm=False
    )
    assert "查询优化" in markdown and "123" not in markdown
    assert validate_resume_traceability(payload, [approved]) == []


def test_chinese_model_instructions_and_redacted_inputs(
    client: TestClient, approved: EvidenceRead, monkeypatch: pytest.MonkeyPatch
) -> None:
    requests: list[LLMRequest] = []
    generate = MockLLMProvider.generate
    question_item = {
        "category": "project_deep_dive",
        "question": "Redis 缓存如何更新？",
        "follow_up_chain": ["什么触发更新？", "并发时如何处理？", "怎样验证一致性？"],
        "answer_outline": "说明缓存失效策略。",
        "evidence_ids": [approved.id],
    }
    proposals = {
        "resume_tailor": {
            "target_title": "",
            "summary": "",
            "sections": [
                {
                    "heading": "Projects",
                    "bullets": [{"text": "为查询接口实现缓存。", "evidence_ids": [approved.id]}],
                }
            ],
        },
        "interview_generate": {
            "items": [
                {**question_item, "question": "How did you use Redis?"},
                {**question_item, "question": "Redis 怎么让延迟降低了 91%？"},
                question_item,
            ]
        },
        "interview_practice": {"strengths": ["Clear ownership."], "gaps": ["请说明技术取舍。"]},
    }

    async def record(self: MockLLMProvider, request: LLMRequest) -> LLMResponse:
        requests.append(request)
        response = await generate(self, request)
        response.content = json.dumps(proposals[request.task_name], ensure_ascii=False)
        return response

    monkeypatch.setattr(MockLLMProvider, "generate", record)
    saved = client.post(
        f"{RESUMES}/generate",
        json={"lang": "zh", "name": "本地版本", "contact_line": "private@example.com"},
    ).json()
    assert "## 项目经历" in saved["content_markdown"]
    assert "- 为查询接口实现缓存。" in saved["content_markdown"]
    batch = client.post(
        f"{INTERVIEWS}/generate", json={"lang": "zh", "resume_version_id": saved["id"]}
    ).json()
    assert len(batch) == 5 and batch[0]["question"] == question_item["question"]
    assert "91%" not in str(batch) and "How did you" not in str(batch)
    feedback = client.post(
        f"{INTERVIEWS}/{batch[0]['id']}/practice",
        json={"lang": "zh", "use_llm": True, "answer": "联系 dev@corp.example"},
    ).json()
    assert feedback["used_llm"] and "请说明技术取舍。" in feedback["gaps"]
    assert "Clear ownership." not in feedback["strengths"]
    assert [r.task_name for r in requests] == [
        "resume_tailor",
        "interview_generate",
        "interview_practice",
    ]
    for request in requests:
        assert request.sanitized_approved and "中文" in request.messages[-2].content
        data = request.messages[-1].content
        for secret in (approved.source_ref, "private@example.com", "dev@corp.example"):
            assert secret not in data
        if request.task_name == "interview_practice":
            assert json.loads(data)["answer"] == "联系 [REDACTED_EMAIL]"
            assert approved.title not in data
        else:
            assert json.loads(data)["evidence"] == [approved.approved_facts()]


@pytest.mark.parametrize(
    ("route", "body"),
    [
        (EVIDENCE, DOCUMENT),
        (f"{EVIDENCE}/scan/git", {"repo_path": "."}),
        (f"{RESUMES}/diagnose", {}),
        (f"{RESUMES}/generate", {"name": "测试"}),
        (f"{INTERVIEWS}/generate", {"resume_version_id": "unknown"}),
        (f"{INTERVIEWS}/unknown/practice", {"answer": "回答"}),
    ],
)
def test_invalid_language_rejected(client: TestClient, route: str, body: dict[str, object]) -> None:
    response = client.post(route, json={**body, "lang": "fr"})
    assert response.status_code == 422 and response.json()["detail"][0]["loc"][-1] == "lang"
