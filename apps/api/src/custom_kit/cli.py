"""Developer & user CLI entry point powered by Typer + Rich."""

import json

import typer
from rich.console import Console
from rich.panel import Panel

from custom_kit import __version__
from custom_kit.core.config import get_settings
from custom_kit.infrastructure.db.session import get_db_manager
from custom_kit.services.health import build_system_status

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


if __name__ == "__main__":
    app()
