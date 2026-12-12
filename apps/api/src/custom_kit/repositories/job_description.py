"""Job description persistence repository."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from custom_kit.domain.models import JDCreate
from custom_kit.infrastructure.db.tables import JobDescriptionTable


class JobDescriptionRepository:
    """Encapsulates SQL queries for JobDescription records."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def create(self, payload: JDCreate) -> JobDescriptionTable:
        record = JobDescriptionTable(
            title=payload.title,
            company=payload.company,
            role_category=payload.role_category,
            source_type=payload.source_type.value,
            source_url=payload.source_url,
            raw_content=payload.raw_content,
            parsed_skills=[],
            tags=payload.tags,
        )
        self._session.add(record)
        return self._save(record)

    def update_parsed_skills(
        self, record: JobDescriptionTable, skills: list[str]
    ) -> JobDescriptionTable:
        record.parsed_skills = skills
        return self._save(record)

    def _save(self, record: JobDescriptionTable) -> JobDescriptionTable:
        self._session.commit()
        self._session.refresh(record)
        return record

    def get_by_id(self, jd_id: str) -> JobDescriptionTable | None:
        return self._session.get(JobDescriptionTable, jd_id)

    def list_recent(
        self,
        *,
        role_category: str | None = None,
        limit: int | None = 50,
        offset: int = 0,
    ) -> list[JobDescriptionTable]:
        stmt = select(JobDescriptionTable).order_by(JobDescriptionTable.created_at.desc())
        if role_category is not None:
            stmt = stmt.where(JobDescriptionTable.role_category == role_category)
        stmt = stmt.limit(limit).offset(offset)
        return list(self._session.scalars(stmt).all())

    def list_all(self, *, role_category: str | None = None) -> list[JobDescriptionTable]:
        return self.list_recent(role_category=role_category, limit=None)

    def delete(self, record: JobDescriptionTable) -> None:
        self._session.delete(record)
        self._session.commit()
