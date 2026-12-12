"""Offline regression gates for privacy, resume grounding and pipeline quality."""

import argparse
import asyncio
import json
from datetime import UTC, datetime
from pathlib import Path

from pydantic import BaseModel, Field, TypeAdapter

from custom_kit.domain.evidence import EvidenceRead
from custom_kit.domain.llm import LLMRequest, LLMResponse
from custom_kit.domain.models import EvidenceCard, ResumeBullet
from custom_kit.domain.privacy import RedactionRuleInput
from custom_kit.domain.resume import ResumeSection, StructuredResumePayload
from custom_kit.infrastructure.llm.mock import MockLLMProvider
from custom_kit.infrastructure.llm.router import HybridLLMRouter
from custom_kit.pipelines.interview_engine import generate_interview_questions
from custom_kit.pipelines.jd_analyzer import extract_jd_signals
from custom_kit.pipelines.privacy import redact_text
from custom_kit.pipelines.resume_engine import (
    diagnose_fit,
    generate_tailored_resume,
    validate_resume_traceability,
)

FIXTURES = Path(__file__).resolve().parent / "fixtures"


class PrivacyCase(BaseModel):
    id: str
    input: str
    custom_aliases: dict[str, str] = Field(default_factory=dict)
    forbidden_substrings: list[str] = Field(default_factory=list)


class GroundingCase(BaseModel):
    id: str
    bullet: ResumeBullet
    expected_violation: str | None


class GroundingSuite(BaseModel):
    evidence: list[EvidenceCard]
    cases: list[GroundingCase]


class Scenario(BaseModel):
    id: str
    role: str
    jd: str
    skills: list[str] = Field(min_length=1)
    min_coverage_pct: int = Field(ge=1, le=100)
    evidence: list[EvidenceCard] = Field(min_length=1)


class EvalResult(BaseModel):
    name: str
    metrics: dict[str, int | float]
    failures: list[str]

    @property
    def passed(self) -> bool:
        return not self.failures


def _cards(evidence: list[EvidenceCard]) -> list[EvidenceRead]:
    # Fixtures only need the facts, not database timestamps or local metadata.
    timestamp = datetime(2026, 1, 1, tzinfo=UTC)
    return [
        EvidenceRead(
            **card.model_dump(), raw_local_metadata={}, created_at=timestamp, updated_at=timestamp
        )
        for card in evidence
    ]


def _percent(count: int, total: int) -> float:
    return round(100 * count / total, 2) if total else 0.0


def run_privacy_eval() -> EvalResult:
    loader = TypeAdapter(list[PrivacyCase])
    sensitive = loader.validate_json((FIXTURES / "sample_privacy_cases.json").read_bytes())
    benign = loader.validate_json((FIXTURES / "privacy_benign_cases.json").read_bytes())
    failures = []
    redacted = total = 0
    for case in sensitive:
        rules = [
            RedactionRuleInput(pattern=k, replacement=v) for k, v in case.custom_aliases.items()
        ]
        result = redact_text(case.input, rules).redacted_text
        forbidden = set(case.forbidden_substrings).union(case.custom_aliases)
        hits = sum(value in case.input and value not in result for value in forbidden)
        total += len(forbidden)
        redacted += hits
        if not forbidden or hits != len(forbidden):
            failures.append(case.id)
    flagged = [case.id for case in benign if redact_text(case.input).redacted_text != case.input]
    failures.extend(flagged)
    if not sensitive or not benign:
        failures.append("Missing sensitive or benign cases")
    return EvalResult(
        name="privacy",
        metrics={
            "redacted_pct": _percent(redacted, total),
            "false_positive_pct": _percent(len(flagged), len(benign)),
        },
        failures=failures,
    )


def _violations(bullet: ResumeBullet, cards: list[EvidenceRead]) -> list[str]:
    payload = StructuredResumePayload(
        target_title="Engineer",
        summary="",
        sections=[ResumeSection(heading="Projects", bullets=[bullet])],
    )
    return validate_resume_traceability(payload, cards)


