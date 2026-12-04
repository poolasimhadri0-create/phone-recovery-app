from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import utc_now
from app.integrations.firebase.firebase_client import firebase_client
from app.models.user import UserProfile
from app.repositories.security_repository import SecurityRepository


class NotificationService:
    def __init__(self, db: Session):
        self.db = db
        self.repo = SecurityRepository(db)

    def _get_or_create_profile(self, user_id: str) -> UserProfile:
        profile = self.db.execute(
            select(UserProfile).where(UserProfile.user_id == user_id)
        ).scalar_one_or_none()
        if profile is None:
            profile = UserProfile(user_id=user_id, notifications_enabled=True)
            self.db.add(profile)
            self.db.flush()
        return profile

    def is_notifications_enabled(self, user_id: str) -> bool:
        profile = self.db.execute(
            select(UserProfile).where(UserProfile.user_id == user_id)
        ).scalar_one_or_none()
        if profile is None:
            return True
        return bool(profile.notifications_enabled)

    def set_notifications_enabled(self, user_id: str, enabled: bool) -> bool:
        profile = self._get_or_create_profile(user_id)
        profile.notifications_enabled = bool(enabled)
        profile.notifications_consent_at = utc_now() if enabled else None
        self.repo.add_audit_log(
            actor_id=user_id,
            actor_type="user",
            action="NOTIFICATION_PREFERENCE_UPDATED",
            resource=f"user:{user_id}",
            outcome="success",
            details_safe=f"notifications_enabled={bool(enabled)}",
        )
        return bool(profile.notifications_enabled)

    def register_token(
        self,
        *,
        user_id: str,
        fcm_token: str,
        device_id: Optional[str],
        platform: str,
    ):
        row = self.repo.upsert_fcm_token(
            user_id=user_id,
            device_id=device_id,
            fcm_token=fcm_token,
            platform=platform,
        )
        self.repo.add_audit_log(
            actor_id=user_id,
            actor_type="user",
            action="REGISTER_FCM_TOKEN",
            resource=device_id or "account",
            outcome="success",
        )
        return row

    def notify_user(
        self,
        *,
        user_id: str,
        device_id: Optional[str],
        event_type: str,
        severity: str,
        title: str,
        body: str,
        push_data: Optional[dict[str, str]] = None,
    ):
        if not self.is_notifications_enabled(user_id):
            return None

        tokens = self.repo.get_active_fcm_tokens(user_id)
        delivery_status = "stored_only"

        for token_row in tokens:
            sent, status_label = firebase_client.send_push_notification(
                fcm_token=token_row.fcm_token,
                title=title,
                body=body,
                data=push_data,
            )
            if sent:
                delivery_status = "sent"
            elif status_label == "invalid_token":
                self.repo.deactivate_fcm_token(token_row.fcm_token)

        notif = self.repo.add_notification(
            user_id=user_id,
            device_id=device_id,
            event_type=event_type,
            severity=severity,
            title=title,
            body=body,
            delivery_status=delivery_status,
        )
        self.repo.add_security_event(
            user_id=user_id,
            device_id=device_id,
            event_type=event_type,
            severity=severity,
            title=title,
            description=body,
        )
        return notif

    def list_notifications(self, user_id: str):
        return self.repo.list_notifications(user_id)

    def list_security_events(self, user_id: str):
        return self.repo.list_security_events(user_id)
