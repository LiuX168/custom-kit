# custom-kit

[简体中文](README.md) · [User guide](docs/user-guide.md) · [Architecture](docs/architecture.md)

**A local-first, privacy-first AI career workbench for engineers who want to show what they shipped.**

Compare job descriptions (JDs), trace your contributions across local repositories, and use the same evidence to tailor a resume and practice interviews.
Data lives in local SQLite by default. You can try the workflow without a model key.

## Core capabilities

### JD Inbox and Chrome JD Clipper

- Clip one job or pull a batch from the current Boss直聘 page. The clipper extracts city and salary, skips duplicates in batches, and filters likely outsourcing and staffing roles by default in batch mode.
- Filter by role and city to see skill frequencies and a seven-dimension engineering capability matrix. Use recurring requirements to prioritize your preparation.

### Multi-repo Code Discovery Agent

- Chat with a Python agent in [Discovery](http://localhost:5173/#discovery) to find implementations, tests, and commits across 1–10 local repositories.
- A read-only tool sandbox limits file access. Follow live tool traces over SSE and approve each allowlisted test command by default.
- Choose `cloud_direct`, `cloud_redacted`, or `local_only` per session. Send a draft to the Evidence Vault for review in one click.

### Evidence Vault and three-layer privacy firewall

1. Scan Git history by author or import text. Apply local redaction rules and custom aliases.
2. Check the facts and metrics, then choose `approved_sanitized` or keep the card `local_only`.
3. Resume requests include only allowlisted fields from approved cards. Raw metadata and source paths stay local.

### Resume V3 Studio

- Reuse a local Candidate Profile and tailor project descriptions to a JD. Checks trace evidence IDs and numbers back to approved facts to catch unsupported claims.
- The Style Exemplar Bank includes built-in guides and extracts writing patterns from text or restricted GitHub URLs with source validation and redaction.
- Review four alignment states (met, undersold, mislabeled, gap). Enable the optional Recruiter Reviewer for a second pass on the draft.
- Edit inline and inspect a sandboxed 1:1 A4 preview. All three single-column ATS themes (`classic`, `latex`, `modern`) support `standard` and `compact` density.
- Export HTML, Markdown, or an ATS-friendly PDF with selectable text.

### Interview Studio

Practice 3–5 layers of follow-up questions grounded in your resume. Evaluate mock answers against STAR and turn new facts from a retrospective into evidence for the next revision.

### Local and cloud model routing

Start with keyless `mock` providers or connect Ollama for local tasks. Configure DeepSeek and OpenAI side by side.
The OpenAI profile supports the 2026 Responses API (`/v1/responses`). Switch provider, model, and supported reasoning effort per request in the Web UI.

## Quick start

Clone [custom-kit](https://github.com/LiuX168/custom-kit) and choose one setup from the repository root.

### Docker Compose

```sh
docker compose up --build
```

Compose runs database migrations automatically. It does not mount host repositories by default. Run the API locally for direct access to your projects.

### Local development

Install Git, Python 3.12+, uv, Node.js 22.13+, and npm. The commands below work in Windows PowerShell 5.1+.
On macOS/Linux, replace `Set-Location` with `cd` and `npm.cmd` with `npm`.

Start the API in one terminal.

```powershell
Set-Location apps/api
uv sync --all-extras
uv run alembic upgrade head
uv run uvicorn custom_kit.main:app --reload --host 127.0.0.1 --port 8000
```

Start the Web UI in a second terminal from the repository root.

```powershell
Set-Location apps/web
npm.cmd ci
npm.cmd run dev
```

Open the [workbench](http://localhost:5173) or [API docs](http://127.0.0.1:8000/docs).
See the [user guide](docs/user-guide.md#4-cli-速查) for CLI examples covering scans, approvals, and exports.

### Chrome extension (optional)

```powershell
Set-Location apps/extension
npm.cmd ci
npm.cmd run build
```

Enable developer mode at `chrome://extensions/` and load `apps/extension/dist` as an unpacked extension.

## Configuration and privacy boundaries

To use real models, copy [.env.example](.env.example) to `.env` at the repository root, set the relevant values, and restart the service. Keep keys out of Git.
Strict mode limits sensitive requests by default. Resume evidence also requires human approval.

**Discovery has its own sharing controls.** New sessions default to `cloud_direct`, which can send raw tool output to a cloud model.
Prefer `local_only` for closed-source projects. Use `cloud_redacted` only when sharing redacted content is permitted. Rules can miss business details.
See the [configuration guide](docs/user-guide.md) for details.

## Offline evals and quality checks

From the repository root, run the synthetic mock suite for redaction, evidence traceability, JD coverage, and interview follow-ups.

```sh
cd apps/api
uv run python ../../evals/run_evals.py
```

With Make and dependencies for all three apps installed, run `make check-all` at the root for API checks, evals, and Web and extension tests and builds.
See the [eval guide](evals/README.md) for thresholds and reports.

## Repository layout and documentation

| Directory | Contents |
| --- | --- |
| [apps/api](apps/api/pyproject.toml) | FastAPI, CLI, pipelines, and migrations |
| [apps/web](apps/web/README.md) | React workbench and development setup |
| [apps/extension](apps/extension/README.md) | JD Clipper installation and permissions |
| [templates](templates/README.md) | A4 layout and export |
| [evals](evals/README.md) | Offline benchmarks and synthetic fixtures |
| [docs](docs/user-guide.md) | User guide, [architecture](docs/architecture.md), and [decision records](docs/adr/0001-local-first-modular-monolith.md) |
