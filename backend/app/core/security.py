import base64
import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import jwt
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519, padding, rsa

from app.core.config import get_settings
from app.core.exceptions import AuthenticationError


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def generate_uuid() -> str:
    return str(uuid.uuid4())


def generate_device_public_id() -> str:
    return f"UMRN-DEV-{secrets.token_hex(4).upper()}"


def compute_device_ble_beacon_id(device_id: str) -> str:
    """Derive deterministic 12-byte HMAC BLE beacon tag (`umrnble-<24hex>`) for offline crowd discovery."""
    settings = get_settings()
    digest = hmac.new(
        settings.jwt_secret_key.encode("utf-8"),
        f"umrn_ble_v1:{device_id}".encode("utf-8"),
        hashlib.sha256,
    ).digest()[:12]
    return f"umrnble-{digest.hex()}"


def generate_recovery_codes(count: int = 1) -> list[str]:
    """Generate human-readable cryptographically random 4-letter UMRN recovery codes."""
    codes = []
    alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    for _ in range(count):
        part = "".join(secrets.choice(alphabet) for _ in range(4))
        codes.append(f"UMRN-{part}")
    return codes


def hash_secret_with_salt(secret_value: str, salt: Optional[str] = None) -> tuple[str, str]:
    """Return (salted_hash_hex, salt_hex) using PBKDF2-HMAC-SHA256."""
    used_salt = salt or secrets.token_hex(16)
    derived = hashlib.pbkdf2_hmac(
        "sha256",
        secret_value.strip().upper().encode("utf-8"),
        used_salt.encode("utf-8"),
        200_000,
    )
    return derived.hex(), used_salt


def verify_salted_secret(secret_value: str, expected_hash: str, salt: str) -> bool:
    computed, _ = hash_secret_with_salt(secret_value, salt=salt)
    return hmac.compare_digest(computed, expected_hash)


def hash_token_sha256(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_access_token(
    *,
    subject_user_id: str,
    session_id: str,
    phone_e164: Optional[str] = None,
    extra_claims: Optional[dict[str, Any]] = None,
) -> tuple[str, str, datetime]:
    settings = get_settings()
    now = utc_now()
    expires_at = now + timedelta(minutes=settings.access_token_expire_minutes)
    jti = generate_uuid()
    payload: dict[str, Any] = {
        "sub": subject_user_id,
        "sid": session_id,
        "jti": jti,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }
    if phone_e164:
        payload["phone"] = phone_e164
    if extra_claims:
        payload.update(extra_claims)

    encoded = jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
    return encoded, jti, expires_at


def create_refresh_token(*, subject_user_id: str, session_id: str) -> tuple[str, str, datetime]:
    settings = get_settings()
    now = utc_now()
    expires_at = now + timedelta(days=settings.refresh_token_expire_days)
    jti = generate_uuid()
    payload = {
        "sub": subject_user_id,
        "sid": session_id,
        "jti": jti,
        "type": "refresh",
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }
    encoded = jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
    return encoded, jti, expires_at


def decode_jwt_token(token: str, expected_type: str = "access") -> dict[str, Any]:
    settings = get_settings()
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret_key,
            algorithms=[settings.jwt_algorithm],
            options={"require": ["sub", "sid", "jti", "exp", "type"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise AuthenticationError("Session token has expired.", code="TOKEN_EXPIRED") from exc
    except jwt.InvalidTokenError as exc:
        raise AuthenticationError("Invalid authentication token.", code="INVALID_TOKEN") from exc

    if payload.get("type") != expected_type:
        raise AuthenticationError("Invalid token type.", code="INVALID_TOKEN_TYPE")
    return payload


def verify_device_public_key_signature(
    *,
    public_key_pem: str,
    message_bytes: bytes,
    signature_b64: str,
) -> bool:
    """
    Verify an asymmetric signature produced by the enrolled device's private key.
    Supports Ed25519, ECDSA (P-256/P-384), and RSA-SHA256 public keys.
    The backend NEVER stores private keys.
    """
    try:
        signature = base64.b64decode(signature_b64, validate=True)
        pub_key = serialization.load_pem_public_key(public_key_pem.encode("utf-8"))
    except Exception:
        return False

    try:
        if isinstance(pub_key, ed25519.Ed25519PublicKey):
            pub_key.verify(signature, message_bytes)
            return True
        if isinstance(pub_key, ec.EllipticCurvePublicKey):
            pub_key.verify(signature, message_bytes, ec.ECDSA(hashes.SHA256()))
            return True
        if isinstance(pub_key, rsa.RSAPublicKey):
            pub_key.verify(signature, message_bytes, padding.PKCS1v15(), hashes.SHA256())
            return True
        return False
    except InvalidSignature:
        return False
    except Exception:
        return False
