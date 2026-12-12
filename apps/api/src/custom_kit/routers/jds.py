"""Job description CRUD, structured parsing, and role profiles."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from custom_kit.core.config import Settings, get_settings
from custom_kit.domain.jd import JDParseRequest, JDParseResult, RoleProfileResponse
from custom_kit.domain.models import JDCreate, JDRead
from custom_kit.infrastructure.db.session import get_db
from custom_kit.services.job_description import JobDescriptionService

router = APIRouter()


def get_jd_service(db: Annotated[Session, Depends(get_db)]) -> JobDescriptionService:
    """FastAPI dependency factory for JobDescriptionService."""
    return JobDescriptionService(db)


@router.post("", response_model=JDRead, status_code=status.HTTP_201_CREATED)
def create_jd(
    payload: JDCreate,
    service: Annotated[JobDescriptionService, Depends(get_jd_service)],
) -> JDRead:
    """Ingest a new job description."""
    return service.create_jd(payload)


@router.get("", response_model=list[JDRead])
def list_jds(
    service: Annotated[JobDescriptionService, Depends(get_jd_service)],
    role_category: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> list[JDRead]:
    """List recently ingested job descriptions."""
    return service.list_jds(role_category=role_category, limit=limit, offset=offset)


@router.get("/profile", response_model=RoleProfileResponse)
def get_role_profile(
    service: Annotated[JobDescriptionService, Depends(get_jd_service)],
    role_category: str | None = Query(default=None),
) -> RoleProfileResponse:
    """Aggregate skills and tags across all matching job descriptions."""
    return service.get_role_profile(role_category=role_category)


@router.post("/{jd_id}/parse", response_model=JDParseResult)
async def parse_jd(
    jd_id: str,
    service: Annotated[JobDescriptionService, Depends(get_jd_service)],
    settings: Annotated[Settings, Depends(get_settings)],
    payload: JDParseRequest | None = None,
) -> JDParseResult:
    """Parse one job description and save its skills for role profiles."""
    return await service.parse_jd(
        jd_id, settings=settings, use_llm=payload.use_llm if payload else True
    )


@router.get("/{jd_id}", response_model=JDRead)
def get_jd(
    jd_id: str,
    service: Annotated[JobDescriptionService, Depends(get_jd_service)],
) -> JDRead:
    """Retrieve a single job description by ID."""
    return service.get_jd(jd_id)


@router.delete("/{jd_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_jd(
    jd_id: str,
    service: Annotated[JobDescriptionService, Depends(get_jd_service)],
) -> Response:
    """Delete a job description by ID."""
    service.delete_jd(jd_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
