"""Evidence approval, role selection and resume version workflows."""

from urllib.parse import unquote

from sqlalchemy.orm import Session

from custom_kit.core.config import Settings
from custom_kit.core.exceptions import (
    PrivacyViolationError,
    ResourceNotFoundError,
    ValidationFailedError,
)
from custom_kit.domain.evidence import EvidenceRead
from custom_kit.domain.llm import LLMRequest, LLMResponse
from custom_kit.domain.models import Language, PrivacyApprovalStatus
from custom_kit.domain.privacy import RedactionRuleInput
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
    StructuredResumePayload,
)
from custom_kit.infrastructure.db.tables import ResumeExemplarTable, ResumeVersionTable
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines import pdf_renderer, resume_engine, resume_exemplars
from custom_kit.pipelines.jd_analyzer import extract_jd_signals
from custom_kit.pipelines.privacy import redact_text
from custom_kit.repositories.evidence import EvidenceRepository
from custom_kit.repositories.llm_audit import LLMAuditRepository
from custom_kit.repositories.privacy_rule import PrivacyRuleRepository
from custom_kit.repositories.resume import ResumeRepository
from custom_kit.repositories.resume_exemplar import ResumeExemplarRepository
from custom_kit.services.job_description import JobDescriptionService


def _sync_project_edits(payload: StructuredResumePayload, record: ResumeVersionTable) -> None:
    """Resolve one-sided edits without overwriting a change made by a legacy viewer."""
    if not payload.projects:
        return
    legacy = [bullet for section in payload.sections for bullet in section.bullets]
    current = [bullet for project in payload.projects for bullet in project.bullets]
    if legacy and legacy != current:
        previous = StructuredResumePayload.model_validate(record.structured_payload)
        if payload.sections != previous.sections:
            if payload.projects != previous.projects:
                raise ValidationFailedError("Conflicting edits to project and section bullets.")
            if len(payload.projects) > 1 and len(legacy) != len(current):
                raise ValidationFailedError("Add or remove bullets in their respective projects.")
            offset = 0
            for project in payload.projects:
                size = len(legacy) if len(payload.projects) == 1 else len(project.bullets)
                project.bullets = legacy[offset : offset + size]
                offset += size
    payload.sync_sections()


