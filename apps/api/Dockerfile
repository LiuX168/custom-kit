FROM python:3.12-slim

WORKDIR /app

COPY --from=ghcr.io/astral-sh/uv:0.8.13 /uv /usr/local/bin/uv

COPY pyproject.toml alembic.ini ./
COPY alembic ./alembic
COPY src ./src

RUN uv sync --no-dev

EXPOSE 8000

CMD ["sh", "-c", "uv run alembic upgrade head && uv run uvicorn custom_kit.main:app --host 0.0.0.0 --port 8000"]
