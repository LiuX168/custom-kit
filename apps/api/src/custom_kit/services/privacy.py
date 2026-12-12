"""Privacy dictionary management and local redaction previews."""

from sqlalchemy.orm import Session

from custom_kit.core.exceptions import ResourceConflictError, ResourceNotFoundError
from custom_kit.domain.privacy import (
    PrivacyRuleCreate,
    PrivacyRuleRead,
    PrivacyRuleUpdate,
    RedactionPreviewRequest,
    RedactionPreviewResponse,
    RedactionRuleInput,
    compile_rule_regex,
)
from custom_kit.pipelines.privacy import redact_text
from custom_kit.repositories.privacy_rule import PrivacyRuleRepository


class PrivacyService:
    """Validates local rules and selects the active dictionary for each preview."""

    def __init__(self, session: Session) -> None:
        self._repo = PrivacyRuleRepository(session)

    def _validate_rule(self, pattern: str, is_regex: bool, rule_id: str | None = None) -> None:
        if is_regex:
            compile_rule_regex(pattern)
        existing = self._repo.get_by_pattern(pattern)
        if existing is not None and existing.id != rule_id:
            raise ResourceConflictError("A rule with this pattern already exists.")

    def create_rule(self, payload: PrivacyRuleCreate) -> PrivacyRuleRead:
        self._validate_rule(payload.pattern, payload.is_regex)
        return PrivacyRuleRead.model_validate(self._repo.create(payload))

    def list_rules(self, *, enabled_only: bool = False) -> list[PrivacyRuleRead]:
        records = self._repo.list_rules(enabled_only=enabled_only)
        return [PrivacyRuleRead.model_validate(record) for record in records]

    def update_rule(self, rule_id: str, payload: PrivacyRuleUpdate) -> PrivacyRuleRead:
        record = self._repo.get_by_id(rule_id)
        if record is None:
            raise ResourceNotFoundError(f"Privacy rule '{rule_id}' not found.")
        pattern = payload.pattern if payload.pattern is not None else record.pattern
        is_regex = payload.is_regex if payload.is_regex is not None else record.is_regex
        self._validate_rule(pattern, is_regex, rule_id)
        return PrivacyRuleRead.model_validate(self._repo.update(record, payload))

    def delete_rule(self, rule_id: str) -> None:
        record = self._repo.get_by_id(rule_id)
        if record is None:
            raise ResourceNotFoundError(f"Privacy rule '{rule_id}' not found.")
        self._repo.delete(record)

    def preview_redaction(self, payload: RedactionPreviewRequest) -> RedactionPreviewResponse:
        rules = []
        if payload.include_db_rules:
            rules = [
                RedactionRuleInput.model_validate(record, from_attributes=True)
                for record in self._repo.list_rules(enabled_only=True)
            ]
        rules.extend(
            RedactionRuleInput(pattern=alias, replacement=replacement)
            for alias, replacement in payload.extra_aliases.items()
        )
        return redact_text(payload.text, rules)