class ResumeService:
    def __init__(self, session: Session) -> None:
        self._repo = ResumeRepository(session)
        self._exemplars = ResumeExemplarRepository(session)
        self._evidence = EvidenceRepository(session)
        self._jobs = JobDescriptionService(session)
        self._audit = LLMAuditRepository(session)
        self._privacy = PrivacyRuleRepository(session)

    def get_profile(self) -> CandidateProfileRead:
        record = self._repo.get_profile()
        return CandidateProfileRead.model_validate(record) if record else CandidateProfileRead()

    def update_profile(self, payload: CandidateProfileUpdate) -> CandidateProfileRead:
        return CandidateProfileRead.model_validate(self._repo.save_profile(payload))

    def _privacy_rules(self) -> list[RedactionRuleInput]:
        return [
            RedactionRuleInput.model_validate(rule, from_attributes=True)
            for rule in self._privacy.list_rules(enabled_only=True)
        ]

    def list_exemplars(
        self, *, role_category: str | None = None, lang: Language = "zh"
    ) -> list[ResumeExemplarRead]:
        custom = self._exemplars.list_items(role_category=role_category)
        return [
            *resume_exemplars.builtin_exemplars(role_category, lang),
            *(ResumeExemplarRead.model_validate(row) for row in custom),
        ]

    async def import_exemplar(
        self,
        payload: ResumeExemplarImportRequest,
        *,
        settings: Settings,
        router: HybridLLMRouter | None = None,
    ) -> ResumeExemplarRead:
        rules = self._privacy_rules()
        if payload.use_llm and router is None:
            router = HybridLLMRouter.from_settings(
                settings,
                audit_hook=self._record_audit,
                cloud_provider=payload.llm_provider,
                cloud_model=payload.llm_model,
                reasoning_effort=payload.reasoning_effort,
            )
        source = (
            resume_exemplars.github_source_url(payload.source_url) if payload.source_url else None
        )
        style = await resume_exemplars.extract_style_exemplar(
            payload.raw_text,
            source_url=source,
            role_category=payload.role_category,
            router=router,
            use_llm=payload.use_llm,
            privacy_rules=rules,
            lang=payload.lang,
        )
        title = resume_exemplars.sanitize_exemplar_text(payload.title, rules)
        role = resume_exemplars.sanitize_exemplar_text(payload.role_category, rules)
        # A GitHub path can itself name a private organization. Do not store a broken alias URL.
        if source and redact_text(unquote(source), rules).has_changes:
            source = None
        record = ResumeExemplarTable(
            title=title[:200],
            role_category=role[:64],
            source_url=source,
            **style.model_dump(),
        )
        return ResumeExemplarRead.model_validate(self._exemplars.save(record))

    def _custom_exemplar(self, exemplar_id: str) -> ResumeExemplarTable:
        if exemplar_id.startswith("builtin-"):
            raise ValidationFailedError("Built-in resume exemplars are read-only.")
        record = self._exemplars.get_by_id(exemplar_id)
        if record is None:
            raise ResourceNotFoundError(f"Resume exemplar '{exemplar_id}' not found.")
        return record

    def update_exemplar(
        self, exemplar_id: str, payload: ResumeExemplarUpdate
    ) -> ResumeExemplarRead:
        record = self._custom_exemplar(exemplar_id)
        rules = self._privacy_rules()
        for key, value in payload.model_dump(exclude_none=True).items():
            if isinstance(value, str):
                value = resume_exemplars.sanitize_exemplar_text(value, rules)
            elif isinstance(value, list):
                value = [resume_exemplars.sanitize_exemplar_text(item, rules) for item in value]
            setattr(record, key, value)
        return ResumeExemplarRead.model_validate(self._exemplars.save(record))

    def delete_exemplar(self, exemplar_id: str) -> None:
        self._exemplars.delete(self._custom_exemplar(exemplar_id))

    def _target(
        self, jd_id: str | None, role_category: str | None
    ) -> tuple[str, list[str], str | None]:
        if jd_id is not None:
            jd = self._jobs.get_jd(jd_id)
            skills = jd.parsed_skills or extract_jd_signals(jd.raw_content, jd.tags).skills
            return jd.title, skills, role_category or jd.role_category
        profile = self._jobs.get_role_profile(role_category=role_category)
        return role_category or "", [item.skill for item in profile.top_skills], role_category

    def _approved_evidence(self, evidence_ids: list[str] | None) -> tuple[list[EvidenceRead], int]:
        skipped = 0
        approved = PrivacyApprovalStatus.APPROVED_SANITIZED
        if evidence_ids is None:
            records = self._evidence.list_items(privacy_status=approved, limit=None)
            skipped = self._evidence.count_unapproved()
        else:
            by_id = {
                row.id: row
                for row in self._evidence.list_items(evidence_ids=evidence_ids, limit=None)
            }
            records = []
            for key in dict.fromkeys(evidence_ids):
                if key not in by_id:
                    raise ResourceNotFoundError(f"Evidence '{key}' not found.")
                if by_id[key].privacy_status != approved:
                    raise PrivacyViolationError(f"Evidence '{key}' must be approved_sanitized.")
                records.append(by_id[key])
        if not records:
            raise ValidationFailedError("Approve at least one evidence card first.")
        return [EvidenceRead.model_validate(record) for record in records], skipped

    def get_linked_evidence(self, payload: StructuredResumePayload) -> list[EvidenceRead]:
        """Recheck current approvals and numeric claims on edits and interview generation."""
        try:
            cards, _ = self._approved_evidence(payload.linked_evidence_ids())
        except ResourceNotFoundError as exc:
            raise ValidationFailedError(exc.message) from exc
        violations = resume_engine.validate_resume_traceability(payload, cards)
        if violations:
            raise ValidationFailedError(" ".join(violations))
        return cards

    def diagnose(self, payload: DiagnosisRequest) -> DiagnosisResult:
        title, skills, _ = self._target(payload.jd_id, payload.role_category)
        cards, skipped = self._approved_evidence(payload.evidence_ids)
        return resume_engine.diagnose_fit(
            skills, title, cards, skipped_unapproved_count=skipped, lang=payload.lang
        )

    def _record_audit(self, request: LLMRequest, response: LLMResponse) -> None:
        self._audit.record(request, response)

    async def generate_resume(
        self,
        payload: ResumeGenerateRequest,
        *,
        settings: Settings,
        router: HybridLLMRouter | None = None,
    ) -> ResumeVersionRead:
        title, skills, role = self._target(payload.target_jd_id, payload.role_category)
        cards, _ = self._approved_evidence(payload.evidence_ids)
        profile = self.get_profile()
        rules = []
        exemplars = []
        if payload.use_llm:
            rules = self._privacy_rules()
            role = role or resume_exemplars.role_from_title(title or profile.headline)
            if payload.include_exemplars and role:
                exemplars = [
                    ResumeExemplarRead.model_validate(row)
                    for row in self._exemplars.list_items(
                        role_category=role, enabled_only=True, limit=3
                    )
                ]
            if router is None:
                router = HybridLLMRouter.from_settings(
                    settings,
                    audit_hook=self._record_audit,
                    cloud_provider=payload.llm_provider,
                    cloud_model=payload.llm_model,
                    reasoning_effort=payload.reasoning_effort,
                )
        structured, markdown, score = await resume_engine.generate_tailored_resume(
            target_title=title,
            target_skills=skills,
            approved_evidence=cards,
            profile=profile,
            candidate_name=payload.candidate_name
            if "candidate_name" in payload.model_fields_set
            else None,
            contact_line=payload.contact_line
            if "contact_line" in payload.model_fields_set
            else None,
            privacy_rules=rules,
            role_category=role,
            exemplars=exemplars,
            include_exemplars=payload.include_exemplars,
            review_pass=payload.review_pass,
            template=payload.template,
            density=payload.density,
            router=router,
            use_llm=payload.use_llm,
            lang=payload.lang,
        )
        record = self._repo.create(
            name=payload.name,
            target_jd_id=payload.target_jd_id,
            structured_payload=structured,
            content_markdown=markdown,
            match_score=score,
        )
        return ResumeVersionRead.model_validate(record)

    def _get_record(self, resume_id: str) -> ResumeVersionTable:
        record = self._repo.get_by_id(resume_id)
        if record is None:
            raise ResourceNotFoundError(f"Resume '{resume_id}' not found.")
        return record

    def get_resume(self, resume_id: str) -> ResumeVersionRead:
        return ResumeVersionRead.model_validate(self._get_record(resume_id))

    def list_resumes(
        self, *, target_jd_id: str | None = None, limit: int = 50, offset: int = 0
    ) -> list[ResumeVersionRead]:
        rows = self._repo.list_recent(target_jd_id=target_jd_id, limit=limit, offset=offset)
        return [ResumeVersionRead.model_validate(row) for row in rows]

    def update_resume(self, resume_id: str, payload: ResumeUpdate) -> ResumeVersionRead:
        record = self._get_record(resume_id)
        structured = payload.structured_payload
        if structured is not None:
            # Validate both incoming representations before synchronizing either one.
            cards = self.get_linked_evidence(structured)
            _sync_project_edits(structured, record)
            structured.used_evidence_ids = structured.linked_evidence_ids()
            # A legacy edit may swap citations between projects without changing the ID count.
            violations = resume_engine.validate_resume_traceability(structured, cards)
            if violations:
                raise ValidationFailedError(" ".join(violations))
            record.structured_payload = structured.model_dump()
            if payload.content_markdown is None:
                record.content_markdown = resume_engine.render_resume_markdown(
                    structured, lang=structured.lang
                )
        if payload.content_markdown is not None:
            record.content_markdown = payload.content_markdown
        if payload.name is not None:
            record.name = payload.name
        return ResumeVersionRead.model_validate(self._repo.update(record))

    def export_resume(
        self,
        resume_id: str,
        *,
        format: ResumeExportFormat = "html",
        template: ResumeTemplateName | None = None,
        density: ResumeDensity | None = None,
    ) -> bytes:
        record = self._get_record(resume_id)
        if format == "markdown":
            return record.content_markdown.encode("utf-8")
        structured = StructuredResumePayload.model_validate(record.structured_payload)
        html = pdf_renderer.render_resume_html(structured, template=template, density=density)
        return pdf_renderer.render_html_to_pdf(html) if format == "pdf" else html.encode("utf-8")

    def delete_resume(self, resume_id: str) -> None:
        self._repo.delete(self._get_record(resume_id))
