from datetime import timedelta
from typing import Optional

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.exceptions import AuthorizationError, ConflictError, NotFoundError
from app.core.security import (
    compute_device_ble_beacon_id,
    ensure_utc,
    generate_device_public_id,
    utc_now,
)
from app.models.device import Device
from app.repositories.device_repository import DeviceRepository
from app.repositories.security_repository import SecurityRepository
from app.schemas.device import (
    DeviceBindKeyRequest,
    DeviceEnrollRequest,
    DevicePermissionsPayload,
    DeviceResponse,
    DeviceSmsLocateConfigRequest,
    LocationSnapshotResponse,
)
from app.services.geocoding_service import get_cached_address
from app.services.notification_service import NotificationService


def compute_location_freshness(device_ts, *, device_online: bool) -> tuple[str, bool, bool]:
    settings = get_settings()
    ts = ensure_utc(device_ts)
    age = utc_now() - ts
    if device_online and age <= timedelta(minutes=settings.location_live_minutes):
        return "LIVE", False, True
    if age <= timedelta(minutes=settings.location_stale_minutes):
        return "RECENT", False, False
    return "STALE", True, False


def is_device_online(device: Device) -> bool:
    if device.status != "active" or device.last_seen_at is None:
        return False
    return (utc_now() - ensure_utc(device.last_seen_at)) <= timedelta(minutes=5)


def serialize_location_snapshot(device: Device, loc) -> Optional[LocationSnapshotResponse]:
    if loc is None:
        return None
    online = is_device_online(device)
    freshness, is_stale, is_live = compute_location_freshness(loc.device_timestamp, device_online=online)
    return LocationSnapshotResponse(
        device_id=device.device_id,
        latitude=loc.latitude,
        longitude=loc.longitude,
        accuracy_meters=loc.accuracy_meters,
        device_timestamp=ensure_utc(loc.device_timestamp),
        server_received_at=ensure_utc(loc.server_received_at),
        source=loc.source,
        address_label=get_cached_address(loc.latitude, loc.longitude),
        provenance_trust=loc.provenance_trust,
        signature_verified=loc.signature_verified,
        freshness=freshness,
        is_stale=is_stale,
        is_live=is_live,
        device_online=online,
    )


def serialize_device(device: Device) -> DeviceResponse:
    online = is_device_online(device)
    return DeviceResponse(
        id=device.id,
        owner_id=device.owner_id,
        device_id=device.device_id,
        device_name=device.display_name,
        platform=device.platform,
        model=device.model,
        os_version=device.os_version,
        enrolled_at=ensure_utc(device.enrolled_at),
        last_seen_at=ensure_utc(device.last_seen_at) if device.last_seen_at else None,
        last_location_at=ensure_utc(device.last_location_at) if device.last_location_at else None,
        status=device.status,
        online=online,
        lost_mode_enabled=device.lost_mode_enabled,
        lost_mode_message=device.lost_mode_message,
        location_permitted=device.location_permitted,
        battery_permitted=device.battery_permitted,
        battery_level=device.last_battery_level if device.battery_permitted else None,
        last_location=serialize_location_snapshot(device, device.latest_location),
        ble_beacon_id=compute_device_ble_beacon_id(device.device_id),
        offline_sms_contact_phone=device.offline_sms_contact_phone,
        offline_sms_keyword=device.offline_sms_keyword or "UMRN LOCATE",
        created_at=ensure_utc(device.created_at),
        updated_at=ensure_utc(device.updated_at),
    )


