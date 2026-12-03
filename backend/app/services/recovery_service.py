from datetime import timedelta

from sqlalchemy.orm import Session

from app.core.security import utc_now
from app.integrations.firebase.firebase_client import firebase_client
from app.repositories.device_repository import DeviceRepository
from app.repositories.location_repository import LocationRepository
from app.repositories.security_repository import SecurityRepository
from app.schemas.location import LostModeRequest, LostModeResponse
from app.services.device_service import (
    DeviceService,
    is_device_online,
    serialize_device,
    serialize_location_snapshot,
)
from app.services.notification_service import NotificationService


class RecoveryService:
    def __init__(self, db: Session):
        self.db = db
        self.device_service = DeviceService(db)
        self.device_repo = DeviceRepository(db)
        self.location_repo = LocationRepository(db)
        self.security_repo = SecurityRepository(db)
        self.notifications = NotificationService(db)

    def enable_lost_mode(
        self,
        *,
        owner_id: str,
        device_id: str,
        req: LostModeRequest,
    ) -> LostModeResponse:
        device = self.device_service.get_owned_device_entity(owner_id=owner_id, device_id=device_id)
        now = utc_now()
        expires_at = now + timedelta(minutes=req.duration_minutes)

        device.lost_mode_enabled = True
        device.lost_mode_message = req.lock_message
        device.lost_mode_contact_phone = req.contact_phone
        device.updated_at = now

        session = self.device_repo.create_recovery_session(
            user_id=owner_id,
            device_id_fk=device.id,
            lock_message=req.lock_message,
            contact_phone=req.contact_phone,
            expires_at=expires_at,
        )

        online = is_device_online(device)
        offline_notice = (
            None
            if online
            else "Device appears offline. Lost Mode is queued and will take effect when the device reconnects."
        )

        self.notifications.notify_user(
            user_id=owner_id,
            device_id=device.device_id,
            event_type="LOST_MODE_EVENT",
            severity="critical",
            title=f"Lost Mode enabled for {device.display_name}",
            body=offline_notice or "Lost Mode lock and recovery session activated.",
            push_data={"action": "LOST_MODE_ENABLED", "device_id": device.device_id},
        )
        self.security_repo.add_audit_log(
            actor_id=owner_id,
            actor_type="user",
            action="LOST_MODE_ENABLE",
            resource=f"device:{device.device_id}",
            outcome="success",
            details_safe=f"session={session.id};online={online}",
        )
        self.db.commit()
        from app.services.locate_hub import locate_hub
        locate_hub.queue_and_push_locate(device.device_id, action="LOST_MODE_ENABLED")
        return LostModeResponse(
            device=serialize_device(device).model_dump(mode="json"),
            recovery_session_id=session.id,
            status="active",
            expires_at=expires_at,
            offline_notice=offline_notice,
        )

    def cancel_lost_mode(self, *, owner_id: str, device_id: str):
        device = self.device_service.get_owned_device_entity(owner_id=owner_id, device_id=device_id)
        device.lost_mode_enabled = False
        device.lost_mode_message = None
        device.lost_mode_contact_phone = None
        device.updated_at = utc_now()

        self.device_repo.cancel_active_recovery_sessions(device.id)
        self.notifications.notify_user(
            user_id=owner_id,
            device_id=device.device_id,
            event_type="LOST_MODE_EVENT",
            severity="info",
            title=f"Lost Mode cancelled for {device.display_name}",
            body="Recovery session closed by verified owner.",
        )
        self.security_repo.add_audit_log(
            actor_id=owner_id,
            actor_type="user",
            action="LOST_MODE_CANCEL",
            resource=f"device:{device.device_id}",
            outcome="success",
        )
        self.db.commit()
        return serialize_device(device)

    def request_remote_locate(self, *, owner_id: str, device_id: str) -> dict:
        from app.services.locate_hub import locate_hub

        device = self.device_service.get_owned_device_entity(owner_id=owner_id, device_id=device_id)
        all_tokens = self.security_repo.get_active_fcm_tokens(owner_id)
        device_tokens = [t for t in all_tokens if t.device_id == device.device_id]
        ws_targeted = locate_hub.queue_and_push_locate(device.device_id, action="LOCATE_NOW")

        dispatched = 0
        for token_row in device_tokens:
            sent, status_label = firebase_client.send_wakeup_data_push(
                fcm_token=token_row.fcm_token,
                data={"action": "LOCATE_NOW", "device_id": device.device_id},
            )
            if sent:
                dispatched += 1
            elif status_label == "invalid_token":
                self.security_repo.deactivate_fcm_token(token_row.fcm_token)

        latest = self.location_repo.get_latest(device.id)
        snapshot = serialize_location_snapshot(device, latest)
        online = is_device_online(device)

        self.security_repo.add_audit_log(
            actor_id=owner_id,
            actor_type="user",
            action="LOCATE_PING_REQUESTED",
            resource=f"device:{device.device_id}",
            outcome="success",
            details_safe=f"dispatched={dispatched};targeted={len(device_tokens)}",
        )
        self.db.commit()

        note = (
            "High-priority locate signal sent to device. Waiting for GPS check-in."
            if dispatched > 0
            else (
                "No active FCM push token registered for this device yet; showing latest stored coordinates."
                if len(device_tokens) == 0
                else "Device did not acknowledge FCM ping (may be offline or switched off)."
            )
        )
        effective_note = note
        if ws_targeted > 0:
            effective_note = (
                "Live wake-up signal delivered to device channel; waiting for fresh GPS coordinates..."
            )
        elif dispatched == 0 and online:
            effective_note = (
                "Device is online and queued for immediate check-in; polling for updated GPS coordinates..."
            )
        elif dispatched == 0:
            effective_note = (
                "Locate request queued on server; fresh GPS will upload automatically once the phone reconnects."
            )
            if snapshot is not None:
                effective_note += " Showing latest stored coordinates meanwhile."

        return {
            "device_id": device.device_id,
            "ping_dispatched": dispatched > 0 or ws_targeted > 0,
            "ws_targeted": ws_targeted,
            "locate_queued": True,
            "tokens_targeted": len(device_tokens),
            "device_online": online,
            "last_location": snapshot.model_dump(mode="json") if snapshot else None,
            "note": effective_note,
        }
