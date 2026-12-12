"""FastAPI application factory, lifecycle hooks, and centralized exception handlers."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from custom_kit import __version__
from custom_kit.core.config import Settings, get_settings
from custom_kit.core.exceptions import CustomKitError
from custom_kit.core.logging import configure_logging
from custom_kit.routers import api_router


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Application startup and shutdown hook."""
    settings = get_settings()
    configure_logging(settings.log_level)
    yield


def create_app(settings: Settings | None = None) -> FastAPI:
    """Construct and configure the FastAPI application."""
    cfg = settings or get_settings()
    configure_logging(cfg.log_level)

    app = FastAPI(
        title=f"{cfg.app_name} API",
        version=__version__,
        description="Local-first, privacy-first career engineering copilot API.",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(CustomKitError)
    async def handle_custom_kit_error(
        _request: Request,
        exc: CustomKitError,
    ) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error_code": exc.error_code, "detail": exc.message},
        )

    app.include_router(api_router)
    return app


app = create_app()
