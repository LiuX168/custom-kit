"""Generate and manage questions using current approvals on a saved resume."""

from sqlalchemy.orm import Session

from custom_kit.core.config import Settings
from custom_kit.core.exceptions import ResourceNotFoundError
from custom_kit.domain.interview import (
    InterviewGenerateRequest,
    InterviewQuestionRead,
    InterviewQuestionUpdate,
)
from custom_kit.domain.llm import LLMRequest, LLMResponse
from custom_kit.domain.resume import StructuredResumePayload
from custom_kit.infrastructure.db.tables import InterviewQuestionTable
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines.interview_engine import generate_interview_questions
from custom_kit.repositories.interview import InterviewQuestionRepository
from custom_kit.repositories.llm_audit import LLMAuditRepository
from custom_kit.services.resume import ResumeService


class InterviewService:
    def __init__(self, session: Session) -> None:
        self._repo = InterviewQuestionRepository(session)
        self._resumes = ResumeService(session)
        self._audit = LLMAuditRepository(session)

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
            router = HybridLLMRouter.from_settings(settings, audit_hook=self._record_audit)
        items = await generate_interview_questions(
            resume_payload=structured,
            approved_evidence=cards,
            count=payload.count,
            router=router,
            use_llm=payload.use_llm,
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
