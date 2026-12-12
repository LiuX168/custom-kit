"""FastAPI router registration."""

from fastapi import APIRouter

from custom_kit.routers import health, jds

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health.router, tags=["system"])
api_router.include_router(jds.router, prefix="/jds", tags=["job-descriptions"])
