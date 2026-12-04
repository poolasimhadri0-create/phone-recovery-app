from app.core.logging import redact_sensitive_dict
from app.core.security import generate_recovery_codes, hash_secret_with_salt, verify_salted_secret


def test_recovery_code_salted_hashing_and_single_verify():
    codes = generate_recovery_codes(4)
    assert len(codes) == 4
    assert all(c.startswith("UMRN-") and len(c) == 9 and c[5:].isalpha() for c in codes)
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

    # 3. Generate permanent letters-only UMRN recovery code
    codes_resp = client.post(
        "/api/v1/auth/recovery-codes",
        headers={"Authorization": f"Bearer {access_a2}"},
    )
    assert codes_resp.status_code == 200
    first_code = codes_resp.json()["codes"][0]
    assert first_code.replace("-", "").isalpha()

    # 4. Recover account using UMRN code (with explicit revoke_existing_sessions=True check)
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

    # Old session token revoked only when revoke_existing_sessions=True
    old_check = client.get("/api/v1/devices", headers={"Authorization": f"Bearer {access_a2}"})
    assert old_check.status_code == 401

    # Reusing the same UMRN recovery code (even just 4 letters without UMRN- prefix) must succeed!
    reuse = client.post(
        "/api/v1/auth/recovery",
        json={
            "method": "recovery_code",
            "phone_e164": "+919876543210",
            "recovery_code": first_code.removeprefix("UMRN-"),
        },
    )
    assert reuse.status_code == 200

    # Recovery code with digits must be rejected
    bad_digits = client.post(
        "/api/v1/auth/recovery",
        json={
            "method": "recovery_code",
            "phone_e164": "+919876543210",
            "recovery_code": "UMRN-1234-5678",
        },
    )
    assert bad_digits.status_code == 401

    # 5. Logout revokes active session
    out = client.post(
        "/api/v1/auth/logout",
        json={"revoke_all_sessions": False},
        headers={"Authorization": f"Bearer {recovered_access}"},
    )
    assert out.status_code == 204
    after_logout = client.get("/api/v1/devices", headers={"Authorization": f"Bearer {recovered_access}"})
    assert after_logout.status_code == 401


def test_custom_recovery_code_pin_set_and_recover(client):
    reg = client.post(
        "/api/v1/auth/register",
        json={"firebase_token": "firebase-token-user-a", "accepted_terms": True},
    )
    assert reg.status_code == 201
    access_token = reg.json()["access_token"]

    # Reject too-short or invalid symbol codes
    short_resp = client.post(
        "/api/v1/auth/recovery-codes/custom",
        headers={"Authorization": f"Bearer {access_token}"},
        json={"code": "123"},
    )
    assert short_resp.status_code == 422

    # User sets an easy-to-remember custom numeric PIN
    custom_resp = client.post(
        "/api/v1/auth/recovery-codes/custom",
        headers={"Authorization": f"Bearer {access_token}"},
        json={"code": "258099"},
    )
    assert custom_resp.status_code == 200
    assert custom_resp.json()["codes"] == ["258099"]

    # Sign in from another mobile using registered phone + custom numeric PIN
    rec = client.post(
        "/api/v1/auth/recovery",
        json={
            "method": "recovery_code",
            "phone_e164": "+919876543210",
            "recovery_code": "258099",
        },
    )
    assert rec.status_code == 200
    assert rec.json()["access_token"]

    # Update custom code to a mixed alphanumeric code; old PIN stops working
    custom_resp2 = client.post(
        "/api/v1/auth/recovery-codes/custom",
        headers={"Authorization": f"Bearer {access_token}"},
        json={"code": "ravi24"},
    )
    assert custom_resp2.status_code == 200
    assert custom_resp2.json()["codes"] == ["RAVI24"]

    old_pin_fail = client.post(
        "/api/v1/auth/recovery",
        json={
            "method": "recovery_code",
            "phone_e164": "+919876543210",
            "recovery_code": "258099",
        },
    )
    assert old_pin_fail.status_code == 401

    rec2 = client.post(
        "/api/v1/auth/recovery",
        json={
            "method": "recovery_code",
            "phone_e164": "+919876543210",
            "recovery_code": "ravi24",
        },
    )
    assert rec2.status_code == 200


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


