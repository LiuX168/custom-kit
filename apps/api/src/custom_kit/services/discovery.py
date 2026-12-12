"""Business service orchestrating multi-repo discovery sessions, SSE turns, and Evidence export."""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from sqlalchemy.orm import Session

from custom_kit.core.config import Settings
from custom_kit.core.exceptions import ResourceNotFoundError, ValidationFailedError
from custom_kit.domain.discovery import (
    CommandApprovalRequest,
    DiscoveryMessage,
    DiscoveryMessageRequest,
    DiscoveryPrivacyMode,
    DiscoverySessionCreate,
    DiscoverySessionRead,
    DiscoverySessionUpdate,
    DraftEvidenceCard,
    DraftSaveRequest,
    PendingCommandApproval,
)
from custom_kit.domain.evidence import EvidenceCreate, EvidenceScanResult
from custom_kit.domain.llm import CloudLLMOptions, LLMRequest, LLMResponse
from custom_kit.domain.models import EvidenceSourceType, JDRead
from custom_kit.domain.privacy import RedactionRuleInput
from custom_kit.infrastructure.db.tables import DiscoverySessionTable
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines.privacy import redact_text
from custom_kit.pipelines.repo_agent import AgentTurnState, stream_agent_loop
from custom_kit.pipelines.repo_tools import RepoSandbox, build_repo_aliases
from custom_kit.repositories.discovery import DiscoveryRepository
from custom_kit.repositories.llm_audit import LLMAuditRepository
from custom_kit.repositories.privacy_rule import PrivacyRuleRepository
from custom_kit.services.evidence import EvidenceService
from custom_kit.services.job_description import JobDescriptionService


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _safe_aliases(repo_paths: list[str]) -> dict[str, str]:
    try:
        return {alias: str(path) for alias, path in build_repo_aliases(repo_paths).items()}
    except ValidationFailedError:
        return {f"repo-{idx + 1}": path for idx, path in enumerate(repo_paths)}


def _to_read(record: DiscoverySessionTable) -> DiscoverySessionRead:
    return DiscoverySessionRead(
        id=record.id,
        title=record.title,
        repo_paths=list(record.repo_paths),
        repo_aliases=_safe_aliases(list(record.repo_paths)),
        author_filter=record.author_filter,
        target_jd_id=record.target_jd_id,
        privacy_mode=record.privacy_mode,
        llm_provider=record.llm_provider,
        llm_model=record.llm_model,
        reasoning_effort=record.reasoning_effort,
        auto_approve_commands=record.auto_approve_commands,
        status=record.status,
        messages=[DiscoveryMessage.model_validate(item) for item in record.messages],
        draft_cards=[DraftEvidenceCard.model_validate(item) for item in record.draft_cards],
        pending_approval=(
            PendingCommandApproval.model_validate(record.pending_approval)
            if record.pending_approval
            else None
        ),
        created_at=record.created_at,
        updated_at=record.updated_at,
    )


