import asyncio
import json
import re
import secrets
import time
from datetime import timedelta
from typing import Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.exceptions import AuthenticationError, AuthorizationError, ConflictError, ValidationError
from app.core.logging import get_logger
from app.core.rate_limit import rate_limiter
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_jwt_token,
    ensure_utc,
    generate_recovery_codes,
    generate_uuid,
    hash_secret_with_salt,
    hash_token_sha256,
    utc_now,
    verify_device_public_key_signature,
    verify_salted_secret,
)
from app.integrations.email.email_client import email_otp_client
from app.integrations.firebase.firebase_client import firebase_client
from app.integrations.whatsapp.whatsapp_client import whatsapp_otp_client
from app.repositories.security_repository import SecurityRepository
from app.repositories.user_repository import UserRepository
from app.schemas.auth import (
    AccountRecoveryRequest,
    FirebaseRegisterRequest,
    FirebaseVerifyRequest,
    TokenPairResponse,
    UserSummary,
)
from app.services.notification_service import NotificationService

logger = get_logger("umrn.services.auth")

class _OtpChallengeStore:
    """Stores short-lived OTP challenges in Redis when available, with in-memory fallback."""

    def __init__(self, prefix: str) -> None:
        self.prefix = prefix
        self._memory: dict[str, dict] = {}

    def _redis_key(self, challenge_id: str) -> str:
        return f"otp:{self.prefix}:{challenge_id}"

    def set(self, challenge_id: str, payload: dict, ttl_seconds: int = 125) -> None:
        redis_client = rate_limiter._get_redis()
        if redis_client is not None:
            try:
                redis_client.set(self._redis_key(challenge_id), json.dumps(payload), ex=ttl_seconds)
                return
            except Exception:
                pass
        self._memory[challenge_id] = payload

    def get(self, challenge_id: str) -> Optional[dict]:
        redis_client = rate_limiter._get_redis()
        if redis_client is not None:
            try:
                raw = redis_client.get(self._redis_key(challenge_id))
                if raw:
                    return json.loads(raw)
            except Exception:
                pass
        return self._memory.get(challenge_id)

    def pop(self, challenge_id: str) -> None:
        redis_client = rate_limiter._get_redis()
        if redis_client is not None:
            try:
                redis_client.delete(self._redis_key(challenge_id))
            except Exception:
                pass
        self._memory.pop(challenge_id, None)


# Strictly in-memory/Redis store used ONLY when APP_ENV == "development" and ALLOW_UNVERIFIED_DEV_AUTH is True
_DEV_OTP_STORE = _OtpChallengeStore("dev")
# Store for real-time WhatsApp / SMS OTP challenges (120s TTL, max 5 attempts)
_WHATSAPP_OTP_STORE = _OtpChallengeStore("whatsapp")
# Store for Email OTP challenges (120s TTL, max 5 attempts)
_EMAIL_OTP_STORE = _OtpChallengeStore("email")