def test_websocket_whatsapp_client_payload(monkeypatch):
    from app.core.config import get_settings
    from app.integrations.whatsapp.whatsapp_client import whatsapp_otp_client
    from app.integrations.whatsapp.ws_gateway import whatsapp_ws_gateway

    settings = get_settings()
    monkeypatch.setattr(settings, "whatsapp_provider", "websocket")

    calls = []

    def fake_send_sync(*, phone_e164: str, message: str) -> str:
        calls.append((phone_e164, message))
        return "3EB0WS123"

    monkeypatch.setattr(whatsapp_ws_gateway, "send_text_sync", fake_send_sync)
    provider = whatsapp_otp_client.send_otp(phone_e164="+919000495107", otp_code="654321")
    assert provider == "websocket"
    assert calls[0][0] == "+919000495107"
    assert "654321" in calls[0][1]


def test_whatsapp_otp_websocket_endpoint_flow(client, monkeypatch):
    from app.core.config import get_settings
    from app.integrations.whatsapp.whatsapp_client import whatsapp_otp_client

    settings = get_settings()
    monkeypatch.setattr(settings, "whatsapp_provider", "websocket")

    captured = {}

    async def fake_send_async(*, phone_e164: str, otp_code: str) -> str:
        captured["phone"] = phone_e164
        captured["otp"] = otp_code
        return "websocket"

    monkeypatch.setattr(whatsapp_otp_client, "send_otp_async", fake_send_async)

    with client.websocket_connect("/api/v1/auth/whatsapp-otp/ws") as ws:
        ws.send_json({"action": "request_otp", "phone_e164": "+919876543210"})
        msg1 = ws.receive_json()
        assert msg1["status"] == "sending"
        msg2 = ws.receive_json()
        assert msg2["status"] == "sent"
        assert msg2["provider"] == "websocket"
        assert "otp" not in msg2
        challenge_id = msg2["challenge_id"]

    verified = client.post(
        "/api/v1/auth/whatsapp-otp/verify",
        json={
            "phone_e164": "+919876543210",
            "otp": captured["otp"],
            "challenge_id": challenge_id,
        },
    )
    assert verified.status_code == 200
    assert verified.json()["user"]["unused_recovery_codes_count"] == 0


def test_twilio_whatsapp_client_content_sid_payload(monkeypatch):
    import json
    import httpx
    from app.core.config import get_settings
    from app.integrations.whatsapp.whatsapp_client import whatsapp_otp_client

    settings = get_settings()
    monkeypatch.setattr(settings, "whatsapp_provider", "twilio")
    monkeypatch.setattr(settings, "twilio_account_sid", "AC123")
    monkeypatch.setattr(settings, "twilio_auth_token", "tok123")
    monkeypatch.setattr(settings, "twilio_whatsapp_from", "+14155238886")
    monkeypatch.setattr(settings, "twilio_content_sid", "HX1234567890")

    calls = []

    class FakeResp:
        status_code = 201
        text = '{"sid":"SM123"}'

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, auth=None, data=None):
            calls.append((url, auth, data))
            return FakeResp()

    monkeypatch.setattr(httpx, "Client", FakeClient)
    provider = whatsapp_otp_client.send_otp(phone_e164="+919000495107", otp_code="654321")
    assert provider == "twilio"
    assert calls[0][2]["From"] == "whatsapp:+14155238886"
    assert calls[0][2]["To"] == "whatsapp:+919000495107"
    assert calls[0][2]["ContentSid"] == "HX1234567890"
    assert json.loads(calls[0][2]["ContentVariables"]) == {"1": "UMRN", "2": "654321"}


