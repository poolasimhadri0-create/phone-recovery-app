from fastapi import APIRouter

from app.api.v1.endpoints import assistant, auth, devices, locations, notifications, recovery, security

api_v1_router = APIRouter()
api_v1_router.include_router(auth.router)
api_v1_router.include_router(devices.router)
api_v1_router.include_router(locations.router)
api_v1_router.include_router(locations.saved_places_router)
api_v1_router.include_router(recovery.router)
api_v1_router.include_router(assistant.router)
api_v1_router.include_router(notifications.router)
api_v1_router.include_router(security.security_router)
api_v1_router.include_router(security.discovery_router)
api_v1_router.include_router(security.privacy_router)
api_v1_router.include_router(security.app_router)