class AuthService:
    def __init__(self, db: Session):
        self.db = db
        self.users = UserRepository(db)
        self.security_repo = SecurityRepository(db)
        self.notifications = NotificationService(db)
        self.settings = get_settings()

    def _issue_session_tokens(
        self,
        *,
        user,
        auth_method: str,
        trusted_device_label: Optional[str] = None,
    ) -> TokenPairResponse:
        session_id = generate_uuid()
        access_token, _, _ = create_access_token(
            subject_user_id=user.id,
            session_id=session_id,
            phone_e164=user.phone_e164,
        )
        refresh_token, _, refresh_exp = create_refresh_token(
            subject_user_id=user.id,
            session_id=session_id,
        )
        self.users.create_session(
            session_id=session_id,
            user_id=user.id,
            refresh_token_hash=hash_token_sha256(refresh_token),
            expires_at=refresh_exp,
            auth_method=auth_method,
            trusted_device_label=trusted_device_label,
        )
        unused_codes_count = len(self.users.list_unused_recovery_codes(user.id))
        return TokenPairResponse(
            access_token=access_token,
            refresh_token=refresh_token,
            expires_in_seconds=self.settings.access_token_expire_minutes * 60,
            user=UserSummary(
                id=user.id,
                phone_e164=user.phone_e164,
                status=user.status,
                passkey_enabled=user.passkey_enabled,
                unused_recovery_codes_count=unused_codes_count,
                created_at=user.created_at,
            ),
        )

    def register_with_firebase(self, req: FirebaseRegisterRequest) -> TokenPairResponse:
        decoded = firebase_client.verify_id_token(req.firebase_token)
        firebase_uid = decoded["uid"]
        phone_e164 = decoded["phone_number"]

        existing = self.users.get_by_firebase_uid(firebase_uid) or self.users.get_by_phone(phone_e164)
        if existing is not None:
            raise ConflictError("Account already exists for this verified mobile number.", code="USER_EXISTS")

        user = self.users.create_user(
            phone_e164=phone_e164,
            firebase_uid=firebase_uid,
            preferred_language=req.preferred_language,
            accepted_terms=req.accepted_terms,
        )
        tokens = self._issue_session_tokens(user=user, auth_method="firebase_register")
        self.security_repo.add_security_event(
            user_id=user.id,
            device_id=None,
            event_type="ACCOUNT_REGISTERED",
            severity="info",
            title="UMRN account registered",
            description="Verified via Firebase Phone Authentication.",
        )
        self.security_repo.add_audit_log(
            actor_id=user.id,
            actor_type="user",
            action="AUTH_REGISTER",
            resource=f"user:{user.id}",
            outcome="success",
        )
        self.db.commit()
        return tokens

    def verify_firebase_login(self, req: FirebaseVerifyRequest) -> TokenPairResponse:
        decoded = firebase_client.verify_id_token(req.firebase_token)
        firebase_uid = decoded["uid"]
        phone_e164 = decoded["phone_number"]

        user = self.users.get_by_firebase_uid(firebase_uid) or self.users.get_by_phone(phone_e164)
        if user is None:
            try:
                user = self.users.create_user(
                    phone_e164=phone_e164,
                    firebase_uid=firebase_uid,
                    accepted_terms=True,
                )
            except IntegrityError:
                self.db.rollback()
                user = self.users.get_by_firebase_uid(firebase_uid) or self.users.get_by_phone(phone_e164)
                if user is None:
                    raise
        elif user.status != "active":
            raise AuthenticationError("Account is disabled or deleted.", code="ACCOUNT_INACTIVE")

        tokens = self._issue_session_tokens(
            user=user,
            auth_method="firebase_otp",
            trusted_device_label=req.trusted_device_label,
        )
        self.security_repo.add_security_event(
            user_id=user.id,
            device_id=None,
            event_type="ACCOUNT_SECURITY",
            severity="info",
            title="New login verified",
            description="Authenticated via Firebase Phone OTP.",
        )
        self.security_repo.add_audit_log(
            actor_id=user.id,
            actor_type="user",
            action="AUTH_VERIFY",
            resource=f"user:{user.id}",
            outcome="success",
        )
        self.db.commit()
        return tokens

    def refresh_session(self, refresh_token: str) -> TokenPairResponse:
        payload = decode_jwt_token(refresh_token, expected_type="refresh")
        session_id = payload["sid"]
        user_id = payload["sub"]

        session = self.users.get_session(session_id)
        if session is None or session.revoked_at is not None:
            raise AuthenticationError("Session has been revoked.", code="SESSION_REVOKED")
        if ensure_utc(session.expires_at) <= utc_now():
            raise AuthenticationError("Refresh token expired.", code="REFRESH_EXPIRED")
        if session.refresh_token_hash != hash_token_sha256(refresh_token):
            # Possible refresh token replay — revoke entire session
            self.users.revoke_session(session_id)
            self.db.commit()
            raise AuthenticationError("Invalid refresh token; session revoked.", code="REFRESH_REPLAY")

        user = self.users.get_by_id(user_id)
        if user is None or user.status != "active":
            raise AuthenticationError("Account unavailable.", code="ACCOUNT_INACTIVE")

        # Rotate session
        self.users.revoke_session(session_id)
        new_tokens = self._issue_session_tokens(
            user=user,
            auth_method=session.auth_method,
            trusted_device_label=session.trusted_device_label,
        )
        self.security_repo.add_audit_log(
            actor_id=user.id,
            actor_type="user",
            action="AUTH_REFRESH",
            resource=f"session:{session_id}",
            outcome="success",
        )
        self.db.commit()
        return new_tokens

    def logout(self, *, user_id: str, session_id: str, revoke_all: bool) -> None:
        if revoke_all:
            self.users.revoke_all_user_sessions(user_id)
        else:
            self.users.revoke_session(session_id)
        self.security_repo.add_audit_log(
            actor_id=user_id,
            actor_type="user",
            action="AUTH_LOGOUT_ALL" if revoke_all else "AUTH_LOGOUT",
            resource=f"session:{session_id}",
            outcome="success",
        )
        self.db.commit()

    def generate_user_recovery_codes(self, user_id: str) -> list[str]:
        plain_codes = generate_recovery_codes(count=1)
        hashed = [hash_secret_with_salt(code) for code in plain_codes]
        self.users.replace_recovery_codes(user_id, hashed)
        self.security_repo.add_security_event(
            user_id=user_id,
            device_id=None,
            event_type="RECOVERY_CODES_ROTATED",
            severity="info",
            title="UMRN recovery code generated",
            description="Your permanent UMRN recovery code was updated.",
        )
        self.security_repo.add_audit_log(
            actor_id=user_id,
            actor_type="user",
            action="RECOVERY_CODES_GENERATE",
            resource=f"user:{user_id}",
            outcome="success",
        )
        self.db.commit()
        return plain_codes

    def set_custom_recovery_code(self, user_id: str, custom_code: str) -> list[str]:
        normalized = (custom_code or "").strip().upper()
        if not re.fullmatch(r"[A-Z0-9-]+", normalized) or len(normalized.replace("-", "")) < 4 or len(normalized) > 16:
            raise ValidationError(
                "Custom recovery code must be 4 to 16 characters using numbers and/or letters.",
                code="INVALID_CUSTOM_RECOVERY_CODE",
            )
        hashed = [hash_secret_with_salt(normalized)]
        self.users.replace_recovery_codes(user_id, hashed)
        self.security_repo.add_security_event(
            user_id=user_id,
            device_id=None,
            event_type="RECOVERY_CODES_ROTATED",
            severity="info",
            title="Custom UMRN recovery code set",
            description="Your easy-to-remember custom UMRN recovery code is active.",
        )
        self.security_repo.add_audit_log(
            actor_id=user_id,
            actor_type="user",
            action="RECOVERY_CODE_SET_CUSTOM",
            resource=f"user:{user_id}",
            outcome="success",
        )
        self.db.commit()
        return [normalized]

    def recover_account(self, req: AccountRecoveryRequest) -> TokenPairResponse:
        if not req.phone_e164:
            raise ValidationError("Registered phone_e164 is required for account recovery.")

        user = self.users.get_by_phone(req.phone_e164)
        if user is None or user.status != "active":
            raise AuthenticationError("Account recovery verification failed.", code="RECOVERY_FAILED")

        if req.method == "recovery_code":
            if not req.recovery_code:
                raise ValidationError("recovery_code is required.")
            normalized_code = req.recovery_code.strip().upper()
            if not re.fullmatch(r"[A-Z0-9-]+", normalized_code) or len(normalized_code.replace("-", "")) < 4:
                raise AuthenticationError(
                    "Invalid recovery code. Enter your saved 4 to 16 character UMRN code or PIN.",
                    code="INVALID_RECOVERY_CODE",
                )
            candidates = [normalized_code]
            if "-" not in normalized_code and len(normalized_code) == 4:
                candidates.append(f"UMRN-{normalized_code}")
            active_codes = self.users.list_unused_recovery_codes(user.id)
            matched_row = None
            for row in active_codes:
                if any(verify_salted_secret(cand, row.code_hash, row.salt) for cand in candidates):
                    matched_row = row
                    break
            if matched_row is None:
                self.security_repo.add_security_event(
                    user_id=user.id,
                    device_id=None,
                    event_type="FAILED_AUTH",
                    severity="warning",
                    title="Failed account recovery attempt",
                    description="Invalid UMRN recovery code presented.",
                )
                self.security_repo.add_audit_log(
                    actor_id=user.id,
                    actor_type="anonymous",
                    action="AUTH_RECOVERY_CODE",
                    resource=f"user:{user.id}",
                    outcome="denied",
                )
                self.db.commit()
                raise AuthenticationError("Invalid UMRN recovery code. Please check your saved letters-only code.", code="INVALID_RECOVERY_CODE")

            # Keep UMRN recovery code active & reusable so lost-phone logins work anytime without needing the lost phone
            auth_method = "recovery_code"

        elif req.method == "passkey_assertion":
            if (
                not user.passkey_enabled
                or not user.webauthn_public_key
                or not req.webauthn_signature_b64
                or not req.webauthn_challenge
            ):
                raise AuthenticationError("Passkey recovery is not enabled or assertion is incomplete.")
            if req.webauthn_credential_id != user.webauthn_credential_id:
                raise AuthenticationError("Passkey credential mismatch.")
            ok = verify_device_public_key_signature(
                public_key_pem=user.webauthn_public_key,
                message_bytes=req.webauthn_challenge.encode("utf-8"),
                signature_b64=req.webauthn_signature_b64,
            )
            if not ok:
                self.security_repo.add_audit_log(
                    actor_id=user.id,
                    actor_type="anonymous",
                    action="AUTH_RECOVERY_PASSKEY",
                    resource=f"user:{user.id}",
                    outcome="denied",
                )
                self.db.commit()
                raise AuthenticationError("Invalid passkey signature.", code="INVALID_PASSKEY")
            auth_method = "passkey_assertion"
        else:
            raise ValidationError("Unsupported recovery method.")

        if req.revoke_existing_sessions:
            self.users.revoke_all_user_sessions(user.id)

        tokens = self._issue_session_tokens(user=user, auth_method=auth_method)
        self.notifications.notify_user(
            user_id=user.id,
            device_id=None,
            event_type="ACCOUNT_RECOVERY_SUCCESS",
            severity="warning",
            title="Account recovered from another device",
            body="Your account was accessed using alternative recovery. Previous sessions were revoked."
            if req.revoke_existing_sessions
            else "Your account was accessed using alternative recovery.",
        )
        self.security_repo.add_audit_log(
            actor_id=user.id,
            actor_type="user",
            action="AUTH_RECOVERY",
            resource=f"user:{user.id}",
            outcome="success",
        )
        self.db.commit()
        return tokens

    def _assert_dev_otp_allowed(self) -> None:
        if self.settings.app_env != "development" or not self.settings.allow_unverified_dev_auth:
            raise AuthorizationError(
                "Development OTP mode is disabled. Use Firebase Phone Authentication.",
                code="DEV_AUTH_DISABLED",
            )

    def _create_otp_challenge(self, store: _OtpChallengeStore, *, phone_e164: str) -> tuple[str, str]:
        otp_code = f"{secrets.randbelow(900000) + 100000}"
        challenge_id = generate_uuid()
        store.set(
            challenge_id,
            {
                "phone_e164": phone_e164,
                "otp": otp_code,
                "expires_at": time.time() + 120,
                "attempts": 0,
            },
            ttl_seconds=125,
        )
        return challenge_id, otp_code

    def _consume_otp_challenge(
        self,
        store: _OtpChallengeStore,
        *,
        phone_e164: str,
        otp: str,
        challenge_id: str,
        accepted_terms: bool,
        auth_method: str,
        event_title: str,
        event_desc: str,
        audit_action: str,
    ) -> TokenPairResponse:
        entry = store.get(challenge_id)
        if not entry or entry["phone_e164"] != phone_e164:
            raise AuthenticationError("Invalid OTP challenge.", code="INVALID_OTP_CHALLENGE")
        if time.time() > entry["expires_at"]:
            store.pop(challenge_id)
            raise AuthenticationError("OTP has expired. Request a new code.", code="OTP_EXPIRED")

        entry["attempts"] += 1
        if entry["attempts"] > 5:
            store.pop(challenge_id)
            raise AuthenticationError("Maximum OTP attempts exceeded.", code="OTP_ATTEMPTS_EXCEEDED")

        remaining_ttl = max(5, int(entry["expires_at"] - time.time()))
        store.set(challenge_id, entry, ttl_seconds=remaining_ttl)

        if entry.get("mode") == "twilio_verify":
            if not whatsapp_otp_client.check_twilio_verify(phone_e164=phone_e164, code=otp.strip()):
                raise AuthenticationError("Invalid 6-digit OTP code.", code="INVALID_OTP")
        elif not secrets.compare_digest(otp.strip(), entry["otp"]):
            raise AuthenticationError("Invalid 6-digit OTP code.", code="INVALID_OTP")

        store.pop(challenge_id)

        user = self.users.get_by_phone(phone_e164)
        if user is None:
            try:
                user = self.users.create_user(
                    phone_e164=phone_e164,
                    firebase_uid=None,
                    accepted_terms=accepted_terms,
                )
            except IntegrityError:
                self.db.rollback()
                user = self.users.get_by_phone(phone_e164)
                if user is None:
                    raise
        elif user.status != "active":
            raise AuthenticationError("Account is disabled or deleted.", code="ACCOUNT_INACTIVE")

        tokens = self._issue_session_tokens(user=user, auth_method=auth_method)
        self.security_repo.add_security_event(
            user_id=user.id,
            device_id=None,
            event_type="ACCOUNT_SECURITY",
            severity="info",
            title=event_title,
            description=event_desc,
        )
        self.security_repo.add_audit_log(
            actor_id=user.id,
            actor_type="user",
            action=audit_action,
            resource=f"user:{user.id}",
            outcome="success",
        )
        self.db.commit()
        return tokens

    def _create_whatsapp_or_verify_challenge(self, *, phone_e164: str) -> tuple[str, str]:
        provider_cfg = (self.settings.whatsapp_provider or "").strip().lower()
        if provider_cfg == "twilio_verify":
            challenge_id = generate_uuid()
            _WHATSAPP_OTP_STORE.set(
                challenge_id,
                {
                    "phone_e164": phone_e164,
                    "mode": "twilio_verify",
                    "expires_at": time.time() + 180,
                    "attempts": 0,
                },
                ttl_seconds=185,
            )
            return challenge_id, "000000"
        return self._create_otp_challenge(_WHATSAPP_OTP_STORE, phone_e164=phone_e164)

    def request_whatsapp_otp(self, *, phone_e164: str) -> dict:
        challenge_id, otp_code = self._create_whatsapp_or_verify_challenge(phone_e164=phone_e164)
        try:
            provider = whatsapp_otp_client.send_otp(phone_e164=phone_e164, otp_code=otp_code)
        except Exception:
            _WHATSAPP_OTP_STORE.pop(challenge_id)
            raise
        logger.info("WHATSAPP_OTP_SENT challenge=%s provider=%s", challenge_id, provider)
        return {
            "challenge_id": challenge_id,
            "expires_in_seconds": 120,
            "provider": provider,
            "message": f"Verification OTP sent to {phone_e164}.",
        }

    async def request_whatsapp_otp_async(self, *, phone_e164: str) -> dict:
        challenge_id, otp_code = self._create_whatsapp_or_verify_challenge(phone_e164=phone_e164)
        try:
            provider = await whatsapp_otp_client.send_otp_async(phone_e164=phone_e164, otp_code=otp_code)
        except Exception:
            _WHATSAPP_OTP_STORE.pop(challenge_id)
            raise
        logger.info("WHATSAPP_OTP_SENT_WS challenge=%s provider=%s", challenge_id, provider)
        return {
            "challenge_id": challenge_id,
            "expires_in_seconds": 120,
            "provider": provider,
            "message": f"Verification OTP sent to {phone_e164}.",
        }

    def verify_whatsapp_otp(
        self,
        *,
        phone_e164: str,
        otp: str,
        challenge_id: str,
        accepted_terms: bool = True,
    ) -> TokenPairResponse:
        return self._consume_otp_challenge(
            _WHATSAPP_OTP_STORE,
            phone_e164=phone_e164,
            otp=otp,
            challenge_id=challenge_id,
            accepted_terms=accepted_terms,
            auth_method="whatsapp_otp",
            event_title="Signed in via WhatsApp OTP",
            event_desc="Mobile ownership verified via WhatsApp OTP.",
            audit_action="AUTH_WHATSAPP_OTP_VERIFY",
        )

    def _create_email_otp_challenge(self, *, phone_e164: str, email: str) -> tuple[str, str]:
        otp_code = f"{secrets.randbelow(900000) + 100000}"
        challenge_id = generate_uuid()
        _EMAIL_OTP_STORE.set(
            challenge_id,
            {
                "phone_e164": phone_e164,
                "email": email.strip().lower(),
                "otp": otp_code,
                "expires_at": time.time() + 120,
                "attempts": 0,
            },
            ttl_seconds=125,
        )
        return challenge_id, otp_code

    def request_email_otp(self, *, phone_e164: str, email: str) -> dict:
        clean_email = email.strip().lower()
        challenge_id, otp_code = self._create_email_otp_challenge(phone_e164=phone_e164, email=clean_email)
        try:
            provider = email_otp_client.send_otp(to_email=clean_email, otp_code=otp_code)
        except Exception:
            _EMAIL_OTP_STORE.pop(challenge_id)
            raise
        logger.info("EMAIL_OTP_SENT challenge=%s provider=%s", challenge_id, provider)
        return {
            "challenge_id": challenge_id,
            "expires_in_seconds": 120,
            "provider": provider,
            "message": f"Verification OTP sent to {clean_email}.",
        }

    async def request_email_otp_async(self, *, phone_e164: str, email: str) -> dict:
        clean_email = email.strip().lower()
        challenge_id, otp_code = self._create_email_otp_challenge(phone_e164=phone_e164, email=clean_email)
        try:
            provider = await asyncio.to_thread(email_otp_client.send_otp, to_email=clean_email, otp_code=otp_code)
        except Exception:
            _EMAIL_OTP_STORE.pop(challenge_id)
            raise
        logger.info("EMAIL_OTP_SENT_WS challenge=%s provider=%s", challenge_id, provider)
        return {
            "challenge_id": challenge_id,
            "expires_in_seconds": 120,
            "provider": provider,
            "message": f"Verification OTP sent to {clean_email}.",
        }

    def verify_email_otp(
        self,
        *,
        phone_e164: str,
        email: str,
        otp: str,
        challenge_id: str,
        accepted_terms: bool = True,
    ) -> TokenPairResponse:
        entry = _EMAIL_OTP_STORE.get(challenge_id)
        if not entry or entry.get("email") != email.strip().lower():
            raise AuthenticationError("Invalid OTP challenge.", code="INVALID_OTP_CHALLENGE")
        return self._consume_otp_challenge(
            _EMAIL_OTP_STORE,
            phone_e164=phone_e164,
            otp=otp,
            challenge_id=challenge_id,
            accepted_terms=accepted_terms,
            auth_method="email_otp",
            event_title="Signed in via Email OTP",
            event_desc=f"Verified via Email OTP ({email.strip().lower()}).",
            audit_action="AUTH_EMAIL_OTP_VERIFY",
        )

    def request_dev_otp(self, *, phone_e164: str) -> dict:
        self._assert_dev_otp_allowed()
        challenge_id, otp_code = self._create_otp_challenge(_DEV_OTP_STORE, phone_e164=phone_e164)
        logger.info("DEV_OTP_ISSUED challenge=%s otp=%s", challenge_id, otp_code)
        return {
            "challenge_id": challenge_id,
            "expires_in_seconds": 120,
            "dev_otp_code": otp_code,
            "message": f"Development OTP issued for {phone_e164}: {otp_code} (APP_ENV=development only)",
        }

    def verify_dev_otp(
        self,
        *,
        phone_e164: str,
        otp: str,
        challenge_id: str,
        accepted_terms: bool = True,
    ) -> TokenPairResponse:
        self._assert_dev_otp_allowed()
        return self._consume_otp_challenge(
            _DEV_OTP_STORE,
            phone_e164=phone_e164,
            otp=otp,
            challenge_id=challenge_id,
            accepted_terms=accepted_terms,
            auth_method="dev_otp",
            event_title="Authenticated in development OTP mode",
            event_desc="Local development session verified.",
            audit_action="AUTH_DEV_OTP_VERIFY",
        )
