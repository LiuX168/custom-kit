"""Local privacy dictionary persistence."""

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from custom_kit.core.exceptions import ResourceConflictError
from custom_kit.domain.privacy import PrivacyRuleCreate, PrivacyRuleUpdate
from custom_kit.infrastructure.db.tables import PrivacyRuleTable


class PrivacyRuleRepository:
    """Encapsulates SQL queries for privacy rules."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def create(self, payload: PrivacyRuleCreate) -> PrivacyRuleTable:
        record = PrivacyRuleTable(**payload.model_dump())
        self._session.add(record)
        return self._save(record)

    def get_by_id(self, rule_id: str) -> PrivacyRuleTable | None:
        return self._session.get(PrivacyRuleTable, rule_id)

    def get_by_pattern(self, pattern: str) -> PrivacyRuleTable | None:
        stmt = select(PrivacyRuleTable).where(PrivacyRuleTable.pattern == pattern)
        return self._session.scalar(stmt)

    def list_rules(self, *, enabled_only: bool = False) -> list[PrivacyRuleTable]:
        stmt = select(PrivacyRuleTable).order_by(PrivacyRuleTable.created_at, PrivacyRuleTable.id)
        if enabled_only:
            stmt = stmt.where(PrivacyRuleTable.enabled.is_(True))
        return list(self._session.scalars(stmt).all())

    def update(self, record: PrivacyRuleTable, payload: PrivacyRuleUpdate) -> PrivacyRuleTable:
        for field, value in payload.model_dump(exclude_none=True).items():
            setattr(record, field, value)
        return self._save(record)

    def _save(self, record: PrivacyRuleTable) -> PrivacyRuleTable:
        pattern = record.pattern
        try:
            self._session.commit()
        except IntegrityError as exc:
            # Another request may have claimed the pattern after the service checked it.
            self._session.rollback()
            if self.get_by_pattern(pattern) is None:
                raise
            raise ResourceConflictError("A rule with this pattern already exists.") from exc
        self._session.refresh(record)
        return record

    def delete(self, record: PrivacyRuleTable) -> None:
        self._session.delete(record)
        self._session.commit()