def test_twilio_sms_and_email_otp_flows(client, monkeypatch):
    import httpx
    from app.core.config import get_settings
    from app.integrations.email.email_client import email_otp_client
    from app.integrations.whatsapp.whatsapp_client import whatsapp_otp_client

    settings = get_settings()
    monkeypatch.setattr(settings, "whatsapp_provider", "twilio_sms")
    monkeypatch.setattr(settings, "twilio_account_sid", "AC123")
    monkeypatch.setattr(settings, "twilio_auth_token", "tok123")
    monkeypatch.setattr(settings, "twilio_sms_from", "+17372212163")
    monkeypatch.setattr(settings, "twilio_content_sid", "")

    sms_calls = []

    class FakeResp:
        status_code = 201
        text = '{"sid":"SM_SMS_1"}'

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, auth=None, data=None):
            sms_calls.append(data)
            return FakeResp()

    monkeypatch.setattr(httpx, "Client", FakeClient)
    provider = whatsapp_otp_client.send_otp(phone_e164="+919000495107", otp_code="112233")
    assert provider == "twilio_sms"
    assert sms_calls[0]["From"] == "+17372212163"
    assert sms_calls[0]["To"] == "+919000495107"
    assert "112233" in sms_calls[0]["Body"]

    captured_email = {}

    def fake_email_send(*, to_email: str, otp_code: str) -> str:
        captured_email["to"] = to_email
        captured_email["otp"] = otp_code
        return "smtp"

    monkeypatch.setattr(email_otp_client, "send_otp", fake_email_send)
    with client.websocket_connect("/api/v1/auth/email-otp/ws") as ws:
        ws.send_json({"action": "request_otp", "phone_e164": "+919876543210", "email": "user@example.com"})
        assert ws.receive_json()["status"] == "sending"
        sent = ws.receive_json()
        assert sent["status"] == "sent"
        assert sent["provider"] == "smtp"
        challenge_id = sent["challenge_id"]

    verified = client.post(
        "/api/v1/auth/email-otp/verify",
        json={
            "phone_e164": "+919876543210",
            "email": "user@example.com",
            "otp": captured_email["otp"],
            "challenge_id": challenge_id,
        },
    )
    assert verified.status_code == 200
    assert "access_token" in verified.json()


def test_twilio_verify_sms_flow(client, monkeypatch):
    import httpx
    from app.core.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "whatsapp_provider", "twilio_verify")
    monkeypatch.setattr(settings, "twilio_account_sid", "AC123")
    monkeypatch.setattr(settings, "twilio_auth_token", "tok123")
    monkeypatch.setattr(settings, "twilio_verify_service_sid", "VA123")

    calls = []

    class FakeResp:
        def __init__(self, status_code: int, text: str, payload: dict):
            self.status_code = status_code
            self.text = text
            self._payload = payload

        def json(self):
            return self._payload

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, auth=None, data=None):
            calls.append((url, data))
            if url.endswith("/Verifications"):
                return FakeResp(201, '{"status":"pending"}', {"status": "pending"})
            return FakeResp(200, '{"status":"approved","valid":true}', {"status": "approved", "valid": True})

    monkeypatch.setattr(httpx, "Client", FakeClient)

    with client.websocket_connect("/api/v1/auth/whatsapp-otp/ws") as ws:
        ws.send_json({"action": "request_otp", "phone_e164": "+919876543210"})
        assert ws.receive_json()["status"] == "sending"
        sent = ws.receive_json()
        assert sent["status"] == "sent"
        assert sent["provider"] == "twilio_verify"
        challenge_id = sent["challenge_id"]

    verified = client.post(
        "/api/v1/auth/whatsapp-otp/verify",
        json={
            "phone_e164": "+919876543210",
            "otp": "654321",
            "challenge_id": challenge_id,
        },
    )
    assert verified.status_code == 200
    assert "access_token" in verified.json()
    assert calls[0][0].endswith("/VA123/Verifications")
    assert calls[1][0].endswith("/VA123/VerificationCheck")
