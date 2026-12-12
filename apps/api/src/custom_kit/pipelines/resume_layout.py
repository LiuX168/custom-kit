"""Shared reading order and raw display text for single-column resume exports."""

from collections.abc import Iterator, Sequence
from typing import NamedTuple

from custom_kit.domain.models import Language
from custom_kit.domain.resume import StructuredResumePayload


class ResumeEntry(NamedTuple):
    title: str = ""
    details: str = ""
    summary: str = ""
    bullets: Sequence[str] = ()


def join_details(*parts: str) -> str:
    return " · ".join(part for part in parts if part)


def skill_rows(payload: StructuredResumePayload, lang: Language) -> list[tuple[str, str]]:
    """Keep the verified groups, with a flat row for older versions."""
    separator = "、" if lang == "zh" else ", "
    colon = "：" if lang == "zh" else ": "
    rows = [
        (group.category + colon if group.category else "", separator.join(group.skills))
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
                    details=join_details(item.role, item.period, item.location),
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
                    details=join_details(project.role_or_context, project.period),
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
                    details=join_details(item.degree, item.major, item.period),
                    bullets=item.highlights,
                )
                for item in payload.education
            ],
        )
