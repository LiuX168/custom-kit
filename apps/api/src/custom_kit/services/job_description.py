"""Job description business service."""

from sqlalchemy.orm import Session

from custom_kit.core.config import Settings
from custom_kit.core.exceptions import ResourceNotFoundError
from custom_kit.domain.jd import JDParseResult, RoleProfileResponse
from custom_kit.domain.llm import LLMRequest, LLMResponse
from custom_kit.domain.models import JDCreate, JDRead
from custom_kit.domain.privacy import RedactionRuleInput
from custom_kit.infrastructure.db.tables import JobDescriptionTable
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines import jd_analyzer
from custom_kit.repositories.job_description import JobDescriptionRepository
from custom_kit.repositories.llm_audit import LLMAuditRepository
from custom_kit.repositories.privacy_rule import PrivacyRuleRepository


class JobDescriptionService:
    """Coordinates JD ingestion, parsing, and role profiles."""

    def __init__(self, session: Session) -> None:
        self._repo = JobDescriptionRepository(session)
        self._privacy = PrivacyRuleRepository(session)
        self._audit = LLMAuditRepository(session)

    def create_jd(self, payload: JDCreate) -> JDRead:
        record = self._repo.create(payload)
        return JDRead.model_validate(record)

    def _get_record(self, jd_id: str) -> JobDescriptionTable:
        record = self._repo.get_by_id(jd_id)
        if record is None:
            raise ResourceNotFoundError(f"Job description '{jd_id}' not found.")
        return record

    def get_jd(self, jd_id: str) -> JDRead:
        return JDRead.model_validate(self._get_record(jd_id))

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
        self._repo.delete(self._get_record(jd_id))

    def _record_audit(self, request: LLMRequest, response: LLMResponse) -> None:
        self._audit.record(request, response)

    async def parse_jd(
        self,
        jd_id: str,
        *,
        settings: Settings,
        use_llm: bool = True,
        router: HybridLLMRouter | None = None,
    ) -> JDParseResult:
        record = self._get_record(jd_id)
        rules = []
        if use_llm:
            rules = [
                RedactionRuleInput.model_validate(rule, from_attributes=True)
                for rule in self._privacy.list_rules(enabled_only=True)
            ]
            if router is None:
                router = HybridLLMRouter.from_settings(settings, audit_hook=self._record_audit)

        parsed, used_llm = await jd_analyzer.parse_jd(
            record.raw_content,
            router=router,
            tags=record.tags,
            privacy_rules=rules,
            use_llm=use_llm,
        )
        updated = self._repo.update_parsed_skills(record, parsed.skills)
        return JDParseResult(jd=JDRead.model_validate(updated), parsed=parsed, used_llm=used_llm)

    def get_role_profile(self, *, role_category: str | None = None) -> RoleProfileResponse:
        records = self._repo.list_all(role_category=role_category)
        jds = [JDRead.model_validate(record) for record in records]
        return jd_analyzer.aggregate_jd_profile(jds, role_category=role_category)
