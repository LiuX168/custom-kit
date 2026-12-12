"""FastAPI router registration."""

from fastapi import APIRouter

from custom_kit.routers import discovery, evidence, health, interviews, jds, privacy, resumes

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health.router, tags=["system"])
api_router.include_router(jds.router, prefix="/jds", tags=["job-descriptions"])
api_router.include_router(privacy.router, prefix="/privacy", tags=["privacy"])
api_router.include_router(evidence.router, prefix="/evidence", tags=["evidence"])
api_router.include_router(discovery.router, prefix="/discovery", tags=["discovery"])
api_router.include_router(resumes.router, prefix="/resumes", tags=["resumes"])
api_router.include_router(interviews.router, prefix="/interviews", tags=["interviews"])
