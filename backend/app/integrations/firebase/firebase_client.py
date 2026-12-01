import json
from typing import Any, Optional

from app.core.config import get_settings
from app.core.exceptions import AuthenticationError
from app.core.logging import get_logger

logger = get_logger("umrn.integrations.firebase")


class FirebaseClient:
    """
    Wrapper around Firebase Admin SDK for:
      1. Phone Auth ID Token verification.
      2. Firebase Cloud Messaging (FCM) push notifications.
    Never trusts unverified phone numbers in production.
    """

    def __init__(self) -> None:
        self._app = None
        self._init_attempted = False

    def _ensure_initialized(self):
        if self._init_attempted:
            return self._app
        self._init_attempted = True

        settings = get_settings()
        try:
            import firebase_admin
            from firebase_admin import credentials

            if firebase_admin._apps:
                self._app = firebase_admin.get_app()
                return self._app

            if settings.firebase_credentials_json:
                cred_dict = json.loads(settings.firebase_credentials_json)
                cred = credentials.Certificate(cred_dict)
                self._app = firebase_admin.initialize_app(cred)
            elif settings.firebase_credentials_path:
                cred = credentials.Certificate(settings.firebase_credentials_path)
                self._app = firebase_admin.initialize_app(cred)
            elif settings.firebase_project_id:
                self._app = firebase_admin.initialize_app(
                    options={"projectId": settings.firebase_project_id}
                )
        except Exception as exc:
            logger.warning("Firebase Admin SDK not initialized: %s", type(exc).__name__)
            self._app = None
        return self._app

    def verify_id_token(self, id_token: str) -> dict[str, Any]:
        app = self._ensure_initialized()
        if app is None:
            raise AuthenticationError(
                "Firebase Authentication is not configured on this server.",
                code="FIREBASE_NOT_CONFIGURED",
            )
        try:
            from firebase_admin import auth

            decoded = auth.verify_id_token(id_token, app=app, check_revoked=True)
            phone = decoded.get("phone_number")
            uid = decoded.get("uid")
            if not uid or not phone:
                raise AuthenticationError(
                    "Firebase token does not contain a verified phone number.",
                    code="FIREBASE_PHONE_MISSING",
                )
            return decoded
        except AuthenticationError:
            raise
        except Exception as exc:
            raise AuthenticationError(
                "Invalid or expired Firebase authentication token.",
                code="FIREBASE_TOKEN_INVALID",
            ) from exc

    def send_push_notification(
        self,
        *,
        fcm_token: str,
        title: str,
        body: str,
        data: Optional[dict[str, str]] = None,
    ) -> tuple[bool, str]:
        app = self._ensure_initialized()
        if app is None:
            return False, "firebase_unconfigured"
        try:
            from firebase_admin import messaging

            message = messaging.Message(
                notification=messaging.Notification(title=title, body=body),
                data=data or {},
                token=fcm_token,
            )
            messaging.send(message, app=app)
            return True, "sent"
        except Exception as exc:
            err_name = type(exc).__name__
            logger.warning("FCM delivery failed: %s", err_name)
            if "Unregistered" in err_name or "InvalidArgument" in err_name:
                return False, "invalid_token"
            return False, "delivery_failed"

    def send_wakeup_data_push(
        self,
        *,
        fcm_token: str,
        data: dict[str, str],
    ) -> tuple[bool, str]:
        """
        Send a high-priority data-only FCM message so Android wakes up
        UmrnMessagingService even when the screen is locked / in Doze mode.
        """
        app = self._ensure_initialized()
        if app is None:
            return False, "firebase_unconfigured"
        try:
            from firebase_admin import messaging

            message = messaging.Message(
                data=data,
                token=fcm_token,
                android=messaging.AndroidConfig(priority="high"),
            )
            messaging.send(message, app=app)
            return True, "sent"
        except Exception as exc:
            err_name = type(exc).__name__
            logger.warning("FCM wake-up push failed: %s", err_name)
            if "Unregistered" in err_name or "InvalidArgument" in err_name:
                return False, "invalid_token"
            return False, "delivery_failed"


firebase_client = FirebaseClient()
