"""Local storage for interview practice questions."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from custom_kit.domain.interview import GeneratedInterviewItem, InterviewQuestionUpdate
from custom_kit.infrastructure.db.tables import EvidenceItemTable, InterviewQuestionTable


class InterviewQuestionRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def create_many(
        self, resume_version_id: str, items: list[GeneratedInterviewItem]
    ) -> list[InterviewQuestionTable]:
        records = [
            InterviewQuestionTable(resume_version_id=resume_version_id, **item.model_dump())
            for item in items
        ]
        self._session.add_all(records)
        self._session.commit()
        for record in records:
            self._session.refresh(record)
        return records

    def get_by_id(self, question_id: str) -> InterviewQuestionTable | None:
        return self._session.get(InterviewQuestionTable, question_id)

    def list_recent(
        self,
        *,
        resume_version_id: str | None = None,
        category: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[InterviewQuestionTable]:
        stmt = select(InterviewQuestionTable).order_by(
            InterviewQuestionTable.created_at.desc(), InterviewQuestionTable.id.desc()
        )
        if resume_version_id is not None:
            stmt = stmt.where(InterviewQuestionTable.resume_version_id == resume_version_id)
        if category is not None:
            stmt = stmt.where(InterviewQuestionTable.category == category)
        return list(self._session.scalars(stmt.limit(limit).offset(offset)).all())

    def update(
        self,
        record: InterviewQuestionTable,
        payload: InterviewQuestionUpdate,
        *,
        new_evidence: EvidenceItemTable | None = None,
    ) -> InterviewQuestionTable:
        if payload.follow_up_chain is not None:
            record.follow_up_chain = payload.follow_up_chain
        if payload.answer_outline is not None:
            record.answer_outline = payload.answer_outline
        # Save the retrospective and its optional pending card in one transaction.
        if new_evidence is not None:
            self._session.add(new_evidence)
        self._session.commit()
        self._session.refresh(record)
        return record

    def delete(self, record: InterviewQuestionTable) -> None:
        self._session.delete(record)
        self._session.commit()
