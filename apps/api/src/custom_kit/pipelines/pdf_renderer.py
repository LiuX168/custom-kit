"""Single-column, offline HTML and local browser printing."""

import os
import re
import shutil
import subprocess
import tempfile
from html import escape
from pathlib import Path
from string import Template

from custom_kit.core.exceptions import PDFRenderError
from custom_kit.domain.models import Language
from custom_kit.domain.resume import ResumeDensity, ResumeTemplateName, StructuredResumePayload
from custom_kit.pipelines.resume_layout import (
    ResumeEntry,
    experience_sections,
    skill_rows,
)

# The source tree lives under apps/api. Compose mounts templates directly under /app.
_API_ROOT = Path(__file__).resolve().parents[3]
_ROOT = _API_ROOT.parent.parent if _API_ROOT.parent.name == "apps" else _API_ROOT
_TEMPLATE = _ROOT / "templates" / "ats_single_column.html"
_FALLBACK = """<!doctype html>
<html lang="$lang"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>$candidate_name - $target_title</title>
<style>@page { size: A4; margin: $page_margin; }
body { font: 10.3pt/1.45 Arial, Helvetica, "Microsoft YaHei", "PingFang SC", sans-serif; }
.d-compact { font-size: 9.6pt; }
.entry-heading { display: flex; justify-content: space-between; align-items: baseline; }
h2 { border-bottom: 1px solid; } h2, h3 { break-after: avoid; }
header, article, li { break-inside: avoid; }</style>
</head><body class="$theme_class $density_class">
<header><h1>$candidate_name</h1><p>$target_title</p>$contact</header>
$summary $skills $sections</body></html>"""


def render_inline_bold_html(text: str) -> str:
    """Only the renderer may insert tags, after escaping the complete text."""
    return re.sub(r"\*\*([^*\n]+?)\*\*", r"<strong>\1</strong>", escape(text))


def _entry_html(entry: ResumeEntry, template: ResumeTemplateName) -> str:
    parts = ["<article>"]
    if entry.title or entry.details or entry.period_location or entry.is_project:
        parts.append('<div class="entry-heading"><div>')
        if entry.title or entry.details:
            details = (
                f" <span>· {render_inline_bold_html(entry.details)}</span>" if entry.details else ""
            )
            parts.append(f"<h3>{render_inline_bold_html(entry.title)}{details}</h3>")
        if entry.context or entry.tech_stack:
            meta = [render_inline_bold_html(entry.context)] if entry.context else []
            for skill in entry.tech_stack:
                tag = f"[{skill}]" if template == "latex" else skill
                meta.append(f'<span class="tech">{escape(tag)}</span>')
            parts.append(f'<p class="project-meta">{" ".join(meta)}</p>')
        parts.append("</div>")
        if entry.period_location:
            parts.append(f'<p class="period">{escape(entry.period_location)}</p>')
        parts.append("</div>")
    if entry.summary:
        attr = ' class="background"' if entry.is_project else ""
        parts.append(f"<p{attr}>{render_inline_bold_html(entry.summary)}</p>")
    if entry.bullets:
        items = "".join(f"<li>{render_inline_bold_html(line)}</li>" for line in entry.bullets)
        parts.append(f"<ul>{items}</ul>")
    parts.append("</article>")
    return "".join(parts)


def _section_html(heading: str, body: str) -> str:
    return f"<section><h2>{escape(heading)}</h2>{body}</section>" if body else ""


