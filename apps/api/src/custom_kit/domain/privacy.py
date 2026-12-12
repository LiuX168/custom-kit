"""Contracts for local privacy rules and redaction previews."""

import re
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from custom_kit.core.exceptions import ValidationFailedError


class PrivacyRuleCreate(BaseModel):
    """A project or company alias to persist locally."""

    pattern: str = Field(min_length=1, max_length=255)
    replacement: str = Field(min_length=1, max_length=255)
    is_regex: bool = False
    enabled: bool = True


class PrivacyRuleUpdate(BaseModel):
    """Partial changes to an existing rule."""

    pattern: str | None = Field(default=None, min_length=1, max_length=255)
    replacement: str | None = Field(default=None, min_length=1, max_length=255)
    is_regex: bool | None = None
    enabled: bool | None = None


class PrivacyRuleRead(BaseModel):
    """Persisted privacy rule."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    pattern: str
    replacement: str
    is_regex: bool
    enabled: bool
    created_at: datetime
    updated_at: datetime


class RedactionRuleInput(BaseModel):
    """An active rule passed to the redaction pipeline."""

    pattern: str
    replacement: str
    is_regex: bool = False


class RedactionFinding(BaseModel):
    """One substitution in the local preview."""

    category: str
    matched_text: str
    replacement: str


class RedactionPreviewRequest(BaseModel):
    """Text and optional one-off aliases to preview locally."""

    text: str = Field(min_length=1)
    extra_aliases: dict[str, str] = Field(default_factory=dict)
    include_db_rules: bool = True


class RedactionPreviewResponse(BaseModel):
    """Local before/after preview with findings in source order."""

    original_text: str
    redacted_text: str
    redacted_count: int
    has_changes: bool
    findings: list[RedactionFinding]


def compile_rule_regex(pattern: str) -> re.Pattern[str]:
    """Apply the same syntax check when saving and using a regex rule."""
    try:
        return re.compile(pattern)
    except (re.error, OverflowError, RecursionError) as exc:
        raise ValidationFailedError(f"Invalid privacy rule regex: {exc}") from exc
