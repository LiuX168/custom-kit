"""Role-fit diagnosis, versioned resumes and ATS exports."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from custom_kit.core.config import Settings, get_settings
from custom_kit.domain.models import Language
from custom_kit.domain.resume import (
    CandidateProfileRead,
    CandidateProfileUpdate,
    DiagnosisRequest,
    DiagnosisResult,
    ResumeDensity,
    ResumeExemplarImportRequest,
    ResumeExemplarRead,
    ResumeExemplarUpdate,
    ResumeExportFormat,
    ResumeGenerateRequest,
    ResumeTemplateName,
    ResumeUpdate,
    ResumeVersionRead,
)
from custom_kit.infrastructure.db.session import get_db
from custom_kit.services.resume import ResumeService

router = APIRouter()
_MEDIA = {"html": "text/html", "pdf": "application/pdf", "markdown": "text/markdown"}


def get_resume_service(db: Annotated[Session, Depends(get_db)]) -> ResumeService:
    return ResumeService(db)


@router.get("/profile", response_model=CandidateProfileRead)
def get_profile(
    service: Annotated[ResumeService, Depends(get_resume_service)],
) -> CandidateProfileRead:
    """Return this device's profile, or an empty form before the first save."""
    return service.get_profile()


@router.put("/profile", response_model=CandidateProfileRead)
def update_profile(
    payload: CandidateProfileUpdate,
    service: Annotated[ResumeService, Depends(get_resume_service)],
) -> CandidateProfileRead:
    """Replace the local candidate profile for future resume versions."""
    return service.update_profile(payload)


@router.get("/exemplars", response_model=list[ResumeExemplarRead])
def list_exemplars(
    service: Annotated[ResumeService, Depends(get_resume_service)],
    role_category: str | None = None,
    lang: Language = "zh",
) -> list[ResumeExemplarRead]:
    return service.list_exemplars(role_category=role_category, lang=lang)


@router.post("/exemplars", response_model=ResumeExemplarRead, status_code=status.HTTP_201_CREATED)
async def import_exemplar(
    payload: ResumeExemplarImportRequest,
    service: Annotated[ResumeService, Depends(get_resume_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ResumeExemplarRead:
    """Keep only abstract writing patterns from the supplied text or GitHub file."""
    return await service.import_exemplar(payload, settings=settings)


@router.patch("/exemplars/{exemplar_id}", response_model=ResumeExemplarRead)
def update_exemplar(
    exemplar_id: str,
    payload: ResumeExemplarUpdate,
    service: Annotated[ResumeService, Depends(get_resume_service)],
) -> ResumeExemplarRead:
    return service.update_exemplar(exemplar_id, payload)


@router.delete("/exemplars/{exemplar_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_exemplar(
    exemplar_id: str, service: Annotated[ResumeService, Depends(get_resume_service)]
) -> Response:
    service.delete_exemplar(exemplar_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/diagnose", response_model=DiagnosisResult)
def diagnose(
    payload: DiagnosisRequest,
    service: Annotated[ResumeService, Depends(get_resume_service)],
) -> DiagnosisResult:
    """Measure target skill coverage using approved evidence."""
    return service.diagnose(payload)


@router.post("/generate", response_model=ResumeVersionRead, status_code=status.HTTP_201_CREATED)
async def generate_resume(
    payload: ResumeGenerateRequest,
    service: Annotated[ResumeService, Depends(get_resume_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ResumeVersionRead:
    """Save a tailored, traceable resume."""
    return await service.generate_resume(payload, settings=settings)


@router.get("", response_model=list[ResumeVersionRead])
def list_resumes(
    service: Annotated[ResumeService, Depends(get_resume_service)],
    target_jd_id: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> list[ResumeVersionRead]:
    return service.list_resumes(target_jd_id=target_jd_id, limit=limit, offset=offset)


@router.get("/{resume_id}", response_model=ResumeVersionRead)
def get_resume(
    resume_id: str, service: Annotated[ResumeService, Depends(get_resume_service)]
) -> ResumeVersionRead:
    return service.get_resume(resume_id)


@router.patch("/{resume_id}", response_model=ResumeVersionRead)
def update_resume(
    resume_id: str,
    payload: ResumeUpdate,
    service: Annotated[ResumeService, Depends(get_resume_service)],
) -> ResumeVersionRead:
    return service.update_resume(resume_id, payload)


@router.get(
    "/{resume_id}/export",
    response_class=Response,
    responses={
        200: {"content": {media_type: {} for media_type in _MEDIA.values()}},
        503: {"description": "Local PDF rendering unavailable"},
    },
)
def export_resume(
    resume_id: str,
    service: Annotated[ResumeService, Depends(get_resume_service)],
    format: ResumeExportFormat = "html",
    template: ResumeTemplateName | None = None,
    density: ResumeDensity | None = None,
) -> Response:
    """Export a resume as single-column HTML, searchable PDF or Markdown."""
    content = service.export_resume(resume_id, format=format, template=template, density=density)
    return Response(content, media_type=_MEDIA[format])


@router.delete("/{resume_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_resume(
    resume_id: str, service: Annotated[ResumeService, Depends(get_resume_service)]
) -> Response:
    service.delete_resume(resume_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
