"""FastAPI router registration."""

from fastapi import APIRouter

from custom_kit.routers import evidence, health, jds, privacy

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health.router, tags=["system"])
api_router.include_router(jds.router, prefix="/jds", tags=["job-descriptions"])
api_router.include_router(privacy.router, prefix="/privacy", tags=["privacy"])
api_router.include_router(evidence.router, prefix="/evidence", tags=["evidence"])
