"""Job description business service."""

from sqlalchemy.orm import Session

from custom_kit.core.exceptions import ResourceNotFoundError
from custom_kit.domain.models import JDCreate, JDRead
from custom_kit.repositories.job_description import JobDescriptionRepository


class JobDescriptionService:
    """Coordinates JD ingestion, validation, and retrieval."""

    def __init__(self, session: Session) -> None:
        self._repo = JobDescriptionRepository(session)

    def create_jd(self, payload: JDCreate) -> JDRead:
        record = self._repo.create(payload)
        return JDRead.model_validate(record)

    def get_jd(self, jd_id: str) -> JDRead:
        record = self._repo.get_by_id(jd_id)
        if record is None:
            raise ResourceNotFoundError(f"Job description '{jd_id}' not found.")
        return JDRead.model_validate(record)

    def list_jds(
        self,
        *,
        role_category: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[JDRead]:
        records = self._repo.list_recent(
            role_category=role_category,
            limit=limit,
            offset=offset,
        )
        return [JDRead.model_validate(item) for item in records]

    def delete_jd(self, jd_id: str) -> None:
        record = self._repo.get_by_id(jd_id)
        if record is None:
            raise ResourceNotFoundError(f"Job description '{jd_id}' not found.")
        self._repo.delete(record)
