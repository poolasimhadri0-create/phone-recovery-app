from app.core.logging import redact_sensitive_dict
from app.core.security import generate_recovery_codes, hash_secret_with_salt, verify_salted_secret


def test_recovery_code_salted_hashing_and_single_verify():
    codes = generate_recovery_codes(4)
    assert len(codes) == 4
    code_hash, salt = hash_secret_with_salt(codes[0])
    assert codes[0] not in code_hash
    assert verify_salted_secret(codes[0], code_hash, salt) is True
    assert verify_salted_secret("UMRN-WRONG-CODE", code_hash, salt) is False


def test_logging_redaction_strips_secrets():
    payload = {
        "password": "my-secret-password",
        "otp": "123456",
        "recovery_code": "UMRN-ABCD-EFGH",
        "header": "Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig",
        "safe_field": "visible",
    }
    redacted = redact_sensitive_dict(payload)
    assert redacted["password"] == "[REDACTED]"
    assert redacted["otp"] == "[REDACTED]"
    assert redacted["recovery_code"] == "[REDACTED]"
    assert "[REDACTED]" in redacted["header"]
    assert redacted["safe_field"] == "visible"


def test_firebase_register_verify_refresh_logout_and_recovery_reuse_blocked(client):
    # 1. Register User A via Firebase ID token
    reg = client.post(
        "/api/v1/auth/register",
        json={"firebase_token": "firebase-token-user-a", "accepted_terms": True},
    )
    assert reg.status_code == 201
    tokens = reg.json()
    access_a = tokens["access_token"]
    refresh_a = tokens["refresh_token"]

    # 2. Refresh token rotates session
    ref = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_a})
    assert ref.status_code == 200
    access_a2 = ref.json()["access_token"]

    # Reusing rotated refresh token must fail
    ref_replay = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_a})
    assert ref_replay.status_code == 401

    # 3. Generate recovery codes (single-use)
    codes_resp = client.post(
        "/api/v1/auth/recovery-codes",
        headers={"Authorization": f"Bearer {access_a2}"},
    )
    assert codes_resp.status_code == 200
    first_code = codes_resp.json()["codes"][0]

    # 4. Recover account using single-use recovery code (revokes existing sessions)
    rec = client.post(
        "/api/v1/auth/recovery",
        json={
            "method": "recovery_code",
            "phone_e164": "+919876543210",
            "recovery_code": first_code,
            "revoke_existing_sessions": True,
        },
    )
    assert rec.status_code == 200
    recovered_access = rec.json()["access_token"]

    # Old session token must now be revoked
    old_check = client.get("/api/v1/devices", headers={"Authorization": f"Bearer {access_a2}"})
    assert old_check.status_code == 401

    # Reusing the same recovery code must fail
    reuse = client.post(
        "/api/v1/auth/recovery",
        json={
            "method": "recovery_code",
            "phone_e164": "+919876543210",
            "recovery_code": first_code,
        },
    )
    assert reuse.status_code == 401

    # 5. Logout revokes active session
    out = client.post(
        "/api/v1/auth/logout",
        json={"revoke_all_sessions": False},
        headers={"Authorization": f"Bearer {recovered_access}"},
    )
    assert out.status_code == 204
    after_logout = client.get("/api/v1/devices", headers={"Authorization": f"Bearer {recovered_access}"})
    assert after_logout.status_code == 401


def test_expired_jwt_token_and_openapi_schema(client):
    import jwt as pyjwt
    from datetime import datetime, timedelta, timezone
    from app.core.config import get_settings

    settings = get_settings()
    expired_payload = {
        "sub": "user-1",
        "sid": "session-1",
        "jti": "jti-1",
        "type": "access",
        "exp": int((datetime.now(timezone.utc) - timedelta(minutes=5)).timestamp()),
    }
    expired_token = pyjwt.encode(expired_payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
    resp = client.get("/api/v1/devices", headers={"Authorization": f"Bearer {expired_token}"})
    assert resp.status_code == 401
    assert resp.json()["code"] == "TOKEN_EXPIRED"

    openapi = client.get("/openapi.json")
    assert openapi.status_code == 200
    assert "/api/v1/devices/{device_id}/location" in openapi.json()["paths"]


def test_dev_otp_blocked_by_default_and_works_when_explicitly_enabled(client, monkeypatch):
    from app.core.config import get_settings

    settings = get_settings()
    # Must strictly block dev-otp when disabled OR in production
    monkeypatch.setattr(settings, "allow_unverified_dev_auth", False)
    blocked = client.post("/api/v1/auth/dev-otp/request", json={"phone_e164": "+919876543210"})
    assert blocked.status_code == 403

    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "allow_unverified_dev_auth", True)
    blocked_prod = client.post("/api/v1/auth/dev-otp/request", json={"phone_e164": "+919876543210"})
    assert blocked_prod.status_code == 403

    monkeypatch.setattr(settings, "app_env", "development")
    monkeypatch.setattr(settings, "allow_unverified_dev_auth", True)

    issued = client.post("/api/v1/auth/dev-otp/request", json={"phone_e164": "+919876543210"})
    assert issued.status_code == 200
    data = issued.json()

    verified = client.post(
        "/api/v1/auth/dev-otp/verify",
        json={
            "phone_e164": "+919876543210",
            "otp": data["dev_otp_code"],
            "challenge_id": data["challenge_id"],
        },
    )
    assert verified.status_code == 200
    assert "access_token" in verified.json()


