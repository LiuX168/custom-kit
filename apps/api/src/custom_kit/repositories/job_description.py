"""Job description persistence repository."""

from sqlalchemy import or_, select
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
            location=payload.location,
            salary_range=payload.salary_range,
            source_type=payload.source_type.value,
            source_url=payload.source_url,
            raw_content=payload.raw_content,
            parsed_skills=[],
            tags=payload.tags,
        )
        self._session.add(record)
        self._session.commit()
        self._session.refresh(record)
        return record

    def save_analysis(self) -> None:
        self._session.commit()

    def get_by_id(self, jd_id: str) -> JobDescriptionTable | None:
        return self._session.get(JobDescriptionTable, jd_id)

    def list_recent(
        self,
        *,
        role_category: str | None = None,
        location_or_unset: str | None = None,
        jd_ids: list[str] | None = None,
        limit: int | None = 50,
        offset: int = 0,
    ) -> list[JobDescriptionTable]:
        stmt = select(JobDescriptionTable).order_by(
            JobDescriptionTable.created_at.desc(), JobDescriptionTable.id.desc()
        )
        if role_category is not None:
            stmt = stmt.where(JobDescriptionTable.role_category == role_category)
        if location_or_unset is not None:
            stmt = stmt.where(
                or_(
                    JobDescriptionTable.location == location_or_unset,
                    JobDescriptionTable.location.is_(None),
                )
            )
        if jd_ids is not None:
            stmt = stmt.where(JobDescriptionTable.id.in_(jd_ids))
        stmt = stmt.limit(limit).offset(offset)
        return list(self._session.scalars(stmt).all())

    def delete(self, record: JobDescriptionTable) -> None:
        self._session.delete(record)
        self._session.commit()
