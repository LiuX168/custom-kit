.PHONY: setup dev test lint typecheck migrate check eval check-all
.PHONY: web-setup web-dev web-test web-build ext-setup ext-test ext-build

setup:
	cd apps/api && uv sync --all-extras

migrate:
	cd apps/api && uv run alembic upgrade head

dev:
	cd apps/api && uv run uvicorn custom_kit.main:app --reload --host 127.0.0.1 --port 8000

lint:
	cd apps/api && uv run ruff check . && uv run ruff format --check .

typecheck:
	cd apps/api && uv run mypy src tests

test:
	cd apps/api && uv run pytest

check: lint typecheck test

eval:
	cd apps/api && uv run python ../../evals/run_evals.py

web-setup:
	cd apps/web && npm ci

web-dev:
	cd apps/web && npm run dev

web-test:
	cd apps/web && npm run typecheck && npm run test

web-build:
	cd apps/web && npm run build

ext-setup:
	cd apps/extension && npm ci

ext-test:
	cd apps/extension && npm run typecheck && npm run test

ext-build:
	cd apps/extension && npm run build

check-all: check eval web-test web-build ext-test ext-build
