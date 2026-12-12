"""Shared reading order and raw display text for single-column resume exports."""

from collections.abc import Iterator, Sequence
from typing import NamedTuple

from custom_kit.domain.models import Language
from custom_kit.domain.resume import ResumeProject, StructuredResumePayload


class ResumeEntry(NamedTuple):
    title: str = ""
    details: str = ""
    period_location: str = ""
    context: str = ""
    tech_stack: Sequence[str] = ()
    summary: str = ""
    is_project: bool = False
    bullets: Sequence[str] = ()


def join_details(*parts: str) -> str:
    return " · ".join(part for part in parts if part)


def _project_context(project: ResumeProject, lang: Language) -> str:
    # The local V2 draft used a short list of technologies as its context.
    names = project.role_or_context.split("、" if lang == "zh" else ", ")
    return "" if all(name in project.tech_stack for name in names) else project.role_or_context


def skill_rows(payload: StructuredResumePayload, lang: Language) -> list[tuple[str, str]]:
    """Keep the verified groups, with a flat row for older versions."""
    separator = "、" if lang == "zh" else ", "
    rows = [
        (group.category, separator.join(group.skills))
        for group in payload.skill_groups
        if group.skills
    ]
    return rows or ([("", separator.join(payload.skills))] if payload.skills else [])


def experience_sections(
    payload: StructuredResumePayload, lang: Language
) -> Iterator[tuple[str, list[ResumeEntry]]]:
    """Render projects once, preserving arbitrary section headings on older resumes."""
    zh = lang == "zh"
    if payload.work_experience:
        yield (
            "工作经历" if zh else "Work Experience",
            [
                ResumeEntry(
                    title=item.company,
                    details=item.role,
                    period_location=join_details(item.period, item.location),
                    summary=item.summary,
                )
                for item in payload.work_experience
            ],
        )
    if payload.projects:
        yield (
            "项目经历" if zh else "Projects",
            [
                ResumeEntry(
                    title=project.title,
                    context=_project_context(project, lang),
                    period_location=project.period,
                    tech_stack=project.tech_stack,
                    summary=project.summary,
                    is_project=True,
                    bullets=[bullet.text for bullet in project.bullets],
                )
                for project in payload.projects
            ],
        )
    else:
        for section in payload.sections:
            yield section.heading, [ResumeEntry(bullets=[b.text for b in section.bullets])]
    if payload.education:
        yield (
            "教育背景" if zh else "Education",
            [
                ResumeEntry(
                    title=item.school,
                    details=join_details(item.degree, item.major),
                    period_location=item.period,
                    bullets=item.highlights,
                )
                for item in payload.education
            ],
        )
