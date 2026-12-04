import json
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.exceptions import AuthenticationError, ReplayAttackError, ValidationError
from app.core.rate_limit import rate_limiter
from app.core.security import ensure_utc, utc_now, verify_device_public_key_signature
from app.repositories.device_repository import DeviceRepository
from app.repositories.location_repository import LocationRepository
from app.repositories.security_repository import SecurityRepository
from app.schemas.device import LocationSnapshotResponse, NoLocationResponse
from app.schemas.location import LocationHistoryItem, LocationHistoryResponse, LocationIngestRequest
from app.services.device_service import (
    DeviceService,
    compute_location_freshness,
    is_device_online,
    serialize_location_snapshot,
)
from app.services.notification_service import NotificationService


class LocationService:
    def __init__(self, db: Session):
        self.db = db
        self.device_service = DeviceService(db)
        self.device_repo = DeviceRepository(db)
        self.location_repo = LocationRepository(db)
        self.security_repo = SecurityRepository(db)
        self.notifications = NotificationService(db)
        self.settings = get_settings()

    def ingest_location(
        self,
        *,
        owner_id: str,
        device_id: str,
        req: LocationIngestRequest,
    ) -> LocationSnapshotResponse:
        device = self.device_service.get_owned_device_entity(owner_id=owner_id, device_id=device_id)
        if not device.location_permitted:
            raise ValidationError(
                "Location permission is disabled for this device.",
                code="LOCATION_PERMISSION_DISABLED",
            )

        # Anti-replay nonce enforcement
        if not rate_limiter.check_and_store_nonce(f"loc:{device.device_id}", req.nonce, ttl_seconds=600):
            self.security_repo.add_security_event(
                user_id=owner_id,
                device_id=device.device_id,
                event_type="SUSPICIOUS_ACTIVITY",
                severity="critical",
                title="Location replay attempt blocked",
                description="Duplicate location submission nonce rejected.",
            )
            self.security_repo.add_audit_log(
                actor_id=owner_id,
                actor_type="device",
                action="LOCATION_INGEST",
                resource=f"device:{device.device_id}",
                outcome="replay_blocked",
            )
            self.db.commit()
            raise ReplayAttackError("Duplicate location submission nonce detected.")

        # Verify cryptographic device signature if provided; do NOT blindly mark unverified data as trusted
        active_creds = self.device_repo.get_active_credentials(device.id)
        if not active_creds:
            raise AuthenticationError("All credentials for this device have been revoked.", code="CREDENTIAL_REVOKED")

        signature_verified = False
        provenance_trust = "authenticated_session_only"
        if req.signature_b64:
            ts_epoch = int(ensure_utc(req.timestamp).timestamp())
            canonical_payload = (
                f"{device.device_id}:{req.latitude:.6f}:{req.longitude:.6f}:"
                f"{ts_epoch}:{req.nonce}"
            ).encode("utf-8")
            signature_verified = any(
                verify_device_public_key_signature(
                    public_key_pem=cred.public_key_pem,
                    message_bytes=canonical_payload,
                    signature_b64=req.signature_b64,
                )
                for cred in active_creds
            )
            if not signature_verified:
                self.security_repo.add_audit_log(
                    actor_id=owner_id,
                    actor_type="device",
                    action="LOCATION_SIGNATURE_VERIFY",
                    resource=f"device:{device.device_id}",
                    outcome="denied",
                )
                self.db.commit()
                raise AuthenticationError("Invalid device cryptographic signature.", code="INVALID_DEVICE_SIGNATURE")
            provenance_trust = "device_signed_verified"

        server_now = utc_now()
        incoming_ts = ensure_utc(req.timestamp)
        existing = self.location_repo.get_latest(device.id)
        keep_precise_existing = bool(
            existing is not None
            and existing.accuracy_meters is not None
            and existing.accuracy_meters <= 35.0
            and (incoming_ts - ensure_utc(existing.device_timestamp)) <= timedelta(minutes=20)
            and req.accuracy is not None
            and req.accuracy > 150.0
        )

        device.last_seen_at = server_now
        if not keep_precise_existing:
            device.last_location_at = incoming_ts
        if device.battery_permitted and req.battery_level is not None:
            device.last_battery_level = req.battery_level

        retention_exp = server_now + timedelta(days=self.settings.location_retention_days)
        metadata_str = json.dumps(req.metadata) if req.metadata else None

        latest, _ = self.location_repo.upsert_latest_and_append_history(
            device_id_fk=device.id,
            latitude=req.latitude,
            longitude=req.longitude,
            accuracy_meters=req.accuracy,
            source=req.source,
            provenance_trust=provenance_trust,
            signature_verified=signature_verified,
            device_timestamp=incoming_ts,
            server_received_at=server_now,
            expires_at=retention_exp,
            metadata_json=metadata_str,
            update_latest=not keep_precise_existing,
        )

        # Only push alert notifications during active Lost Mode; routine background GPS pings stay silent
        if device.lost_mode_enabled and not keep_precise_existing:
            self.notifications.notify_user(
                user_id=owner_id,
                device_id=device.device_id,
                event_type="LOCATION_UPDATE",
                severity="info",
                title=f"Lost Mode location updated for {device.display_name}",
                body=f"Source: {req.source} • Trust: {provenance_trust}",
            )
        self.security_repo.add_audit_log(
            actor_id=owner_id,
            actor_type="device",
            action="LOCATION_INGEST",
            resource=f"device:{device.device_id}",
            outcome="success",
            details_safe=f"trust={provenance_trust}",
        )
        self.db.commit()
        return serialize_location_snapshot(device, latest)

    def get_last_location(
        self,
        *,
        owner_id: str,
        device_id: str,
    ) -> LocationSnapshotResponse | NoLocationResponse:
        device = self.device_service.get_owned_device_entity(owner_id=owner_id, device_id=device_id)
        latest = self.location_repo.get_latest(device.id)
        if latest is None:
            # Never fabricate coordinates when none exist
            return NoLocationResponse(
                device_id=device.device_id,
                available=False,
                device_online=is_device_online(device),
            )
        return serialize_location_snapshot(device, latest)

    def get_location_history(
        self,
        *,
        owner_id: str,
        device_id: str,
        start_date: Optional[datetime],
        end_date: Optional[datetime],
        page: int,
        page_size: int,
    ) -> LocationHistoryResponse:
        device = self.device_service.get_owned_device_entity(owner_id=owner_id, device_id=device_id)
        # Purge expired records per retention policy before returning history
        self.location_repo.purge_expired_history(utc_now())

        rows, total = self.location_repo.list_history(
            device_id_fk=device.id,
            start_date=start_date,
            end_date=end_date,
            page=page,
            page_size=page_size,
        )
        online = is_device_online(device)
        items = []
        for row in rows:
            freshness, _, _ = compute_location_freshness(row.device_timestamp, device_online=online)
            items.append(
                LocationHistoryItem(
                    id=row.id,
                    latitude=row.latitude,
                    longitude=row.longitude,
                    accuracy_meters=row.accuracy_meters,
                    source=row.source,
                    provenance_trust=row.provenance_trust,
                    signature_verified=row.signature_verified,
                    device_timestamp=ensure_utc(row.device_timestamp),
                    server_received_at=ensure_utc(row.server_received_at),
                    freshness=freshness,
                )
            )

        self.security_repo.add_audit_log(
            actor_id=owner_id,
            actor_type="user",
            action="LOCATION_HISTORY_READ",
            resource=f"device:{device.device_id}",
            outcome="success",
        )
        self.db.commit()
        return LocationHistoryResponse(
            device_id=device.device_id,
            items=items,
            total=total,
            page=page,
            page_size=page_size,
            has_more=(page * page_size) < total,
        )
