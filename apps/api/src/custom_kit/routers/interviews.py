"""Interview practice question generation and editing."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from custom_kit.core.config import Settings, get_settings
from custom_kit.domain.interview import (
    InterviewGenerateRequest,
    InterviewPracticeFeedback,
    InterviewPracticeRequest,
    InterviewQuestionRead,
    InterviewQuestionUpdate,
    InterviewRetrospectiveRequest,
    InterviewRetrospectiveResult,
)
from custom_kit.infrastructure.db.session import get_db
from custom_kit.services.interview import InterviewService

router = APIRouter()


def get_interview_service(db: Annotated[Session, Depends(get_db)]) -> InterviewService:
    return InterviewService(db)


@router.post(
    "/generate", response_model=list[InterviewQuestionRead], status_code=status.HTTP_201_CREATED
)
async def generate_questions(
    payload: InterviewGenerateRequest,
    service: Annotated[InterviewService, Depends(get_interview_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> list[InterviewQuestionRead]:
    """Generate project-specific questions with progressive follow-ups."""
    return await service.generate_questions(payload, settings=settings)


@router.get("", response_model=list[InterviewQuestionRead])
def list_questions(
    service: Annotated[InterviewService, Depends(get_interview_service)],
    resume_version_id: str | None = Query(default=None),
    category: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> list[InterviewQuestionRead]:
    return service.list_questions(
        resume_version_id=resume_version_id, category=category, limit=limit, offset=offset
    )


@router.get("/{question_id}", response_model=InterviewQuestionRead)
def get_question(
    question_id: str, service: Annotated[InterviewService, Depends(get_interview_service)]
) -> InterviewQuestionRead:
    return service.get_question(question_id)


@router.post("/{question_id}/practice", response_model=InterviewPracticeFeedback)
async def practice_question(
    question_id: str,
    payload: InterviewPracticeRequest,
    service: Annotated[InterviewService, Depends(get_interview_service)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> InterviewPracticeFeedback:
    """Score one answer without storing it and return the next prompt."""
    return await service.practice_question(question_id, payload, settings=settings)


@router.post("/{question_id}/retrospective", response_model=InterviewRetrospectiveResult)
def save_retrospective(
    question_id: str,
    payload: InterviewRetrospectiveRequest,
    service: Annotated[InterviewService, Depends(get_interview_service)],
) -> InterviewRetrospectiveResult:
    """Append redacted notes and optionally create evidence for explicit review."""
    return service.save_retrospective(question_id, payload)


@router.patch("/{question_id}", response_model=InterviewQuestionRead)
def update_question(
    question_id: str,
    payload: InterviewQuestionUpdate,
    service: Annotated[InterviewService, Depends(get_interview_service)],
) -> InterviewQuestionRead:
    return service.update_question(question_id, payload)


@router.delete("/{question_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_question(
    question_id: str, service: Annotated[InterviewService, Depends(get_interview_service)]
) -> Response:
    service.delete_question(question_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
