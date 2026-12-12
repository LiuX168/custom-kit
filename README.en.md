[中文](README.md) | English

# custom-kit

A local-first job search workbench for engineers. Collect job descriptions (JDs), review evidence from Git or text, then use it to identify skill gaps, tailor a resume and practice follow-up questions.

## Quick start

Start from the repository root with either Docker or local development. SQLite and mock models work without API keys. See [.env.example](.env.example) for optional settings in a root `.env` file.

### Docker Compose

```sh
docker compose up --build
```

Use Docker Compose 2.24+ for optional `env_file` support. Migrations run before API startup. SQLite persists in `./data/custom_kit.db`. Nginx proxies `/api/` to the API. To scan a host repository, mount it read-only into `api` and enter its container path. The image omits a browser. Export HTML or run the API locally for PDF output.

### Local development

Install Python 3.12+, uv, Git, Node.js 22.13+ and npm. Start each block at the repository root. Run the API and Web in separate terminals.

```sh
cd apps/api
uv sync --all-extras
uv run alembic upgrade head
uv run uvicorn custom_kit.main:app --reload --host 127.0.0.1 --port 8000
```

```sh
cd apps/web
npm ci
npm run dev -- --host 127.0.0.1
```

Both setups expose [Workbench](http://127.0.0.1:5173) · [Swagger UI](http://127.0.0.1:8000/docs) · [Health](http://127.0.0.1:8000/api/v1/health) · [System status](http://127.0.0.1:8000/api/v1/system/status)

### Chrome JD Clipper

```sh
cd apps/extension
npm ci
npm run build
```

Open `chrome://extensions/`, enable Developer mode, select **Load unpacked** and choose `apps/extension/dist`. On a job page, open the extension and review the text and source URL before saving to the local API.

### CLI

After local migration, run these commands from `apps/api`. Substitute your repository path and author.

```sh
uv run custom-kit doctor
uv run custom-kit privacy-preview "alice@example.com"
uv run custom-kit scan-git "/path/to/repo" --author "Alice"
```

Review the title, summary, stack and metrics. If safe to approve, replace `EVIDENCE_ID` with the returned `id`.

```sh
uv run custom-kit approve-evidence EVIDENCE_ID
uv run custom-kit tailor-resume --name "Backend" --no-llm --out-html resume.html
```

Add `--jd-id JD_ID` to target a job or `--out-pdf resume.pdf` to print a PDF. PDF export requires Chrome, Chromium or Edge on the API or CLI machine. Set `CK_PDF_BROWSER_PATH` in the process environment if needed.

## Privacy boundaries

Raw inputs and redaction previews reach the configured API. Use a trusted local service. Default strict routing blocks non-local providers for sensitive tasks. External reasoning models, when enabled, may receive redacted JDs and reviewed facts. Resume and interview generation use only `approved_sanitized` cards. The evidence allowlist excludes raw metadata and source paths.

## Evals and quality checks

Run the offline suite after installing API dependencies:

```sh
cd apps/api
uv run python ../../evals/run_evals.py
```

From the repository root, use Make to install dependencies and run backend checks, evals, and type checks, tests and builds for the Web and extension.

```sh
make setup web-setup ext-setup
make check-all
```

## Repository layout

```text
custom-kit/
├── apps/
│   ├── api/         FastAPI · SQLite · Alembic · CLI
│   ├── web/         React 19 · TypeScript · Vite · Tailwind CSS
│   └── extension/   Chrome Manifest V3 JD Clipper
├── evals/           Synthetic fixtures and offline evals
├── templates/       Single-column ATS resume template
├── docs/            Architecture and decision records
└── docker-compose.yml
```

[Web](apps/web/README.md) · [JD Clipper](apps/extension/README.md) · [AI Evals](evals/README.md) · [Templates](templates/README.md) · [Architecture](docs/architecture.md) · [ADR-0001](docs/adr/0001-local-first-modular-monolith.md) · [ADR-0002](docs/adr/0002-three-layer-privacy-firewall.md)

## Roadmap

- [x] **Milestone 0** — FastAPI, SQLite migrations, tiered model routing and CI
- [x] **Milestone 1** — Git attribution, redaction and approval, role fit, traceable resumes, HTML/PDF export and interview questions
- [x] **Milestone 2** — Web workbench, Chrome clipper, multi-JD skill matrix and resume versions
- [x] **Milestone 3** — Offline evals, multi-turn practice, retrospective evidence, bilingual docs and full-stack Compose
