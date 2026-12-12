"""Single-column, offline HTML and local browser printing."""

import os
import shutil
import subprocess
import tempfile
from html import escape
from pathlib import Path
from string import Template

from custom_kit.core.exceptions import PDFRenderError
from custom_kit.domain.models import Language
from custom_kit.domain.resume import StructuredResumePayload
from custom_kit.pipelines.resume_layout import (
    ResumeEntry,
    experience_sections,
    join_details,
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
<style>@page { size: A4; margin: 14mm 16mm; }
body { font: 10.5pt/1.45 Arial, Helvetica, "Microsoft YaHei", "PingFang SC", sans-serif; }
h2 { border-bottom: 1px solid; } h2, h3 { break-after: avoid; }
header, article, li { break-inside: avoid; }</style>
</head><body><header><h1>$candidate_name</h1><p>$target_title</p>$contact</header>
$summary $skills $sections</body></html>"""


def _entry_html(entry: ResumeEntry) -> str:
    parts = ["<article>"]
    if entry.title or entry.details:
        details = f" <span>· {escape(entry.details)}</span>" if entry.details else ""
        parts.append(f"<h3>{escape(entry.title)}{details}</h3>")
    if entry.summary:
        parts.append(f"<p>{escape(entry.summary)}</p>")
    if entry.bullets:
        items = "".join(f"<li>{escape(line)}</li>" for line in entry.bullets)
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
) -> str:
    """Substitute only escaped text and locally constructed markup, in a single pass."""
    try:
        source = (template_path or _TEMPLATE).read_text(encoding="utf-8")
    except FileNotFoundError:
        source = _FALLBACK
    lang = lang or payload.lang
    zh = lang == "zh"
    contact = join_details(payload.contact_line, payload.location)
    summary = f"<p>{escape(payload.summary)}</p>" if payload.summary else ""
    skills = "".join(
        f'<p class="skill"><strong>{escape(label)}</strong>{escape(value)}</p>'
        if label
        else f"<p>{escape(value)}</p>"
        for label, value in skill_rows(payload, lang)
    )
    sections = [
        _section_html(heading, "".join(_entry_html(entry) for entry in entries))
        for heading, entries in experience_sections(payload, lang)
    ]
    return Template(source).substitute(
        lang="zh-CN" if zh else "en",
        candidate_name=escape(payload.candidate_name),
        target_title=escape(payload.target_title),
        contact=f'<p class="contact">{escape(contact)}</p>' if contact else "",
        summary=_section_html("个人优势" if zh else "Summary", summary),
        skills=_section_html("核心技能" if zh else "Skills", skills),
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
            subprocess.run(
                [
                    str(browser),
                    "--headless=new",
                    "--disable-gpu",
                    "--no-pdf-header-footer",
                    "--disable-background-networking",
                    "--no-first-run",
                    f"--user-data-dir={root / 'profile'}",
                    f"--print-to-pdf={output}",
                    source.as_uri(),
                ],
                shell=False,
                timeout=30,
                check=True,
                capture_output=True,
            )
            data = output.read_bytes()
    except (OSError, subprocess.SubprocessError) as exc:
        raise PDFRenderError("The local browser could not print the resume.") from exc
    if not data.startswith(b"%PDF-"):
        raise PDFRenderError("The local browser did not produce a valid PDF.")
    return data
