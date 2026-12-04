from datetime import timedelta
from typing import Optional

from sqlalchemy.orm import Session

from app.core.exceptions import ReplayAttackError, ValidationError
from app.core.rate_limit import rate_limiter
from app.core.security import (
    compute_device_ble_beacon_id,
    ensure_utc,
    hash_token_sha256,
    utc_now,
)
from app.models.ai_conversation import OfflineDiscoveryReport
from app.repositories.security_repository import SecurityRepository
from app.schemas.assistant_security import OfflineDiscoveryIngestRequest
from app.services.device_service import DeviceService


class DiscoveryService:
    """
    Extensible Bluetooth offline discovery report ingestion.
    Unverified crowd/nearby reports are strictly marked `is_verified_report=False`
    and never promoted to trusted live device location.
    """

    def __init__(self, db: Session):
        self.db = db
        self.security_repo = SecurityRepository(db)
        self.device_service = DeviceService(db)

    def ingest_report(self, *, reporter_user_id: str, req: OfflineDiscoveryIngestRequest) -> dict:
        if not rate_limiter.check_and_store_nonce("bt_discovery", req.report_nonce, ttl_seconds=3600):
            raise ReplayAttackError("Duplicate offline discovery report nonce rejected.")

        observed = ensure_utc(req.observed_at)
        now = utc_now()
        if observed > now + timedelta(minutes=5):
            raise ValidationError("Discovery observation timestamp cannot be in the future.")

        expires_at = now + timedelta(hours=24)
        report = OfflineDiscoveryReport(
            ephemeral_identifier=req.ephemeral_identifier,
            reporter_hash=hash_token_sha256(f"{reporter_user_id}:{req.reporter_pseudonym}"),
            report_nonce=req.report_nonce,
            encrypted_payload=req.encrypted_payload,
            integrity_mac=req.integrity_mac,
            approx_latitude=req.approx_latitude,
            approx_longitude=req.approx_longitude,
            is_verified_report=False,  # Nearby reports are strictly unverified until owner cryptographic verification
            observed_at=observed,
            expires_at=expires_at,
        )
        self.security_repo.create_discovery_report(report)
        self.security_repo.add_audit_log(
            actor_id=reporter_user_id,
            actor_type="user",
            action="OFFLINE_DISCOVERY_REPORT",
            resource=f"ephemeral:{req.ephemeral_identifier[:12]}",
            outcome="stored_unverified",
        )
        self.db.commit()
        return {
            "report_id": report.id,
            "is_verified_report": False,
            "expires_at": expires_at,
            "note": "Stored as unverified proximity report. Requires participating hardware/app network and owner cryptographic decryption.",
        }

    def list_reports_for_owner(
        self,
        *,
        owner_id: str,
        device_id: str,
        ephemeral_identifier: Optional[str] = None,
    ) -> list[dict]:
        # Verify device ownership before querying proximity reports
        device = self.device_service.get_owned_device_entity(owner_id=owner_id, device_id=device_id)
        target_eid = (ephemeral_identifier or "").strip() or compute_device_ble_beacon_id(device.device_id)
        rows = self.security_repo.list_discovery_reports(target_eid, utc_now())
        return [
            {
                "id": r.id,
                "ephemeral_identifier": r.ephemeral_identifier,
                "approx_latitude": r.approx_latitude,
                "approx_longitude": r.approx_longitude,
                "is_verified_report": r.is_verified_report,
                "observed_at": ensure_utc(r.observed_at),
                "expires_at": ensure_utc(r.expires_at),
            }
            for r in rows
        ]