def render_resume_html(
    payload: StructuredResumePayload,
    template_path: Path | None = None,
    *,
    lang: Language | None = None,
    template: ResumeTemplateName | None = None,
    density: ResumeDensity | None = None,
) -> str:
    """Substitute only escaped text and locally constructed markup, in a single pass."""
    try:
        source = (template_path or _TEMPLATE).read_text(encoding="utf-8")
    except FileNotFoundError:
        source = _FALLBACK
    lang = lang or payload.lang
    zh = lang == "zh"
    template = template or payload.template
    density = density or payload.density
    separator = " | " if template == "latex" else "<br>"
    contact = separator.join(escape(v) for v in (payload.contact_line, payload.location) if v)
    summary = f"<p>{render_inline_bold_html(payload.summary)}</p>" if payload.summary else ""
    skills = "".join(
        f'<p class="skill"><strong>{escape(label)}</strong><span>{escape(value)}</span></p>'
        if label
        else f"<p>{escape(value)}</p>"
        for label, value in skill_rows(payload, lang)
    )
    sections = [
        _section_html(heading, "".join(_entry_html(entry, template) for entry in entries))
        for heading, entries in experience_sections(payload, lang)
    ]
    return Template(source).substitute(
        lang="zh-CN" if zh else "en",
        theme_class=f"t-{escape(template)}",
        density_class=f"d-{escape(density)}",
        page_margin="10mm 13mm" if density == "compact" else "13mm 15mm",
        candidate_name=escape(payload.candidate_name),
        target_title=escape(payload.target_title),
        contact=f'<p class="contact">{contact}</p>' if contact else "",
        summary=_section_html("个人优势" if zh else "Summary", summary),
        skills=_section_html(
            "核心技能" if zh else "Skills",
            f'<div class="skill-grid">{skills}</div>' if skills else "",
        ),
        sections="\n".join(sections),
    )


def find_browser_executable() -> Path | None:
    """Prefer a configured binary, then PATH and common local installations."""
    override = os.environ.get("CK_PDF_BROWSER_PATH")
    if override and Path(override).is_file():
        return Path(override)
    for name in ("chrome", "google-chrome", "chromium", "msedge", "chromium-browser"):
        executable = shutil.which(name)
        if executable:
            return Path(executable)
    paths = [
        Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
        Path("/Applications/Chromium.app/Contents/MacOS/Chromium"),
        Path("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
        Path("/usr/bin/google-chrome"),
        Path("/usr/bin/chromium"),
        Path("/usr/bin/microsoft-edge"),
        Path("/opt/google/chrome/chrome"),
        Path("/snap/bin/chromium"),
    ]
    for root in (
        os.environ.get("PROGRAMFILES", r"C:\Program Files"),
        os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"),
        os.environ.get("LOCALAPPDATA"),
    ):
        if root:
            paths.extend(
                [
                    Path(root) / "Google/Chrome/Application/chrome.exe",
                    Path(root) / "Microsoft/Edge/Application/msedge.exe",
                    Path(root) / "Chromium/Application/chrome.exe",
                ]
            )
    return next((path for path in paths if path.is_file()), None)


def render_html_to_pdf(html_content: str, *, browser_path: Path | None = None) -> bytes:
    """Print with a temporary browser profile, separate from the user's active browser."""
    browser = browser_path or find_browser_executable()
    if browser is None:
        raise PDFRenderError("Install Chrome, Chromium or Edge, or set CK_PDF_BROWSER_PATH.")
    try:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "resume.html"
            output = root / "resume.pdf"
            source.write_text(html_content, encoding="utf-8")
            for attempt in range(2):
                profile = root / f"profile-{attempt}"
                try:
                    subprocess.run(
                        [
                            str(browser),
                            "--headless=new",
                            "--disable-gpu",
                            "--disable-dev-shm-usage",
                            "--disable-extensions",
                            "--disable-sync",
                            "--disable-component-update",
                            "--disable-crash-reporter",
                            "--no-default-browser-check",
                            "--no-pdf-header-footer",
                            "--disable-background-networking",
                            "--no-first-run",
                            f"--user-data-dir={profile}",
                            f"--print-to-pdf={output}",
                            source.as_uri(),
                        ],
                        shell=False,
                        timeout=30,
                        check=True,
                        capture_output=True,
                    )
                    break
                except subprocess.TimeoutExpired:
                    if attempt == 1:
                        raise
            data = output.read_bytes()
    except (OSError, subprocess.SubprocessError) as exc:
        raise PDFRenderError("The local browser could not print the resume.") from exc
    if not data.startswith(b"%PDF-"):
        raise PDFRenderError("The local browser did not produce a valid PDF.")
    return data
