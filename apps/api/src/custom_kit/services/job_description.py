"""Job description business service."""

from sqlalchemy.orm import Session

from custom_kit.core.config import Settings
from custom_kit.core.exceptions import ResourceNotFoundError
from custom_kit.domain.jd import (
    JDBatchParseRequest,
    JDBatchParseResult,
    JDParsedOutput,
    JDParseResult,
    RoleProfileResponse,
)
from custom_kit.domain.llm import CloudProviderName, LLMRequest, LLMResponse, ReasoningEffort
from custom_kit.domain.models import JDCreate, JDRead, Language
from custom_kit.domain.privacy import RedactionRuleInput
from custom_kit.infrastructure.db.tables import JobDescriptionTable
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines import jd_analyzer
from custom_kit.repositories.job_description import JobDescriptionRepository
from custom_kit.repositories.llm_audit import LLMAuditRepository
from custom_kit.repositories.privacy_rule import PrivacyRuleRepository


def _fill_metadata(jd: JDCreate | JDRead | JobDescriptionTable) -> None:
    jd.location = (jd.location or "").strip() or jd_analyzer.extract_location(
        jd.raw_content, jd.tags
    )
    jd.salary_range = (jd.salary_range or "").strip() or jd_analyzer.extract_salary_range(
        jd.raw_content, jd.tags
    )


def _read(record: JobDescriptionTable) -> JDRead:
    """Present legacy JDs consistently without writing on a GET."""
    jd = JDRead.model_validate(record)
    _fill_metadata(jd)
    jd.parsed_skills = jd_analyzer.clean_skills(
        jd.parsed_skills, exclude=(jd.location, jd.salary_range)
    )
    return jd


class JobDescriptionService:
    """Coordinates JD ingestion, parsing, and role profiles."""

    def __init__(self, session: Session) -> None:
        self._repo = JobDescriptionRepository(session)
        self._privacy = PrivacyRuleRepository(session)
        self._audit = LLMAuditRepository(session)

    def create_jd(self, payload: JDCreate) -> JDRead:
        jd = payload.model_copy()
        _fill_metadata(jd)
        return JDRead.model_validate(self._repo.create(jd))

    def _get_record(self, jd_id: str) -> JobDescriptionTable:
        record = self._repo.get_by_id(jd_id)
        if record is None:
            raise ResourceNotFoundError(f"Job description '{jd_id}' not found.")
        return record

    def get_jd(self, jd_id: str) -> JDRead:
        return _read(self._get_record(jd_id))

    def _matching_records(
        self,
        *,
        role_category: str | None,
        location: str | None,
        jd_ids: list[str] | None = None,
        limit: int | None = None,
        offset: int = 0,
    ) -> list[JobDescriptionTable]:
        records = self._repo.list_recent(
            role_category=role_category,
            location_or_unset=location,
            jd_ids=jd_ids,
            limit=limit if location is None else None,
            offset=offset if location is None else 0,
        )
        if location is None:
            return records
        # Legacy rows have no indexed city. Resolve them before applying pagination.
        matches = [
            row
            for row in records
            if (row.location or jd_analyzer.extract_location(row.raw_content, row.tags)) == location
        ]
        return matches[offset : offset + limit if limit is not None else None]

    def list_jds(
        self,
        *,
        role_category: str | None = None,
        location: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[JDRead]:
        records = self._matching_records(
            role_category=role_category,
            location=location,
            limit=limit,
            offset=offset,
        )
        return [_read(item) for item in records]

    def delete_jd(self, jd_id: str) -> None:
        self._repo.delete(self._get_record(jd_id))

    def _record_audit(self, request: LLMRequest, response: LLMResponse) -> None:
        self._audit.record(request, response)

    async def _parse_records(
        self,
        records: list[JobDescriptionTable],
        *,
        settings: Settings,
        use_llm: bool,
        llm_provider: CloudProviderName | None = None,
        llm_model: str | None = None,
        reasoning_effort: ReasoningEffort | None = None,
        router: HybridLLMRouter | None = None,
    ) -> list[tuple[JDParsedOutput, bool]]:
        if not records:
            return []
        rules = []
        if use_llm:
            rules = [
                RedactionRuleInput.model_validate(rule, from_attributes=True)
                for rule in self._privacy.list_rules(enabled_only=True)
            ]
            if router is None:
                router = HybridLLMRouter.from_settings(
                    settings,
                    audit_hook=self._record_audit,
                    cloud_provider=llm_provider,
                    cloud_model=llm_model,
                    reasoning_effort=reasoning_effort,
                )

        results = []
        for record in records:
            results.append(
                await jd_analyzer.parse_jd(
                    record.raw_content,
                    router=router,
                    tags=record.tags,
                    exclude=(record.location, record.salary_range),
                    privacy_rules=rules,
                    use_llm=use_llm,
                )
            )
        # Audit hooks commit separately. Stage JD changes only after all calls succeed.
        for record, (parsed, _) in zip(records, results, strict=True):
            _fill_metadata(record)
            record.parsed_skills = parsed.skills
        self._repo.save_analysis()
        return results

    async def parse_jd(
        self,
        jd_id: str,
        *,
        settings: Settings,
        use_llm: bool = True,
        llm_provider: CloudProviderName | None = None,
        llm_model: str | None = None,
        reasoning_effort: ReasoningEffort | None = None,
        router: HybridLLMRouter | None = None,
    ) -> JDParseResult:
        record = self._get_record(jd_id)
        [(parsed, used_llm)] = await self._parse_records(
            [record],
            settings=settings,
            use_llm=use_llm,
            llm_provider=llm_provider,
            llm_model=llm_model,
            reasoning_effort=reasoning_effort,
            router=router,
        )
        return JDParseResult(jd=_read(record), parsed=parsed, used_llm=used_llm)

    async def batch_parse_jds(
        self, payload: JDBatchParseRequest, *, settings: Settings
    ) -> JDBatchParseResult:
        records = self._matching_records(
            role_category=payload.role_category, location=payload.location, jd_ids=payload.jd_ids
        )
        pending = [
            row for row in records if not payload.only_unparsed or not _read(row).parsed_skills
        ]
        await self._parse_records(
            pending,
            settings=settings,
            use_llm=payload.use_llm,
            llm_provider=payload.llm_provider,
            llm_model=payload.llm_model,
            reasoning_effort=payload.reasoning_effort,
        )
        return JDBatchParseResult(
            processed_count=len(pending),
            updated_jd_ids=[row.id for row in pending],
            profile=jd_analyzer.aggregate_jd_profile(
                [JDRead.model_validate(row) for row in records],
                role_category=payload.role_category,
                location=payload.location,
                lang=payload.lang,
            ),
        )

    def get_role_profile(
        self,
        *,
        role_category: str | None = None,
        location: str | None = None,
        lang: Language = "en",
    ) -> RoleProfileResponse:
        records = self._repo.list_recent(
            role_category=role_category, location_or_unset=location, limit=None
        )
        return jd_analyzer.aggregate_jd_profile(
            [JDRead.model_validate(row) for row in records],
            role_category=role_category,
            location=location,
            lang=lang,
        )