class DiscoveryService:
    """Coordinates sandboxed multi-repo discovery sessions and Evidence Vault promotion."""

    def __init__(self, session: Session) -> None:
        self._session = session
        self._repo = DiscoveryRepository(session)
        self._privacy = PrivacyRuleRepository(session)
        self._audit = LLMAuditRepository(session)
        self._jobs = JobDescriptionService(session)
        self._evidence = EvidenceService(session)

    def _rules(self) -> list[RedactionRuleInput]:
        return [
            RedactionRuleInput.model_validate(row, from_attributes=True)
            for row in self._privacy.list_rules(enabled_only=True)
        ]

    def _record_audit(self, request: LLMRequest, response: LLMResponse) -> None:
        self._audit.record(request, response)

    def _get_record(self, session_id: str) -> DiscoverySessionTable:
        record = self._repo.get_by_id(session_id)
        if record is None:
            raise ResourceNotFoundError(f"Discovery session '{session_id}' not found.")
        return record

    def _resolve_target_jd(self, jd_id: str | None) -> JDRead | None:
        if not jd_id:
            return None
        try:
            return self._jobs.get_jd(jd_id)
        except ResourceNotFoundError:
            return None

    def create_session(self, payload: DiscoverySessionCreate) -> DiscoverySessionRead:
        aliases = build_repo_aliases(payload.repo_paths)
        if payload.target_jd_id:
            self._jobs.get_jd(payload.target_jd_id)
        default_title = " + ".join(list(aliases.keys())[:3])
        if len(aliases) > 3:
            default_title += f" (+{len(aliases) - 3})"
        record = DiscoverySessionTable(
            title=(payload.title or default_title)[:200],
            repo_paths=[str(path) for path in aliases.values()],
            author_filter=payload.author_filter or None,
            target_jd_id=payload.target_jd_id,
            privacy_mode=payload.privacy_mode,
            llm_provider=payload.llm_provider,
            llm_model=payload.llm_model,
            reasoning_effort=payload.reasoning_effort,
            auto_approve_commands=payload.auto_approve_commands,
            status="idle",
            messages=[],
            draft_cards=[],
            pending_approval=None,
        )
        return _to_read(self._repo.create(record))

    def list_sessions(self, *, limit: int = 50, offset: int = 0) -> list[DiscoverySessionRead]:
        return [_to_read(row) for row in self._repo.list_recent(limit=limit, offset=offset)]

    def get_session(self, session_id: str) -> DiscoverySessionRead:
        return _to_read(self._get_record(session_id))

    def update_session(
        self, session_id: str, payload: DiscoverySessionUpdate
    ) -> DiscoverySessionRead:
        record = self._get_record(session_id)
        fields = payload.model_fields_set
        if "title" in fields and payload.title:
            record.title = payload.title
        if "author_filter" in fields:
            record.author_filter = payload.author_filter or None
        if "target_jd_id" in fields:
            if payload.target_jd_id:
                self._jobs.get_jd(payload.target_jd_id)
            record.target_jd_id = payload.target_jd_id
        if "privacy_mode" in fields and payload.privacy_mode is not None:
            record.privacy_mode = payload.privacy_mode
        changed_provider = "llm_provider" in fields and payload.llm_provider != record.llm_provider
        if changed_provider:
            record.llm_provider = payload.llm_provider
        if changed_provider or "llm_model" in fields:
            record.llm_model = payload.llm_model
        if changed_provider or "reasoning_effort" in fields:
            record.reasoning_effort = payload.reasoning_effort
        if "auto_approve_commands" in fields and payload.auto_approve_commands is not None:
            record.auto_approve_commands = payload.auto_approve_commands
        return _to_read(self._repo.save(record))

    def delete_session(self, session_id: str) -> None:
        self._repo.delete(self._get_record(session_id))

    def _build_router(
        self,
        settings: Settings,
        *,
        record: DiscoverySessionTable,
        payload: CloudLLMOptions,
        router: HybridLLMRouter | None,
    ) -> HybridLLMRouter:
        if router is not None:
            return router
        if record.privacy_mode == "local_only":
            return HybridLLMRouter.from_settings(settings, audit_hook=self._record_audit)
        provider = payload.llm_provider or record.llm_provider
        # A one-turn provider switch must not send the saved model to a different endpoint.
        use_saved = provider == record.llm_provider
        return HybridLLMRouter.from_settings(
            settings,
            audit_hook=self._record_audit,
            cloud_provider=provider,
            cloud_model=payload.llm_model or (record.llm_model if use_saved else None),
            reasoning_effort=payload.reasoning_effort
            or (record.reasoning_effort if use_saved else None),
        )

    def _persist_state(
        self, record: DiscoverySessionTable, state: AgentTurnState
    ) -> DiscoverySessionRead:
        record.messages = [msg.model_dump() for msg in state.messages]
        record.draft_cards = [card.model_dump() for card in state.draft_cards]
        record.status = state.status
        record.pending_approval = (
            state.pending_approval.model_dump() if state.pending_approval else None
        )
        return _to_read(self._repo.save(record))

    async def stream_message(
        self,
        session_id: str,
        payload: DiscoveryMessageRequest,
        *,
        settings: Settings,
        router: HybridLLMRouter | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        record = self._get_record(session_id)
        sandbox = RepoSandbox(list(record.repo_paths))
        privacy_mode: DiscoveryPrivacyMode = record.privacy_mode  # type: ignore[assignment]
        rules = self._rules() if privacy_mode == "cloud_redacted" else []
        effective_router = self._build_router(
            settings,
            record=record,
            payload=payload,
            router=router,
        )

        messages = [DiscoveryMessage.model_validate(item) for item in record.messages]
        drafts = [DraftEvidenceCard.model_validate(item) for item in record.draft_cards]
        if record.pending_approval:
            pending = PendingCommandApproval.model_validate(record.pending_approval)
            skipped = DiscoveryMessage(
                id=str(uuid4()),
                role="tool_result",
                tool_name="run_safe_command",
                tool_call_id=pending.tool_call_id,
                content="User skipped the pending command and provided a new instruction.",
                created_at=_now_iso(),
            )
            messages.append(skipped)

        user_content = payload.message
        redacted_count = 0
        if privacy_mode == "cloud_redacted":
            res = redact_text(user_content, rules)
            user_content = res.redacted_text
            redacted_count = res.redacted_count

        user_msg = DiscoveryMessage(
            id=str(uuid4()),
            role="user",
            content=user_content,
            redacted_count=redacted_count,
            created_at=_now_iso(),
        )
        messages.append(user_msg)
        state = AgentTurnState(
            messages=messages,
            draft_cards=drafts,
            status="idle",
            pending_approval=None,
        )
        self._persist_state(record, state)
        yield {"event": "user", "data": user_msg.model_dump()}

        async for event in stream_agent_loop(
            state=state,
            sandbox=sandbox,
            router=effective_router,
            privacy_mode=privacy_mode,
            privacy_rules=rules,
            author_filter=record.author_filter,
            target_jd=self._resolve_target_jd(record.target_jd_id),
            auto_approve_commands=record.auto_approve_commands,
            max_steps=payload.max_steps,
            lang=payload.lang,
        ):
            yield event

        snapshot = self._persist_state(record, state)
        yield {"event": "done", "data": snapshot.model_dump(mode="json")}

    async def send_message(
        self,
        session_id: str,
        payload: DiscoveryMessageRequest,
        *,
        settings: Settings,
        router: HybridLLMRouter | None = None,
    ) -> DiscoverySessionRead:
        final_session: DiscoverySessionRead | None = None
        async for event in self.stream_message(
            session_id, payload, settings=settings, router=router
        ):
            if event["event"] == "done":
                final_session = DiscoverySessionRead.model_validate(event["data"])
        return final_session or self.get_session(session_id)

    async def stream_command_approval(
        self,
        session_id: str,
        payload: CommandApprovalRequest,
        *,
        settings: Settings,
        router: HybridLLMRouter | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        record = self._get_record(session_id)
        if not record.pending_approval:
            raise ValidationFailedError("No pending command approval in this session.")
        pending = PendingCommandApproval.model_validate(record.pending_approval)
        sandbox = RepoSandbox(list(record.repo_paths))
        privacy_mode: DiscoveryPrivacyMode = record.privacy_mode  # type: ignore[assignment]
        rules = self._rules() if privacy_mode == "cloud_redacted" else []
        effective_router = self._build_router(
            settings,
            record=record,
            payload=payload,
            router=router,
        )

        messages = [DiscoveryMessage.model_validate(item) for item in record.messages]
        drafts = [DraftEvidenceCard.model_validate(item) for item in record.draft_cards]

        if payload.approved:
            raw_output = sandbox.run_safe_command(repo=pending.repo, command=pending.command)
            if privacy_mode == "cloud_redacted":
                redacted = redact_text(raw_output, rules)
                output = redacted.redacted_text
                redacted_count = redacted.redacted_count
            else:
                output = raw_output
                redacted_count = 0
        else:
            note_suffix = f" User note: {payload.note}" if payload.note else ""
            output = f"User declined executing `{pending.command}`.{note_suffix}"
            redacted_count = 0

        result_msg = DiscoveryMessage(
            id=str(uuid4()),
            role="tool_result",
            tool_name="run_safe_command",
            tool_call_id=pending.tool_call_id,
            content=output,
            redacted_count=redacted_count,
            created_at=_now_iso(),
        )
        messages.append(result_msg)
        state = AgentTurnState(
            messages=messages,
            draft_cards=drafts,
            status="idle",
            pending_approval=None,
        )
        self._persist_state(record, state)
        yield {"event": "tool_result", "data": result_msg.model_dump()}

        async for event in stream_agent_loop(
            state=state,
            sandbox=sandbox,
            router=effective_router,
            privacy_mode=privacy_mode,
            privacy_rules=rules,
            author_filter=record.author_filter,
            target_jd=self._resolve_target_jd(record.target_jd_id),
            auto_approve_commands=record.auto_approve_commands,
            max_steps=payload.max_steps,
            lang=payload.lang,
        ):
            yield event

        snapshot = self._persist_state(record, state)
        yield {"event": "done", "data": snapshot.model_dump(mode="json")}

    async def resolve_command_approval(
        self,
        session_id: str,
        payload: CommandApprovalRequest,
        *,
        settings: Settings,
        router: HybridLLMRouter | None = None,
    ) -> DiscoverySessionRead:
        final_session: DiscoverySessionRead | None = None
        async for event in self.stream_command_approval(
            session_id, payload, settings=settings, router=router
        ):
            if event["event"] == "done":
                final_session = DiscoverySessionRead.model_validate(event["data"])
        return final_session or self.get_session(session_id)

    def save_draft_to_evidence(
        self,
        session_id: str,
        draft_id: str,
        payload: DraftSaveRequest,
    ) -> EvidenceScanResult:
        record = self._get_record(session_id)
        drafts = [DraftEvidenceCard.model_validate(item) for item in record.draft_cards]
        target = next((card for card in drafts if card.id == draft_id), None)
        if target is None:
            raise ResourceNotFoundError(f"Draft evidence card '{draft_id}' not found.")

        title = payload.title or target.title
        summary = payload.summary or target.summary
        tech_stack = payload.tech_stack if payload.tech_stack is not None else target.tech_stack
        metrics = payload.metrics if payload.metrics is not None else target.metrics
        refs_text = ", ".join(target.source_refs) if target.source_refs else target.repo
        source_ref = f"discovery:{target.repo}:{refs_text}"[:1000]

        rules = self._rules()
        redacted_title = redact_text(title, rules).redacted_text
        result = self._evidence.create_evidence(
            EvidenceCreate(
                title=redacted_title,
                source_type=EvidenceSourceType.MARKDOWN_DOC,
                source_ref=source_ref,
                raw_content=summary,
                tech_stack=tech_stack,
                metrics=metrics,
                extra_aliases=payload.extra_aliases,
                lang=payload.lang,
            )
        )
        target.title = title
        target.summary = summary
        target.tech_stack = tech_stack
        target.metrics = metrics
        target.saved_evidence_id = result.evidence.id
        record.draft_cards = [card.model_dump() for card in drafts]
        self._repo.save(record)
        return result
