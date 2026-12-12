"""Generate and manage questions using current approvals on a saved resume."""

from sqlalchemy.orm import Session

from custom_kit.core.config import Settings
from custom_kit.core.exceptions import ResourceNotFoundError, ValidationFailedError
from custom_kit.domain.evidence import EvidenceRead
from custom_kit.domain.interview import (
    InterviewGenerateRequest,
    InterviewPracticeFeedback,
    InterviewPracticeRequest,
    InterviewQuestionRead,
    InterviewQuestionUpdate,
    InterviewRetrospectiveRequest,
    InterviewRetrospectiveResult,
)
from custom_kit.domain.llm import LLMRequest, LLMResponse
from custom_kit.domain.models import EvidenceSourceType, PrivacyApprovalStatus
from custom_kit.domain.privacy import RedactionRuleInput
from custom_kit.domain.resume import StructuredResumePayload
from custom_kit.infrastructure.db.tables import EvidenceItemTable, InterviewQuestionTable
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines.interview_engine import (
    evaluate_interview_answer,
    generate_interview_questions,
)
from custom_kit.pipelines.privacy import redact_text
from custom_kit.repositories.evidence import EvidenceRepository
from custom_kit.repositories.interview import InterviewQuestionRepository
from custom_kit.repositories.llm_audit import LLMAuditRepository
from custom_kit.repositories.privacy_rule import PrivacyRuleRepository
from custom_kit.services.resume import ResumeService


class InterviewService:
    def __init__(self, session: Session) -> None:
        self._repo = InterviewQuestionRepository(session)
        self._resumes = ResumeService(session)
        self._audit = LLMAuditRepository(session)
        self._evidence = EvidenceRepository(session)
        self._privacy = PrivacyRuleRepository(session)

    def _rules(self) -> list[RedactionRuleInput]:
        return [
            RedactionRuleInput.model_validate(row, from_attributes=True)
            for row in self._privacy.list_rules(enabled_only=True)
        ]

    def _record_audit(self, request: LLMRequest, response: LLMResponse) -> None:
        self._audit.record(request, response)

    async def generate_questions(
        self,
        payload: InterviewGenerateRequest,
        *,
        settings: Settings,
        router: HybridLLMRouter | None = None,
    ) -> list[InterviewQuestionRead]:
        resume = self._resumes.get_resume(payload.resume_version_id)
        structured = StructuredResumePayload.model_validate(resume.structured_payload)
        cards = self._resumes.get_linked_evidence(structured)
        if payload.use_llm and router is None:
            router = HybridLLMRouter.from_settings(
                settings,
                audit_hook=self._record_audit,
                cloud_provider=payload.llm_provider,
                cloud_model=payload.llm_model,
                reasoning_effort=payload.reasoning_effort,
            )
        items = await generate_interview_questions(
            resume_payload=structured,
            approved_evidence=cards,
            count=payload.count,
            router=router,
            use_llm=payload.use_llm,
            lang=payload.lang,
        )
        rows = self._repo.create_many(resume.id, items)
        return [InterviewQuestionRead.model_validate(row) for row in rows]

    def _get_record(self, question_id: str) -> InterviewQuestionTable:
        record = self._repo.get_by_id(question_id)
        if record is None:
            raise ResourceNotFoundError(f"Interview question '{question_id}' not found.")
        return record

    def get_question(self, question_id: str) -> InterviewQuestionRead:
        return InterviewQuestionRead.model_validate(self._get_record(question_id))

    async def practice_question(
        self,
        question_id: str,
        payload: InterviewPracticeRequest,
        *,
        settings: Settings,
        router: HybridLLMRouter | None = None,
    ) -> InterviewPracticeFeedback:
        question = self.get_question(question_id)
        cards = self._evidence.list_items(
            evidence_ids=question.evidence_ids,
            privacy_status=PrivacyApprovalStatus.APPROVED_SANITIZED,
            limit=None,
        )
        if payload.use_llm and router is None:
            router = HybridLLMRouter.from_settings(
                settings,
                audit_hook=self._record_audit,
                cloud_provider=payload.llm_provider,
                cloud_model=payload.llm_model,
                reasoning_effort=payload.reasoning_effort,
            )
        return await evaluate_interview_answer(
            question=question,
            answer=payload.answer,
            follow_up_index=payload.follow_up_index,
            linked_evidence=[EvidenceRead.model_validate(row) for row in cards],
            privacy_rules=self._rules(),
            router=router if payload.use_llm else None,
            lang=payload.lang,
        )

    def save_retrospective(
        self, question_id: str, payload: InterviewRetrospectiveRequest
    ) -> InterviewRetrospectiveResult:
        record = self._get_record(question_id)
        rules = self._rules()
        notes = redact_text(payload.notes, rules).redacted_text
        metrics: dict[str, str] = {}
        for key, value in payload.captured_metrics.items():
            if not key or not value:
                continue
            label = redact_text(key, rules).redacted_text
            if label in metrics:
                raise ValidationFailedError("Metric names must be distinct after redaction.")
            # A short credential may only be recognizable together with its label.
            pair = redact_text(f"{key}: {value}", rules)
            if any(finding.category == "secret" for finding in pair.findings):
                metrics[label] = "[REDACTED_SECRET]"
            else:
                metrics[label] = redact_text(value, rules).redacted_text
        heading = "面试复盘" if payload.lang == "zh" else "Retrospective"
        block = "\n".join([heading, notes, *(f"{k}: {v}" for k, v in metrics.items())])
        outline = f"{record.answer_outline}\n\n{block}" if record.answer_outline else block
        card = None
        if payload.save_to_evidence:
            question = redact_text(record.question, rules).redacted_text
            prefix = "面试复盘 · " if payload.lang == "zh" else "Interview retrospective - "
            card = EvidenceItemTable(
                title=(prefix + question)[:200],
                source_type=EvidenceSourceType.METRIC_INTERVIEW.value,
                source_ref=f"interview:{record.id}",
                sanitized_summary=notes,
                metrics=metrics,
                privacy_status=PrivacyApprovalStatus.PENDING_REVIEW.value,
            )
        updated = self._repo.update(
            record, InterviewQuestionUpdate(answer_outline=outline), new_evidence=card
        )
        return InterviewRetrospectiveResult(
            question=InterviewQuestionRead.model_validate(updated),
            created_evidence=EvidenceRead.model_validate(card) if card is not None else None,
        )

    def list_questions(
        self,
        *,
        resume_version_id: str | None = None,
        category: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[InterviewQuestionRead]:
        rows = self._repo.list_recent(
            resume_version_id=resume_version_id, category=category, limit=limit, offset=offset
        )
        return [InterviewQuestionRead.model_validate(row) for row in rows]

    def update_question(
        self, question_id: str, payload: InterviewQuestionUpdate
    ) -> InterviewQuestionRead:
        record = self._repo.update(self._get_record(question_id), payload)
        return InterviewQuestionRead.model_validate(record)

    def delete_question(self, question_id: str) -> None:
        self._repo.delete(self._get_record(question_id))