class DeviceService:
    def __init__(self, db: Session):
        self.db = db
        self.repo = DeviceRepository(db)
        self.security = SecurityRepository(db)
        self.notifications = NotificationService(db)

    def enroll_device(self, *, owner_id: str, req: DeviceEnrollRequest) -> DeviceResponse:
        duplicate = self.repo.get_by_public_key_and_owner(owner_id, req.public_key)
        if duplicate is not None:
            raise ConflictError(
                "A device with this public key credential is already enrolled.",
                code="DUPLICATE_DEVICE_CREDENTIAL",
            )

        device = self.repo.create_device(
            owner_id=owner_id,
            device_id=generate_device_public_id(),
            display_name=req.device_name,
            platform=req.platform,
            model=req.model,
            os_version=req.os_version,
            public_key=req.public_key,
            key_algorithm=req.key_algorithm,
            location_permitted=req.permissions.location_granted,
            battery_permitted=req.permissions.battery_permitted,
        )

        self.notifications.notify_user(
            user_id=owner_id,
            device_id=device.device_id,
            event_type="DEVICE_ENROLLED",
            severity="info",
            title=f"New smartphone enrolled: {device.display_name}",
            body="Zero-IMEI cryptographic identity registered with UMRN.",
        )
        self.security.add_audit_log(
            actor_id=owner_id,
            actor_type="user",
            action="DEVICE_ENROLL",
            resource=f"device:{device.device_id}",
            outcome="success",
        )
        self.db.commit()
        return serialize_device(device)

    def list_owned_devices(self, owner_id: str) -> list[DeviceResponse]:
        devices = self.repo.list_by_owner(owner_id)
        return [serialize_device(d) for d in devices]

    def get_owned_device_entity(self, *, owner_id: str, device_id: str) -> Device:
        device = self.repo.get_by_device_id(device_id)
        if device is None:
            raise NotFoundError("Device not found.", code="DEVICE_NOT_FOUND")
        if device.owner_id != owner_id:
            self.security.add_audit_log(
                actor_id=owner_id,
                actor_type="user",
                action="DEVICE_ACCESS_DENIED",
                resource=f"device:{device_id}",
                outcome="denied",
            )
            self.db.commit()
            raise AuthorizationError("You are not authorized to access this device.", code="DEVICE_FORBIDDEN")
        return device

    def get_owned_device(self, *, owner_id: str, device_id: str) -> DeviceResponse:
        device = self.get_owned_device_entity(owner_id=owner_id, device_id=device_id)
        return serialize_device(device)

    def remove_owned_device(self, *, owner_id: str, device_id: str) -> None:
        device = self.get_owned_device_entity(owner_id=owner_id, device_id=device_id)
        self.repo.remove_device(device)
        self.security.add_security_event(
            user_id=owner_id,
            device_id=device_id,
            event_type="DEVICE_CREDENTIAL_REVOKED",
            severity="warning",
            title=f"Device removed & credentials revoked: {device.display_name}",
            description="Device unlinked from account and cryptographic credentials deactivated.",
        )
        self.security.add_audit_log(
            actor_id=owner_id,
            actor_type="user",
            action="DEVICE_REMOVE",
            resource=f"device:{device_id}",
            outcome="success",
        )
        self.db.commit()

    def update_permissions(
        self,
        *,
        owner_id: str,
        device_id: str,
        req: DevicePermissionsPayload,
    ) -> DeviceResponse:
        device = self.get_owned_device_entity(owner_id=owner_id, device_id=device_id)
        device.location_permitted = req.location_granted
        device.battery_permitted = req.battery_permitted
        device.updated_at = utc_now()
        self.security.add_audit_log(
            actor_id=owner_id,
            actor_type="user",
            action="DEVICE_PERMISSIONS_UPDATED",
            resource=f"device:{device_id}",
            outcome="success",
            details_safe=f"location_permitted={req.location_granted}",
        )
        self.db.commit()
        return serialize_device(device)

    def record_heartbeat(self, *, owner_id: str, device_id: str) -> DeviceResponse:
        device = self.get_owned_device_entity(owner_id=owner_id, device_id=device_id)
        now = utc_now()
        device.last_seen_at = now
        device.updated_at = now
        self.db.commit()
        return serialize_device(device)

    def bind_device_key(self, *, owner_id: str, device_id: str, req: DeviceBindKeyRequest) -> DeviceResponse:
        device = self.get_owned_device_entity(owner_id=owner_id, device_id=device_id)
        self.repo.bind_new_credential(
            device,
            public_key=req.public_key,
            key_algorithm=req.key_algorithm,
            location_granted=req.location_granted,
        )
        self.security.add_security_event(
            user_id=owner_id,
            device_id=device.device_id,
            event_type="DEVICE_KEY_REBOUND",
            severity="info",
            title=f"Live tracking linked to {device.display_name}",
            description="Device public key re-bound from active app installation.",
        )
        self.security.add_audit_log(
            actor_id=owner_id,
            actor_type="user",
            action="DEVICE_BIND_KEY",
            resource=f"device:{device.device_id}",
            outcome="success",
        )
        self.db.commit()
        return serialize_device(device)

    def update_sms_locate_config(
        self,
        *,
        owner_id: str,
        device_id: str,
        req: DeviceSmsLocateConfigRequest,
    ) -> DeviceResponse:
        device = self.get_owned_device_entity(owner_id=owner_id, device_id=device_id)
        device.offline_sms_contact_phone = req.trusted_phone
        device.offline_sms_keyword = req.keyword
        device.updated_at = utc_now()
        masked = f"***{req.trusted_phone[-4:]}" if req.trusted_phone else "cleared"
        self.security.add_audit_log(
            actor_id=owner_id,
            actor_type="user",
            action="DEVICE_SMS_LOCATE_CONFIGURED",
            resource=f"device:{device.device_id}",
            outcome="success",
            details_safe=f"trusted_phone={masked}",
        )
        if req.trusted_phone:
            self.notifications.notify_user(
                user_id=owner_id,
                device_id=device.device_id,
                event_type="SMS_LOCATE_CONFIGURED",
                severity="info",
                title=f"Offline SMS Locate ready for {device.display_name}",
                body=f"Trusted contact ending {req.trusted_phone[-4:]} can request GPS via SMS ({req.keyword}).",
            )
        self.db.commit()
        return serialize_device(device)
