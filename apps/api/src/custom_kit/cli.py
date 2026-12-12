"""Developer & user CLI entry point powered by Typer + Rich."""

import asyncio
import json
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import typer
from pydantic import ValidationError
from rich.console import Console
from rich.panel import Panel
from sqlalchemy.orm import Session

from custom_kit import __version__
from custom_kit.core.config import get_settings
from custom_kit.core.exceptions import CustomKitError
from custom_kit.domain.evidence import EvidenceApprovalUpdate, GitScanRequest
from custom_kit.domain.models import PrivacyApprovalStatus
from custom_kit.domain.privacy import RedactionPreviewRequest
from custom_kit.domain.resume import ResumeGenerateRequest
from custom_kit.infrastructure.db.session import get_db_manager
from custom_kit.services.evidence import EvidenceService
from custom_kit.services.health import build_system_status
from custom_kit.services.privacy import PrivacyService
from custom_kit.services.resume import ResumeService

app = typer.Typer(
    name="custom-kit",
    help="Local-first, privacy-first career engineering copilot CLI.",
    no_args_is_help=True,
)
console = Console()


@app.command()
def version() -> None:
    """Print the installed custom-kit version."""
    console.print(f"custom-kit v{__version__}")


@app.command()
def doctor() -> None:
    """Inspect local database health, privacy firewall policy, and LLM routing configuration."""
    settings = get_settings()
    db_manager = get_db_manager()
    session_gen = db_manager.get_session()
    session = next(session_gen)
    try:
        status_payload = build_system_status(settings=settings, session=session)
    finally:
        session_gen.close()

    formatted = json.dumps(status_payload, indent=2, ensure_ascii=False)
    console.print(Panel(formatted, title="custom-kit doctor", border_style="cyan"))


@contextmanager
def _session() -> Iterator[Session]:
    try:
        with get_db_manager().session_factory() as session:
            yield session
    except (CustomKitError, ValidationError, OSError) as exc:
        typer.echo(f"Error: {exc}", err=True)
        raise typer.Exit(code=1) from exc


@app.command()
def privacy_preview(text: str) -> None:
    """Preview redaction using local privacy rules."""
    with _session() as session:
        result = PrivacyService(session).preview_redaction(RedactionPreviewRequest(text=text))
        typer.echo(result.redacted_text)


@app.command()
def scan_git(repo_path: Path, author: str | None = typer.Option(None, "--author")) -> None:
    """Scan a local repository and show the evidence awaiting review."""
    with _session() as session:
        request = GitScanRequest(repo_path=str(repo_path), author_filter=author)
        result = EvidenceService(session).scan_git_repo(request)
        typer.echo(
            result.evidence.model_dump_json(exclude={"raw_local_metadata", "source_ref"}, indent=2)
        )


@app.command()
def approve_evidence(
    evidence_id: str,
    status: PrivacyApprovalStatus = typer.Option(
        PrivacyApprovalStatus.APPROVED_SANITIZED, "--status"
    ),
) -> None:
    """Record a privacy decision after reviewing the evidence."""
    with _session() as session:
        decision = EvidenceApprovalUpdate(privacy_status=status)
        card = EvidenceService(session).update_approval(evidence_id, decision)
        typer.echo(f"{card.id} {card.privacy_status.value}")


@app.command()
def tailor_resume(
    name: str = typer.Option(..., "--name"),
    jd_id: str | None = typer.Option(None, "--jd-id"),
    no_llm: bool = typer.Option(False, "--no-llm"),
    out_html: Path | None = typer.Option(None, "--out-html"),
    out_pdf: Path | None = typer.Option(None, "--out-pdf"),
) -> None:
    """Generate a saved resume from approved cards and optionally export it."""
    with _session() as session:
        service = ResumeService(session)
        request = ResumeGenerateRequest(name=name, target_jd_id=jd_id, use_llm=not no_llm)
        resume = asyncio.run(service.generate_resume(request, settings=get_settings()))
        typer.echo(f"{resume.name} [{resume.id}]  Match: {resume.match_score}%")
        if out_html is not None:
            out_html.write_bytes(service.export_resume(resume.id, format="html"))
            typer.echo(str(out_html))
        if out_pdf is not None:
            out_pdf.write_bytes(service.export_resume(resume.id, format="pdf"))
            typer.echo(str(out_pdf))
        if out_html is None and out_pdf is None:
            typer.echo(resume.content_markdown)


if __name__ == "__main__":
    app()
