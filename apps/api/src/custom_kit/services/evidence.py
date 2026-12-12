"""Local evidence ingestion, redaction, and explicit approval."""

from sqlalchemy.orm import Session

from custom_kit.core.exceptions import ResourceNotFoundError, ValidationFailedError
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
from custom_kit.domain.privacy import RedactionPreviewResponse, RedactionRuleInput
from custom_kit.infrastructure.db.tables import EvidenceItemTable
from custom_kit.pipelines.git_scanner import scan_local_git_repo, suggest_metric_prompts
from custom_kit.pipelines.privacy import redact_text
from custom_kit.repositories.evidence import EvidenceRepository
from custom_kit.repositories.privacy_rule import PrivacyRuleRepository


def _clean_metrics(metrics: dict[str, str]) -> dict[str, str]:
    return {key.strip(): value.strip() for key, value in metrics.items() if key.strip()}


def _scan_result(
    record: EvidenceItemTable, redaction: RedactionPreviewResponse, lang: Language
) -> EvidenceScanResult:
    return EvidenceScanResult(
        evidence=EvidenceRead.model_validate(record),
        redaction=redaction,
        metric_prompts=suggest_metric_prompts(
            record.tech_stack, record.metrics, record.sanitized_summary, lang=lang
        ),
    )


class EvidenceService:
    """Coordinates extraction and review without sending evidence to a model."""

    def __init__(self, session: Session) -> None:
        self._repo = EvidenceRepository(session)
        self._privacy = PrivacyRuleRepository(session)

    def _rules(self, extra_aliases: dict[str, str] | None = None) -> list[RedactionRuleInput]:
        rules = [
            RedactionRuleInput.model_validate(record, from_attributes=True)
            for record in self._privacy.list_rules(enabled_only=True)
        ]
        rules.extend(
            RedactionRuleInput(pattern=alias, replacement=replacement)
            for alias, replacement in (extra_aliases or {}).items()
        )
        return rules

    def scan_git_repo(self, payload: GitScanRequest) -> EvidenceScanResult:
        scan = scan_local_git_repo(
            payload.repo_path,
            author_filter=payload.author_filter,
            max_commits=payload.max_commits,
            lang=payload.lang,
        )
        rules = self._rules(payload.extra_aliases)
        redaction = redact_text(scan.raw_summary, rules)
        scan.metadata["recent_subjects"] = [
            redact_text(subject, rules).redacted_text
            for subject in scan.metadata["recent_subjects"]
        ]
        record = self._repo.create(
            title=redact_text(payload.title or scan.repo_name, rules).redacted_text,
            source_type=EvidenceSourceType.GIT_REPO,
            source_ref=scan.resolved_path,
            raw_local_metadata=scan.metadata,
            sanitized_summary=redaction.redacted_text,
            tech_stack=scan.tech_stack,
            metrics={},
        )
        return _scan_result(record, redaction, payload.lang)

    def create_evidence(self, payload: EvidenceCreate) -> EvidenceScanResult:
        if payload.source_type == EvidenceSourceType.GIT_REPO:
            raise ValidationFailedError("Use the Git scan endpoint for repository evidence.")
        redaction = redact_text(payload.raw_content, self._rules(payload.extra_aliases))
        record = self._repo.create(
            title=payload.title,
            source_type=payload.source_type,
            source_ref=payload.source_ref,
            raw_local_metadata={
                "raw_char_count": len(payload.raw_content),
                "redacted_count": redaction.redacted_count,
            },
            sanitized_summary=redaction.redacted_text,
            tech_stack=payload.tech_stack,
            metrics=_clean_metrics(payload.metrics),
        )
        return _scan_result(record, redaction, payload.lang)

    def list_evidence(
        self,
        *,
        source_type: EvidenceSourceType | None = None,
        privacy_status: PrivacyApprovalStatus | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[EvidenceRead]:
        records = self._repo.list_items(
            source_type=source_type, privacy_status=privacy_status, limit=limit, offset=offset
        )
        return [EvidenceRead.model_validate(record) for record in records]

    def _get_record(self, evidence_id: str) -> EvidenceItemTable:
        record = self._repo.get_by_id(evidence_id)
        if record is None:
            raise ResourceNotFoundError(f"Evidence '{evidence_id}' not found.")
        return record

    def get_evidence(self, evidence_id: str) -> EvidenceRead:
        return EvidenceRead.model_validate(self._get_record(evidence_id))

    def delete_evidence(self, evidence_id: str) -> None:
        self._repo.delete(self._get_record(evidence_id))

    def update_evidence(self, evidence_id: str, payload: EvidenceUpdate) -> EvidenceRead:
        record = self._get_record(evidence_id)
        previous = (record.title, record.tech_stack, record.metrics)
        summary = payload.sanitized_summary
        if summary is not None and summary != record.sanitized_summary:
            record.sanitized_summary = redact_text(summary, self._rules()).redacted_text
            record.privacy_status = PrivacyApprovalStatus.PENDING_REVIEW.value
        if payload.title is not None:
            record.title = payload.title
        if payload.tech_stack is not None:
            record.tech_stack = payload.tech_stack
        if payload.metrics is not None:
            record.metrics = {**record.metrics, **_clean_metrics(payload.metrics)}
        # Review covers every field that can leave the device with a resume request.
        if record.privacy_status == PrivacyApprovalStatus.APPROVED_SANITIZED and previous != (
            record.title,
            record.tech_stack,
            record.metrics,
        ):
            record.privacy_status = PrivacyApprovalStatus.PENDING_REVIEW.value
        return EvidenceRead.model_validate(self._repo.update(record))

    def update_approval(self, evidence_id: str, payload: EvidenceApprovalUpdate) -> EvidenceRead:
        record = self._get_record(evidence_id)
        record.privacy_status = payload.privacy_status.value
        return EvidenceRead.model_validate(self._repo.update(record))

    def get_metric_prompts(self, evidence_id: str, lang: Language = "en") -> list[MetricPrompt]:
        record = self._get_record(evidence_id)
        return suggest_metric_prompts(
            record.tech_stack, record.metrics, record.sanitized_summary, lang=lang
        )