def test_whatsapp_otp_unconfigured_and_verified_flow(client, monkeypatch):
    from app.core.config import get_settings
    from app.integrations.whatsapp.whatsapp_client import whatsapp_otp_client

    settings = get_settings()
    monkeypatch.setattr(settings, "whatsapp_provider", "none")
    missing = client.post("/api/v1/auth/whatsapp-otp/request", json={"phone_e164": "+919876543210"})
    assert missing.status_code == 502
    assert missing.json()["code"] == "WHATSAPP_NOT_CONFIGURED"

    captured = {}

    def fake_send(*, phone_e164: str, otp_code: str) -> str:
        captured["phone"] = phone_e164
        captured["otp"] = otp_code
        return "twilio"

    monkeypatch.setattr(whatsapp_otp_client, "send_otp", fake_send)

    sent = client.post("/api/v1/auth/whatsapp-otp/request", json={"phone_e164": "+919876543210"})
    assert sent.status_code == 200
    payload = sent.json()
    # Must never expose raw OTP in response
    assert "otp" not in payload and "dev_otp_code" not in payload
    assert payload["provider"] == "twilio"

    verified = client.post(
        "/api/v1/auth/whatsapp-otp/verify",
        json={
            "phone_e164": "+919876543210",
            "otp": captured["otp"],
            "challenge_id": payload["challenge_id"],
        },
    )
    assert verified.status_code == 200
    assert "access_token" in verified.json()

    # Reusing the same WhatsApp challenge must fail
    reuse = client.post(
        "/api/v1/auth/whatsapp-otp/verify",
        json={
            "phone_e164": "+919876543210",
            "otp": captured["otp"],
            "challenge_id": payload["challenge_id"],
        },
    )
    assert reuse.status_code == 401


def test_green_api_whatsapp_client_payload(monkeypatch):
    import httpx
    from app.core.config import get_settings
    from app.integrations.whatsapp.whatsapp_client import whatsapp_otp_client

    settings = get_settings()
    monkeypatch.setattr(settings, "whatsapp_provider", "green_api")
    monkeypatch.setattr(settings, "green_api_url", "https://7103.api.greenapi.com")
    monkeypatch.setattr(settings, "green_api_id_instance", "7103123456")
    monkeypatch.setattr(settings, "green_api_token_instance", "secret-token")

    calls = []

    class FakeResp:
        status_code = 200
        text = '{"idMessage":"3EB0123"}'

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, json=None):
            calls.append((url, json))
            return FakeResp()

    monkeypatch.setattr(httpx, "Client", FakeClient)
    provider = whatsapp_otp_client.send_otp(phone_e164="+919000495107", otp_code="654321")
    assert provider == "green_api"
    assert calls[0][0] == "https://7103.api.greenapi.com/waInstance7103123456/sendMessage/secret-token"
    assert calls[0][1]["chatId"] == "919000495107@c.us"
    assert "654321" in calls[0][1]["message"]


def test_local_gateway_whatsapp_client_payload(monkeypatch):
    import httpx
    from app.core.config import get_settings
    from app.integrations.whatsapp.whatsapp_client import whatsapp_otp_client

    settings = get_settings()
    monkeypatch.setattr(settings, "whatsapp_provider", "local_gateway")
    monkeypatch.setattr(settings, "whatsapp_gateway_url", "http://127.0.0.1:3001")
    monkeypatch.setattr(settings, "whatsapp_gateway_token", "gw-secret")

    calls = []

    class FakeResp:
        status_code = 200
        text = '{"ok":true,"message_id":"BAE5123"}'

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers=None, json=None):
            calls.append((url, headers, json))
            return FakeResp()

    monkeypatch.setattr(httpx, "Client", FakeClient)
    provider = whatsapp_otp_client.send_otp(phone_e164="+919000495107", otp_code="654321")
    assert provider == "local_gateway"
    assert calls[0][0] == "http://127.0.0.1:3001/send-otp"
    assert calls[0][1]["X-Gateway-Token"] == "gw-secret"
    assert calls[0][2]["phone_e164"] == "+919000495107"
    assert "654321" in calls[0][2]["message"]
