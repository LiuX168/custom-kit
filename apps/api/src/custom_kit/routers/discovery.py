"""HTTP and SSE endpoints for interactive multi-repository codebase discovery."""

import json
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from custom_kit.core.config import Settings, get_settings
from custom_kit.core.exceptions import CustomKitError
from custom_kit.domain.discovery import (
    CommandApprovalRequest,
    DiscoveryMessageRequest,
    DiscoverySessionCreate,
    DiscoverySessionRead,
    DiscoverySessionUpdate,
    DraftSaveRequest,
)
from custom_kit.domain.evidence import EvidenceScanResult
from custom_kit.infrastructure.db.session import get_db
from custom_kit.services.discovery import DiscoveryService

router = APIRouter()


def get_discovery_service(db: Annotated[Session, Depends(get_db)]) -> DiscoveryService:
    return DiscoveryService(db)


def _format_sse(event: str, data: object) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@router.post("/sessions", response_model=DiscoverySessionRead, status_code=status.HTTP_201_CREATED)
def create_session(
    payload: DiscoverySessionCreate,
    service: Annotated[DiscoveryService, Depends(get_discovery_service)],
) -> DiscoverySessionRead:
    """Create a multi-repository codebase discovery session."""
    return service.create_session(payload)


@router.get("/sessions", response_model=list[DiscoverySessionRead])
def list_sessions(
    service: Annotated[DiscoveryService, Depends(get_discovery_service)],
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> list[DiscoverySessionRead]:
    """List saved discovery sessions, newest updated first."""
    return service.list_sessions(limit=limit, offset=offset)


@router.get("/sessions/{session_id}", response_model=DiscoverySessionRead)
def get_session(
    session_id: str,
    service: Annotated[DiscoveryService, Depends(get_discovery_service)],
) -> DiscoverySessionRead:
    return service.get_session(session_id)


@router.patch("/sessions/{session_id}", response_model=DiscoverySessionRead)
def update_session(
    session_id: str,
    payload: DiscoverySessionUpdate,
    service: Annotated[DiscoveryService, Depends(get_discovery_service)],
) -> DiscoverySessionRead:
    return service.update_session(session_id, payload)


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_session(
    session_id: str,
    service: Annotated[DiscoveryService, Depends(get_discovery_service)],
) -> Response:
    service.delete_session(session_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/sessions/{session_id}/messages", response_model=DiscoverySessionRead)
async def send_message(
    session_id: str,
    payload: DiscoveryMessageRequest,
    service: Annotated[DiscoveryService, Depends(get_discovery_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> DiscoverySessionRead:
    """Run one interactive agent turn and return the updated session snapshot."""
    return await service.send_message(session_id, payload, settings=settings)


@router.post("/sessions/{session_id}/messages/stream")
async def stream_message(
    session_id: str,
    payload: DiscoveryMessageRequest,
    service: Annotated[DiscoveryService, Depends(get_discovery_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> StreamingResponse:
    """Stream live tool calls, tool outputs, draft cards, approvals, and replies via SSE."""
    # Validate session existence before opening the SSE response stream.
    service.get_session(session_id)

    async def event_generator() -> AsyncIterator[str]:
        try:
            async for event in service.stream_message(session_id, payload, settings=settings):
                yield _format_sse(event["event"], event["data"])
        except CustomKitError as exc:
            yield _format_sse("error", {"detail": exc.message, "error_code": exc.error_code})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/sessions/{session_id}/approve-command", response_model=DiscoverySessionRead)
async def approve_command(
    session_id: str,
    payload: CommandApprovalRequest,
    service: Annotated[DiscoveryService, Depends(get_discovery_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> DiscoverySessionRead:
    """Approve or deny a pending command and resume the agent turn."""
    return await service.resolve_command_approval(session_id, payload, settings=settings)


@router.post("/sessions/{session_id}/approve-command/stream")
async def stream_approve_command(
    session_id: str,
    payload: CommandApprovalRequest,
    service: Annotated[DiscoveryService, Depends(get_discovery_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> StreamingResponse:
    """Approve or deny a pending command and stream the resumed turn via SSE."""
    service.get_session(session_id)

    async def event_generator() -> AsyncIterator[str]:
        try:
            async for event in service.stream_command_approval(
                session_id, payload, settings=settings
            ):
                yield _format_sse(event["event"], event["data"])
        except CustomKitError as exc:
            yield _format_sse("error", {"detail": exc.message, "error_code": exc.error_code})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post(
    "/sessions/{session_id}/drafts/{draft_id}/save",
    response_model=EvidenceScanResult,
    status_code=status.HTTP_201_CREATED,
)
def save_draft_to_evidence(
    session_id: str,
    draft_id: str,
    payload: DraftSaveRequest,
    service: Annotated[DiscoveryService, Depends(get_discovery_service)],
) -> EvidenceScanResult:
    """Promote an agent-proposed draft card through the Privacy Firewall into Evidence Vault."""
    return service.save_draft_to_evidence(session_id, draft_id, payload)
