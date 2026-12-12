"""Local persistence for LLM call metadata."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from custom_kit.domain.llm import LLMRequest, LLMResponse
from custom_kit.infrastructure.db.tables import LLMAuditLogTable


class LLMAuditRepository:
    """Record provider usage without storing messages or generated text."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def record(self, request: LLMRequest, response: LLMResponse) -> LLMAuditLogTable:
        record = LLMAuditLogTable(
            task_name=request.task_name,
            tier=request.tier.value,
            provider=response.provider,
            model=response.model,
            sanitized_approved=request.sanitized_approved,
            prompt_tokens=response.usage.prompt_tokens,
            completion_tokens=response.usage.completion_tokens,
            total_tokens=response.usage.total_tokens,
        )
        self._session.add(record)
        self._session.commit()
        self._session.refresh(record)
        return record

    def list_recent(
        self,
        *,
        task_name: str | None = None,
        tier: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[LLMAuditLogTable]:
        stmt = select(LLMAuditLogTable).order_by(
            LLMAuditLogTable.created_at.desc(), LLMAuditLogTable.id.desc()
        )
        if task_name is not None:
            stmt = stmt.where(LLMAuditLogTable.task_name == task_name)
        if tier is not None:
            stmt = stmt.where(LLMAuditLogTable.tier == tier)
        return list(self._session.scalars(stmt.limit(limit).offset(offset)).all())
