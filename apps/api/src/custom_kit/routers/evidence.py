"""Local evidence collection and privacy review endpoints."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from custom_kit.domain.evidence import (
    EvidenceApprovalUpdate,
    EvidenceCreate,
    EvidenceRead,
    EvidenceScanResult,
    EvidenceUpdate,
    GitScanRequest,
    MetricPrompt,
)
from custom_kit.domain.models import EvidenceSourceType, Language, PrivacyApprovalStatus
from custom_kit.infrastructure.db.session import get_db
from custom_kit.services.evidence import EvidenceService

router = APIRouter()


def get_evidence_service(db: Annotated[Session, Depends(get_db)]) -> EvidenceService:
    """FastAPI dependency factory for EvidenceService."""
    return EvidenceService(db)


@router.post("/scan/git", response_model=EvidenceScanResult, status_code=status.HTTP_201_CREATED)
def scan_git_repo(
    payload: GitScanRequest,
    service: Annotated[EvidenceService, Depends(get_evidence_service)],
) -> EvidenceScanResult:
    """Scan a local working tree and preview redactions."""
    return service.scan_git_repo(payload)


@router.post("", response_model=EvidenceScanResult, status_code=status.HTTP_201_CREATED)
def create_evidence(
    payload: EvidenceCreate,
    service: Annotated[EvidenceService, Depends(get_evidence_service)],
) -> EvidenceScanResult:
    """Ingest document, resume, or interview text for review."""
    return service.create_evidence(payload)


@router.get("", response_model=list[EvidenceRead])
def list_evidence(
    service: Annotated[EvidenceService, Depends(get_evidence_service)],
    source_type: EvidenceSourceType | None = Query(default=None),
    privacy_status: PrivacyApprovalStatus | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> list[EvidenceRead]:
    """List recent evidence by source and approval status."""
    return service.list_evidence(
        source_type=source_type, privacy_status=privacy_status, limit=limit, offset=offset
    )


@router.get("/{evidence_id}", response_model=EvidenceRead)
def get_evidence(
    evidence_id: str,
    service: Annotated[EvidenceService, Depends(get_evidence_service)],
) -> EvidenceRead:
    """Retrieve a local evidence card."""
    return service.get_evidence(evidence_id)


@router.patch("/{evidence_id}", response_model=EvidenceRead)
def update_evidence(
    evidence_id: str,
    payload: EvidenceUpdate,
    service: Annotated[EvidenceService, Depends(get_evidence_service)],
) -> EvidenceRead:
    """Edit evidence and return changed summaries to review."""
    return service.update_evidence(evidence_id, payload)


@router.patch("/{evidence_id}/approval", response_model=EvidenceRead)
def update_approval(
    evidence_id: str,
    payload: EvidenceApprovalUpdate,
    service: Annotated[EvidenceService, Depends(get_evidence_service)],
) -> EvidenceRead:
    """Record an explicit privacy decision."""
    return service.update_approval(evidence_id, payload)


@router.get("/{evidence_id}/metric-prompts", response_model=list[MetricPrompt])
def get_metric_prompts(
    evidence_id: str,
    service: Annotated[EvidenceService, Depends(get_evidence_service)],
    lang: Language = "en",
) -> list[MetricPrompt]:
    """Suggest follow-up questions for missing metrics."""
    return service.get_metric_prompts(evidence_id, lang=lang)


@router.delete("/{evidence_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_evidence(
    evidence_id: str,
    service: Annotated[EvidenceService, Depends(get_evidence_service)],
) -> Response:
    """Delete a local evidence card."""
    service.delete_evidence(evidence_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
