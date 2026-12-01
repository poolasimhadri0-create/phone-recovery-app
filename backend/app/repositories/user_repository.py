from datetime import datetime
from typing import Optional

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.security import utc_now
from app.models.recovery_session import RecoveryCode
from app.models.user import User, UserProfile, UserSession


class UserRepository:
    def __init__(self, db: Session):
        self.db = db

    def get_by_id(self, user_id: str) -> Optional[User]:
        return self.db.execute(
            select(User).where(User.id == user_id, User.deleted_at.is_(None))
        ).scalar_one_or_none()

    def get_by_firebase_uid(self, firebase_uid: str) -> Optional[User]:
        return self.db.execute(
            select(User).where(User.firebase_uid == firebase_uid, User.deleted_at.is_(None))
        ).scalar_one_or_none()

    def get_by_phone(self, phone_e164: str) -> Optional[User]:
        return self.db.execute(
            select(User).where(User.phone_e164 == phone_e164, User.deleted_at.is_(None))
        ).scalar_one_or_none()

    def create_user(
        self,
        *,
        phone_e164: str,
        firebase_uid: Optional[str],
        preferred_language: str = "en",
        accepted_terms: bool = True,
    ) -> User:
        now = utc_now()
        user = User(
            firebase_uid=firebase_uid,
            phone_e164=phone_e164,
            status="active",
            created_at=now,
            updated_at=now,
        )
        self.db.add(user)
        self.db.flush()

        profile = UserProfile(
            user_id=user.id,
            preferred_language=preferred_language,
            location_consent_at=now if accepted_terms else None,
            notifications_consent_at=now if accepted_terms else None,
        )
        self.db.add(profile)
        self.db.flush()
        return user

    def create_session(
        self,
        *,
        session_id: str,
        user_id: str,
        refresh_token_hash: str,
        expires_at: datetime,
        auth_method: str,
        trusted_device_label: Optional[str] = None,
    ) -> UserSession:
        session = UserSession(
            id=session_id,
            user_id=user_id,
            refresh_token_hash=refresh_token_hash,
            expires_at=expires_at,
            auth_method=auth_method,
            trusted_device_label=trusted_device_label,
        )
        self.db.add(session)
        self.db.flush()
        return session

    def get_session(self, session_id: str) -> Optional[UserSession]:
        return self.db.execute(
            select(UserSession).where(UserSession.id == session_id)
        ).scalar_one_or_none()

    def revoke_session(self, session_id: str) -> None:
        self.db.execute(
            update(UserSession)
            .where(UserSession.id == session_id, UserSession.revoked_at.is_(None))
            .values(revoked_at=utc_now())
        )

    def revoke_all_user_sessions(self, user_id: str) -> None:
        self.db.execute(
            update(UserSession)
            .where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
            .values(revoked_at=utc_now())
        )

    def list_unused_recovery_codes(self, user_id: str) -> list[RecoveryCode]:
        return list(
            self.db.execute(
                select(RecoveryCode).where(
                    RecoveryCode.user_id == user_id,
                    RecoveryCode.used_at.is_(None),
                )
            )
            .scalars()
            .all()
        )

    def replace_recovery_codes(self, user_id: str, hashed_pairs: list[tuple[str, str]]) -> None:
        # Invalidate old unused codes by marking used_at
        self.db.execute(
            update(RecoveryCode)
            .where(RecoveryCode.user_id == user_id, RecoveryCode.used_at.is_(None))
            .values(used_at=utc_now())
        )
        for code_hash, salt in hashed_pairs:
            self.db.add(RecoveryCode(user_id=user_id, code_hash=code_hash, salt=salt))
        self.db.flush()

    def soft_delete_user(self, user_id: str) -> None:
        now = utc_now()
        self.revoke_all_user_sessions(user_id)
        # Scrub unique PII fields on soft-delete so the phone number can be re-registered cleanly
        # while preserving immutable audit_logs referencing user_id.
        tombstone_phone = f"del_{user_id.replace('-', '')[:18]}"
        self.db.execute(
            update(User)
            .where(User.id == user_id)
            .values(
                phone_e164=tombstone_phone,
                firebase_uid=None,
                passkey_enabled=False,
                webauthn_credential_id=None,
                webauthn_public_key=None,
                status="deleted",
                deleted_at=now,
                updated_at=now,
            )
        )
