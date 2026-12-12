"""Evidence approval, role selection and resume version workflows."""

from sqlalchemy.orm import Session

from custom_kit.core.config import Settings
from custom_kit.core.exceptions import (
    PrivacyViolationError,
    ResourceNotFoundError,
    ValidationFailedError,
)
from custom_kit.domain.evidence import EvidenceRead
from custom_kit.domain.llm import LLMRequest, LLMResponse
from custom_kit.domain.models import PrivacyApprovalStatus
from custom_kit.domain.privacy import RedactionRuleInput
from custom_kit.domain.resume import (
    CandidateProfileRead,
    CandidateProfileUpdate,
    DiagnosisRequest,
    DiagnosisResult,
    ResumeExportFormat,
    ResumeGenerateRequest,
    ResumeUpdate,
    ResumeVersionRead,
    StructuredResumePayload,
)
from custom_kit.infrastructure.db.tables import ResumeVersionTable
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines import pdf_renderer, resume_engine
from custom_kit.pipelines.jd_analyzer import extract_jd_signals
from custom_kit.repositories.evidence import EvidenceRepository
from custom_kit.repositories.llm_audit import LLMAuditRepository
from custom_kit.repositories.privacy_rule import PrivacyRuleRepository
from custom_kit.repositories.resume import ResumeRepository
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
        self._evidence = EvidenceRepository(session)
        self._jobs = JobDescriptionService(session)
        self._audit = LLMAuditRepository(session)
        self._privacy = PrivacyRuleRepository(session)

    def get_profile(self) -> CandidateProfileRead:
        record = self._repo.get_profile()
        return CandidateProfileRead.model_validate(record) if record else CandidateProfileRead()

    def update_profile(self, payload: CandidateProfileUpdate) -> CandidateProfileRead:
        return CandidateProfileRead.model_validate(self._repo.save_profile(payload))

    def _target(self, jd_id: str | None, role_category: str | None) -> tuple[str, list[str]]:
        if jd_id is not None:
            jd = self._jobs.get_jd(jd_id)
            return jd.title, jd.parsed_skills or extract_jd_signals(jd.raw_content, jd.tags).skills
        profile = self._jobs.get_role_profile(role_category=role_category)
        return role_category or "", [item.skill for item in profile.top_skills]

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
        title, skills = self._target(payload.jd_id, payload.role_category)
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
        title, skills = self._target(payload.target_jd_id, payload.role_category)
        cards, _ = self._approved_evidence(payload.evidence_ids)
        profile = self.get_profile()
        rules = []
        if payload.use_llm:
            rules = [
                RedactionRuleInput.model_validate(rule, from_attributes=True)
                for rule in self._privacy.list_rules(enabled_only=True)
            ]
            if router is None:
                router = HybridLLMRouter.from_settings(
                    settings,
                    audit_hook=self._record_audit,
                    cloud_provider=payload.llm_provider,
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
            if len(structured.used_evidence_ids) != len(cards):
                # A removed project must no longer be able to support summary metrics.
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

    def export_resume(self, resume_id: str, *, format: ResumeExportFormat = "html") -> bytes:
        record = self._get_record(resume_id)
        if format == "markdown":
            return record.content_markdown.encode("utf-8")
        structured = StructuredResumePayload.model_validate(record.structured_payload)
        html = pdf_renderer.render_resume_html(structured, lang=structured.lang)
        return pdf_renderer.render_html_to_pdf(html) if format == "pdf" else html.encode("utf-8")

    def delete_resume(self, resume_id: str) -> None:
        self._repo.delete(self._get_record(resume_id))
