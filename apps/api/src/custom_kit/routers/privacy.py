"""Local privacy dictionary and redaction preview endpoints."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from custom_kit.domain.privacy import (
    PrivacyRuleCreate,
    PrivacyRuleRead,
    PrivacyRuleUpdate,
    RedactionPreviewRequest,
    RedactionPreviewResponse,
)
from custom_kit.infrastructure.db.session import get_db
from custom_kit.services.privacy import PrivacyService

router = APIRouter()


def get_privacy_service(db: Annotated[Session, Depends(get_db)]) -> PrivacyService:
    """FastAPI dependency factory for PrivacyService."""
    return PrivacyService(db)


@router.post("/rules", response_model=PrivacyRuleRead, status_code=status.HTTP_201_CREATED)
def create_rule(
    payload: PrivacyRuleCreate,
    service: Annotated[PrivacyService, Depends(get_privacy_service)],
) -> PrivacyRuleRead:
    """Add a local redaction rule."""
    return service.create_rule(payload)


@router.get("/rules", response_model=list[PrivacyRuleRead])
def list_rules(
    service: Annotated[PrivacyService, Depends(get_privacy_service)],
    enabled_only: bool = Query(default=False),
) -> list[PrivacyRuleRead]:
    """List local rules, optionally restricted to active rules."""
    return service.list_rules(enabled_only=enabled_only)


@router.patch("/rules/{rule_id}", response_model=PrivacyRuleRead)
def update_rule(
    rule_id: str,
    payload: PrivacyRuleUpdate,
    service: Annotated[PrivacyService, Depends(get_privacy_service)],
) -> PrivacyRuleRead:
    """Change a local redaction rule."""
    return service.update_rule(rule_id, payload)


@router.delete("/rules/{rule_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_rule(
    rule_id: str,
    service: Annotated[PrivacyService, Depends(get_privacy_service)],
) -> Response:
    """Delete a local redaction rule."""
    service.delete_rule(rule_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/preview", response_model=RedactionPreviewResponse)
def preview_redaction(
    payload: RedactionPreviewRequest,
    service: Annotated[PrivacyService, Depends(get_privacy_service)],
) -> RedactionPreviewResponse:
    """Preview redactions locally, including the original sensitive text."""
    return service.preview_redaction(payload)
