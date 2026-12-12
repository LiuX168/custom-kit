"""Persistence for tailored resume versions."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from custom_kit.domain.resume import CandidateProfileUpdate, StructuredResumePayload
from custom_kit.infrastructure.db.tables import CandidateProfileTable, ResumeVersionTable


class ResumeRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def get_profile(self) -> CandidateProfileTable | None:
        return self._session.get(CandidateProfileTable, "default")

    def save_profile(self, payload: CandidateProfileUpdate) -> CandidateProfileTable:
        record = self._session.merge(
            CandidateProfileTable(profile_key="default", **payload.model_dump())
        )
        self._session.commit()
        self._session.refresh(record)
        return record

    def create(
        self,
        *,
        name: str,
        target_jd_id: str | None,
        structured_payload: StructuredResumePayload,
        content_markdown: str,
        match_score: int,
    ) -> ResumeVersionTable:
        record = ResumeVersionTable(
            name=name,
            target_jd_id=target_jd_id,
            structured_payload=structured_payload.model_dump(),
            content_markdown=content_markdown,
            match_score=match_score,
        )
        self._session.add(record)
        return self.update(record)

    def get_by_id(self, resume_id: str) -> ResumeVersionTable | None:
        return self._session.get(ResumeVersionTable, resume_id)

    def list_recent(
        self, *, target_jd_id: str | None = None, limit: int = 50, offset: int = 0
    ) -> list[ResumeVersionTable]:
        stmt = select(ResumeVersionTable).order_by(
            ResumeVersionTable.created_at.desc(), ResumeVersionTable.id.desc()
        )
        if target_jd_id is not None:
            stmt = stmt.where(ResumeVersionTable.target_jd_id == target_jd_id)
        return list(self._session.scalars(stmt.limit(limit).offset(offset)).all())

    def update(self, record: ResumeVersionTable) -> ResumeVersionTable:
        self._session.commit()
        self._session.refresh(record)
        return record

    def delete(self, record: ResumeVersionTable) -> None:
        self._session.delete(record)
        self._session.commit()
