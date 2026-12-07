from typing import Optional

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.logging import correlation_id_ctx
from app.core.security import utc_now
from app.models.ai_conversation import AIConversation, OfflineDiscoveryReport
from app.models.audit_log import AuditLog
from app.models.notification import Notification, NotificationToken
from app.models.security_event import SecurityEvent


class SecurityRepository:
    def __init__(self, db: Session):
        self.db = db

    def add_security_event(
        self,
        *,
        user_id: Optional[str],
        device_id: Optional[str],
        event_type: str,
        severity: str,
        title: str,
        description: Optional[str] = None,
    ) -> SecurityEvent:
        evt = SecurityEvent(
            user_id=user_id,
            device_id=device_id,
            event_type=event_type,
            severity=severity,
            title=title,
            description=description,
            correlation_id=correlation_id_ctx.get("-"),
        )
        self.db.add(evt)
        self.db.flush()
        return evt

    def list_security_events(self, user_id: str, limit: int = 50) -> list[SecurityEvent]:
        return list(
            self.db.execute(
                select(SecurityEvent)
                .where(SecurityEvent.user_id == user_id)
                .order_by(SecurityEvent.created_at.desc())
                .limit(limit)
            )
            .scalars()
            .all()
        )

    def add_audit_log(
        self,
        *,
        actor_id: str,
        actor_type: str,
        action: str,
        resource: str,
        outcome: str,
        details_safe: Optional[str] = None,
    ) -> AuditLog:
        row = AuditLog(
            actor_id=actor_id,
            actor_type=actor_type,
            action=action,
            resource=resource,
            outcome=outcome,
            correlation_id=correlation_id_ctx.get("-"),
            details_safe=details_safe,
        )
        self.db.add(row)
        self.db.flush()
        return row

    def add_notification(
        self,
        *,
        user_id: str,
        device_id: Optional[str],
        event_type: str,
        severity: str,
        title: str,
        body: str,
        delivery_status: str = "queued",
    ) -> Notification:
        notif = Notification(
            user_id=user_id,
            device_id=device_id,
            event_type=event_type,
            severity=severity,
            title=title,
            body=body,
            delivery_status=delivery_status,
        )
        self.db.add(notif)
        self.db.flush()
        return notif

    def list_notifications(self, user_id: str, limit: int = 50) -> list[Notification]:
        return list(
            self.db.execute(
                select(Notification)
                .where(Notification.user_id == user_id)
                .order_by(Notification.created_at.desc())
                .limit(limit)
            )
            .scalars()
            .all()
        )

    def upsert_fcm_token(
        self,
        *,
        user_id: str,
        device_id: Optional[str],
        fcm_token: str,
        platform: str,
    ) -> NotificationToken:
        existing = self.db.execute(
            select(NotificationToken).where(NotificationToken.fcm_token == fcm_token)
        ).scalar_one_or_none()
        now = utc_now()
        if existing is None:
            existing = NotificationToken(
                user_id=user_id,
                device_id=device_id,
                fcm_token=fcm_token,
                platform=platform,
                is_active=True,
                last_used_at=now,
            )
            self.db.add(existing)
        else:
            existing.user_id = user_id
            existing.device_id = device_id
            existing.platform = platform
            existing.is_active = True
            existing.last_used_at = now
        self.db.flush()
        return existing

    def get_active_fcm_tokens(self, user_id: str) -> list[NotificationToken]:
        return list(
            self.db.execute(
                select(NotificationToken).where(
                    NotificationToken.user_id == user_id,
                    NotificationToken.is_active.is_(True),
                )
            )
            .scalars()
            .all()
        )

    def deactivate_fcm_token(self, fcm_token: str) -> None:
        self.db.execute(
            update(NotificationToken)
            .where(NotificationToken.fcm_token == fcm_token)
            .values(is_active=False, updated_at=utc_now())
        )

    def save_ai_turn(
        self,
        *,
        user_id: str,
        device_id: Optional[str],
        conversation_id: str,
        role: str,
        content: str,
        provider: Optional[str] = None,
        token_count: Optional[int] = None,
    ) -> AIConversation:
        row = AIConversation(
            user_id=user_id,
            device_id=device_id,
            conversation_id=conversation_id,
            role=role,
            content=content,
            provider=provider,
            token_count=token_count,
        )
        self.db.add(row)
        self.db.flush()
        return row

    def list_ai_turns(
        self,
        *,
        user_id: str,
        conversation_id: str,
        limit: int = 12,
    ) -> list[AIConversation]:
        rows = list(
            self.db.execute(
                select(AIConversation)
                .where(
                    AIConversation.user_id == user_id,
                    AIConversation.conversation_id == conversation_id,
                )
                .order_by(AIConversation.created_at.desc())
                .limit(limit)
            )
            .scalars()
            .all()
        )
        rows.reverse()
        return rows

    def create_discovery_report(self, report: OfflineDiscoveryReport) -> OfflineDiscoveryReport:
        self.db.add(report)
        self.db.flush()
        return report

    def list_discovery_reports(self, ephemeral_id: str, now) -> list[OfflineDiscoveryReport]:
        return list(
            self.db.execute(
                select(OfflineDiscoveryReport)
                .where(
                    OfflineDiscoveryReport.ephemeral_identifier == ephemeral_id,
                    OfflineDiscoveryReport.expires_at > now,
                )
                .order_by(OfflineDiscoveryReport.observed_at.desc())
                .limit(25)
            )
            .scalars()
            .all()
        )
