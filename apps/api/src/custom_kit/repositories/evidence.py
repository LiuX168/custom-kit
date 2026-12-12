"""Persistence for the local evidence repository."""

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from custom_kit.domain.models import EvidenceSourceType, PrivacyApprovalStatus
from custom_kit.infrastructure.db.tables import EvidenceItemTable


class EvidenceRepository:
    """Encapsulates SQL queries for evidence cards."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def create(
        self,
        *,
        title: str,
        source_type: EvidenceSourceType,
        source_ref: str,
        raw_local_metadata: dict[str, Any],
        sanitized_summary: str,
        tech_stack: list[str],
        metrics: dict[str, str],
    ) -> EvidenceItemTable:
        record = EvidenceItemTable(
            title=title,
            source_type=source_type.value,
            source_ref=source_ref,
            raw_local_metadata=raw_local_metadata,
            sanitized_summary=sanitized_summary,
            tech_stack=tech_stack,
            metrics=metrics,
            privacy_status=PrivacyApprovalStatus.PENDING_REVIEW.value,
        )
        self._session.add(record)
        return self.update(record)

    def get_by_id(self, evidence_id: str) -> EvidenceItemTable | None:
        return self._session.get(EvidenceItemTable, evidence_id)

    def list_items(
        self,
        *,
        source_type: str | None = None,
        privacy_status: str | None = None,
        evidence_ids: list[str] | None = None,
        limit: int | None = 50,
        offset: int = 0,
    ) -> list[EvidenceItemTable]:
        stmt = select(EvidenceItemTable).order_by(
            EvidenceItemTable.created_at.desc(), EvidenceItemTable.id.desc()
        )
        if source_type is not None:
            stmt = stmt.where(EvidenceItemTable.source_type == source_type)
        if privacy_status is not None:
            stmt = stmt.where(EvidenceItemTable.privacy_status == privacy_status)
        if evidence_ids is not None:
            stmt = stmt.where(EvidenceItemTable.id.in_(evidence_ids))
        return list(self._session.scalars(stmt.limit(limit).offset(offset)).all())

    def count_unapproved(self) -> int:
        stmt = (
            select(func.count())
            .select_from(EvidenceItemTable)
            .where(EvidenceItemTable.privacy_status != PrivacyApprovalStatus.APPROVED_SANITIZED)
        )
        return self._session.scalar(stmt) or 0

    def update(self, record: EvidenceItemTable) -> EvidenceItemTable:
        self._session.commit()
        self._session.refresh(record)
        return record

    def delete(self, record: EvidenceItemTable) -> None:
        self._session.delete(record)
        self._session.commit()
