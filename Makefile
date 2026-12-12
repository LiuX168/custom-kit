.PHONY: setup dev test lint typecheck migrate check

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