def run_grounding_eval() -> EvalResult:
    suite = GroundingSuite.model_validate_json(
        (FIXTURES / "anti_hallucination_cases.json").read_bytes()
    )
    cards = _cards(suite.evidence)
    failures = []
    detected = invalid = false_alarms = grounded = 0
    for case in suite.cases:
        errors = _violations(case.bullet, cards)
        expected = case.expected_violation
        if expected is None:
            grounded += 1
            if errors:
                false_alarms += 1
                failures.append(case.id)
        else:
            invalid += 1
            if any(expected in error for error in errors):
                detected += 1
            else:
                failures.append(case.id)
    if not grounded or not invalid:
        failures.append("Missing grounded or invalid cases")
    return EvalResult(
        name="anti_hallucination",
        metrics={
            "detection_pct": _percent(detected, invalid),
            "false_alarm_pct": _percent(false_alarms, grounded),
        },
        failures=failures,
    )


async def run_benchmark(case: Scenario) -> EvalResult:
    tokens: dict[str, int] = {}

    def audit(request: LLMRequest, response: LLMResponse) -> None:
        tokens[request.task_name] = tokens.get(request.task_name, 0) + response.usage.total_tokens

    mock = MockLLMProvider()
    router = HybridLLMRouter(local_provider=mock, cloud_provider=mock, audit_hook=audit)
    cards = _cards(case.evidence)
    skills = extract_jd_signals(case.jd).skills
    fit = diagnose_fit(skills, case.role, cards)
    resume, markdown, score = await generate_tailored_resume(
        target_title=case.role, target_skills=skills, approved_evidence=cards, router=router
    )
    bullets = [bullet for section in resume.sections for bullet in section.bullets]
    violations = validate_resume_traceability(resume, cards)
    traced = len(bullets)
    if violations:
        traced = sum(not _violations(bullet, cards) for bullet in bullets)
    questions = await generate_interview_questions(
        resume_payload=resume, approved_evidence=cards, router=router
    )
    depths = [len(question.follow_up_chain) for question in questions]
    targets = set(case.skills)
    covered = targets.intersection(fit.matched_skills, extract_jd_signals(markdown).skills)
    failures = []
    if set(skills) != targets:
        failures.append("JD extraction")
    if score != fit.match_score or 100 * len(covered) < case.min_coverage_pct * len(targets):
        failures.append(f"JD coverage below {case.min_coverage_pct}% or inconsistent fit")
    if not bullets or violations:
        failures.append("Bullet traceability")
    if not depths or not all(3 <= depth <= 5 for depth in depths):
        failures.append("Follow-up depth")
    if any(tokens.get(task, 0) <= 0 for task in ("resume_tailor", "interview_generate")):
        failures.append("Missing mock token usage")
    return EvalResult(
        name=f"jd_resume/{case.id}",
        metrics={
            "coverage_pct": _percent(len(covered), len(targets)),
            "traceability_pct": _percent(traced, len(bullets)),
            "min_depth": min(depths, default=0),
            "max_depth": max(depths, default=0),
            "mock_tokens": sum(tokens.values()),
        },
        failures=failures,
    )


async def run_all_evals() -> list[EvalResult]:
    scenarios = TypeAdapter(list[Scenario]).validate_json(
        (FIXTURES / "jd_resume_benchmark.json").read_bytes()
    )
    results = [run_privacy_eval(), run_grounding_eval()]
    if not scenarios:
        results.append(EvalResult(name="jd_resume", metrics={}, failures=["Missing JD scenarios"]))
    for scenario in scenarios:
        results.append(await run_benchmark(scenario))
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json-out", type=Path, help="Write the gate results and metrics as JSON")
    args = parser.parse_args()
    results = asyncio.run(run_all_evals())
    passed = all(row.passed for row in results)
    print(f"{'Gate':<6}{'Suite':<24}Metrics")
    for row in results:
        metrics = "  ".join(
            f"{key.removesuffix('_pct').replace('_', ' ')} {value:g}"
            f"{'%' if key.endswith('_pct') else ''}"
            for key, value in row.metrics.items()
        )
        print(f"{'PASS' if row.passed else 'FAIL':<6}{row.name:<24}{metrics}")
        if row.failures:
            print("      " + ", ".join(row.failures))
    if args.json_out:
        report = {
            "passed": passed,
            "results": [{**row.model_dump(), "passed": row.passed} for row in results],
        }
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
