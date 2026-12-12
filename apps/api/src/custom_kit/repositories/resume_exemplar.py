"""Local storage for custom resume writing patterns."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from custom_kit.infrastructure.db.tables import ResumeExemplarTable


class ResumeExemplarRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def list_items(
        self,
        *,
        role_category: str | None = None,
        enabled_only: bool = False,
        limit: int | None = None,
    ) -> list[ResumeExemplarTable]:
        stmt = select(ResumeExemplarTable).order_by(
            ResumeExemplarTable.updated_at.desc(), ResumeExemplarTable.id
        )
        if role_category is not None:
            stmt = stmt.where(ResumeExemplarTable.role_category == role_category)
        if enabled_only:
            stmt = stmt.where(ResumeExemplarTable.enabled.is_(True))
        return list(self._session.scalars(stmt.limit(limit)))

    def get_by_id(self, exemplar_id: str) -> ResumeExemplarTable | None:
        return self._session.get(ResumeExemplarTable, exemplar_id)

    def save(self, record: ResumeExemplarTable) -> ResumeExemplarTable:
        self._session.add(record)
        self._session.commit()
        self._session.refresh(record)
        return record

    def delete(self, record: ResumeExemplarTable) -> None:
        self._session.delete(record)
        self._session.commit()
