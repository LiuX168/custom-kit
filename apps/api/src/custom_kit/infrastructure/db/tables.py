"""Core ORM tables representing JDs, personal evidence, privacy rules, resumes, and interviews."""

from typing import Any

from sqlalchemy import JSON, Boolean, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from custom_kit.domain.llm import CloudProviderName, ReasoningEffort
from custom_kit.infrastructure.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin


class JobDescriptionTable(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Persisted job descriptions ingested from manual paste, files, or browser extension."""

    __tablename__ = "job_descriptions"

    title: Mapped[str] = mapped_column(String(200), nullable=False, index=True)
    company: Mapped[str] = mapped_column(String(200), nullable=False, default="Unknown")
    role_category: Mapped[str] = mapped_column(
        String(64), nullable=False, default="sdet", index=True
    )
    location: Mapped[str | None] = mapped_column(String(100), nullable=True, index=True)
    salary_range: Mapped[str | None] = mapped_column(String(100), nullable=True)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False, default="manual_paste")
    source_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    raw_content: Mapped[str] = mapped_column(Text, nullable=False)
    parsed_skills: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    tags: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)


class EvidenceItemTable(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Structured evidence cards extracted from local Git repos, docs, and metric interviews."""

    __tablename__ = "evidence_items"

    title: Mapped[str] = mapped_column(String(200), nullable=False)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    source_ref: Mapped[str] = mapped_column(String(1000), nullable=False)
    raw_local_metadata: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    sanitized_summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    tech_stack: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    metrics: Mapped[dict[str, str]] = mapped_column(JSON, nullable=False, default=dict)
    privacy_status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="pending_review",
        index=True,
    )


class PrivacyRuleTable(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """User-configured company/project redaction dictionary persisted locally."""

    __tablename__ = "privacy_rules"

    pattern: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    replacement: Mapped[str] = mapped_column(String(255), nullable=False)
    is_regex: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class CandidateProfileTable(TimestampMixin, Base):
    """Local contact and career details used when creating a new resume version."""

    __tablename__ = "candidate_profiles"

    profile_key: Mapped[str] = mapped_column(String(32), primary_key=True, default="default")
    full_name: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    headline: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    contact_line: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    location: Mapped[str] = mapped_column(String(100), nullable=False, default="")
    education: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    work_experience: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, nullable=False, default=list
    )


class ResumeExemplarTable(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """User-imported writing patterns. The source resume is never stored."""

    __tablename__ = "resume_exemplars"

    title: Mapped[str] = mapped_column(String(200), nullable=False)
    role_category: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    source_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    style_notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    bullet_patterns: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    section_tips: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class ResumeVersionTable(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """JD-tailored resume versions with traceable bullet-to-evidence mappings."""

    __tablename__ = "resume_versions"

    name: Mapped[str] = mapped_column(String(200), nullable=False)
    target_jd_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("job_descriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    content_markdown: Mapped[str] = mapped_column(Text, nullable=False, default="")
    structured_payload: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    match_score: Mapped[int | None] = mapped_column(Integer, nullable=True)


class InterviewQuestionTable(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Deep-dive project interrogation and JD-gap interview questions."""

    __tablename__ = "interview_questions"

    resume_version_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("resume_versions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    category: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    question: Mapped[str] = mapped_column(Text, nullable=False)
    follow_up_chain: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    answer_outline: Mapped[str] = mapped_column(Text, nullable=False, default="")
    evidence_ids: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)


class LLMAuditLogTable(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Audit trail for every LLM call to track privacy posture and token cost."""

    __tablename__ = "llm_audit_logs"

    task_name: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    tier: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    provider: Mapped[str] = mapped_column(String(64), nullable=False)
    model: Mapped[str] = mapped_column(String(128), nullable=False)
    sanitized_approved: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    prompt_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class DiscoverySessionTable(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Persisted multi-repository interactive codebase discovery agent sessions."""

    __tablename__ = "discovery_sessions"

    title: Mapped[str] = mapped_column(String(200), nullable=False)
    repo_paths: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    author_filter: Mapped[str | None] = mapped_column(String(200), nullable=True)
    target_jd_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("job_descriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    privacy_mode: Mapped[str] = mapped_column(String(32), nullable=False, default="cloud_direct")
    llm_provider: Mapped[CloudProviderName | None] = mapped_column(String(32), nullable=True)
    llm_model: Mapped[str | None] = mapped_column(String(120), nullable=True)
    reasoning_effort: Mapped[ReasoningEffort | None] = mapped_column(String(32), nullable=True)
    auto_approve_commands: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="idle")
    messages: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    draft_cards: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    pending_approval: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
