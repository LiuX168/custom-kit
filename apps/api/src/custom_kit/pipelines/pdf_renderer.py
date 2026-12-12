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

# The source tree lives under apps/api. Compose mounts templates directly under /app.
_API_ROOT = Path(__file__).resolve().parents[3]
_ROOT = _API_ROOT.parent.parent if _API_ROOT.parent.name == "apps" else _API_ROOT
_TEMPLATE = _ROOT / "templates" / "ats_single_column.html"
_FALLBACK = """<!doctype html>
<html lang="$lang"><head><meta charset="utf-8"><title>$candidate_name - $target_title</title>
<style>@page { size: A4; margin: 14mm 16mm; } body { font: 11pt/1.45 sans-serif; }</style>
</head><body><h1>$candidate_name</h1><p>$target_title</p>
$contact $summary $skills $sections</body></html>"""


def render_resume_html(
    payload: StructuredResumePayload, template_path: Path | None = None, *, lang: Language = "en"
) -> str:
    """Substitute only escaped text and locally constructed markup, in a single pass."""
    try:
        source = (template_path or _TEMPLATE).read_text(encoding="utf-8")
    except FileNotFoundError:
        source = _FALLBACK
    sections = []
    for section in payload.sections:
        bullets = "".join(f"<li>{escape(bullet.text)}</li>" for bullet in section.bullets)
        sections.append(f"<section><h2>{escape(section.heading)}</h2><ul>{bullets}</ul></section>")
    skills_heading = "核心技能" if lang == "zh" else "Skills"
    skills = ("、" if lang == "zh" else ", ").join(payload.skills)
    return Template(source).substitute(
        lang="zh-CN" if lang == "zh" else "en",
        candidate_name=escape(payload.candidate_name),
        target_title=escape(payload.target_title),
        contact=f'<p class="contact">{escape(payload.contact_line)}</p>'
        if payload.contact_line
        else "",
        summary=f'<p class="summary">{escape(payload.summary)}</p>' if payload.summary else "",
        skills=f"<h2>{skills_heading}</h2><p>{escape(skills)}</p>" if skills else "",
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
