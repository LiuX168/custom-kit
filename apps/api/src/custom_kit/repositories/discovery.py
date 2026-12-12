"""Persistence repository for codebase discovery agent sessions."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from custom_kit.infrastructure.db.tables import DiscoverySessionTable


class DiscoveryRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def create(self, record: DiscoverySessionTable) -> DiscoverySessionTable:
        self._session.add(record)
        self._session.commit()
        self._session.refresh(record)
        return record

    def get_by_id(self, session_id: str) -> DiscoverySessionTable | None:
        return self._session.get(DiscoverySessionTable, session_id)

    def list_recent(self, *, limit: int = 50, offset: int = 0) -> list[DiscoverySessionTable]:
        stmt = (
            select(DiscoverySessionTable)
            .order_by(DiscoverySessionTable.updated_at.desc())
            .offset(offset)
            .limit(limit)
        )
        return list(self._session.scalars(stmt))

    def save(self, record: DiscoverySessionTable) -> DiscoverySessionTable:
        self._session.add(record)
        self._session.commit()
        self._session.refresh(record)
        return record

    def delete(self, record: DiscoverySessionTable) -> None:
        self._session.delete(record)
        self._session.commit()
