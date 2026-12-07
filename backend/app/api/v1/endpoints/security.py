from typing import Optional

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import rate_limiter
from app.dependencies.auth import AuthContext, get_current_auth
from app.repositories.security_repository import SecurityRepository
from app.repositories.user_repository import UserRepository
from app.schemas.assistant_security import OfflineDiscoveryIngestRequest, SecurityEventItem
from app.services.device_service import DeviceService
from app.services.discovery_service import DiscoveryService
from app.services.notification_service import NotificationService

security_router = APIRouter(prefix="/security", tags=["Security Events"])
discovery_router = APIRouter(prefix="/discovery", tags=["Offline Bluetooth Discovery (Extensible)"])
privacy_router = APIRouter(prefix="/privacy", tags=["Privacy & Data Protection"])
app_router = APIRouter(prefix="/app", tags=["App Release"])


@security_router.get("/events", response_model=list[SecurityEventItem])
def list_security_events(
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return NotificationService(db).list_security_events(auth.user.id)


class NotificationSettingsPayload(BaseModel):
    notifications_enabled: bool


@security_router.get("/notification-settings")
def get_notification_settings(
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return {"notifications_enabled": NotificationService(db).is_notifications_enabled(auth.user.id)}


@security_router.patch("/notification-settings")
def update_notification_settings(
    req: NotificationSettingsPayload,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    enabled = NotificationService(db).set_notifications_enabled(auth.user.id, req.notifications_enabled)
    db.commit()
    return {"notifications_enabled": enabled}


@discovery_router.post("/reports", status_code=status.HTTP_202_ACCEPTED)
def ingest_offline_discovery_report(
    req: OfflineDiscoveryIngestRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    rate_limiter.check_rate_limit(f"bt:{auth.user.id}", settings.rate_limit_discovery_per_minute)
    return DiscoveryService(db).ingest_report(reporter_user_id=auth.user.id, req=req)


@discovery_router.get("/devices/{device_id}")
def list_device_discovery_reports(
    device_id: str,
    ephemeral_identifier: Optional[str] = Query(default=None),
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return {
        "device_id": device_id,
        "reports": DiscoveryService(db).list_reports_for_owner(
            owner_id=auth.user.id,
            device_id=device_id,
            ephemeral_identifier=ephemeral_identifier,
        ),
    }


@privacy_router.get("/export")
def export_user_data(
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    devices = DeviceService(db).list_owned_devices(auth.user.id)
    events = NotificationService(db).list_security_events(auth.user.id)
    SecurityRepository(db).add_audit_log(
        actor_id=auth.user.id,
        actor_type="user",
        action="PRIVACY_DATA_EXPORT",
        resource=f"user:{auth.user.id}",
        outcome="success",
    )
    db.commit()


@app_router.get("/version")
def get_android_app_version():
    """Return latest published Android APK metadata so installed apps can prompt in-app updates."""
    settings = get_settings()
    return {
        "latest_version_code": settings.android_latest_version_code,
        "latest_version_name": settings.android_latest_version_name,
        "apk_url": settings.android_apk_url,
        "direct_release_apk_url": settings.android_direct_release_apk_url,
        "release_notes": settings.android_release_notes,
        "force_update": settings.android_force_update,
    }
    return {
        "user": {
            "id": auth.user.id,
            "phone_e164": auth.user.phone_e164,
            "created_at": auth.user.created_at,
        },
        "devices": [d.model_dump(mode="json") for d in devices],
        "security_events_count": len(events),
    }


@privacy_router.delete("/account", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    UserRepository(db).soft_delete_user(auth.user.id)
    SecurityRepository(db).add_audit_log(
        actor_id=auth.user.id,
        actor_type="user",
        action="PRIVACY_ACCOUNT_DELETE",
        resource=f"user:{auth.user.id}",
        outcome="success",
    )
    db.commit()


@app_router.get("/version")
def get_android_app_version():
    """Return latest published Android APK metadata so installed apps can prompt in-app updates."""
    settings = get_settings()
    return {
        "latest_version_code": settings.android_latest_version_code,
        "latest_version_name": settings.android_latest_version_name,
        "apk_url": settings.android_apk_url,
        "direct_release_apk_url": settings.android_direct_release_apk_url,
        "release_notes": settings.android_release_notes,
        "force_update": settings.android_force_update,
    }
