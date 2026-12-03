import base64
from datetime import datetime, timezone

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec

from app.core.rate_limit import rate_limiter
from tests.conftest import generate_ed25519_pem_pair


def _register(client, token: str) -> str:
    resp = client.post(
        "/api/v1/auth/register",
        json={"firebase_token": token, "accepted_terms": True},
    )
    assert resp.status_code == 201
    return resp.json()["access_token"]


def test_health_and_ready_endpoints(client):
    h = client.get("/health")
    assert h.status_code == 200
    assert h.json()["status"] == "ok"

    r = client.get("/ready")
    assert r.status_code == 200
    assert r.json()["database"] == "connected"


def test_firebase_verify_login_and_passkey_recovery(client, db_session):
    # First verify creates user if not yet registered
    v1 = client.post(
        "/api/v1/auth/verify",
        json={"firebase_token": "firebase-token-user-a", "trusted_device_label": "Pixel Browser"},
    )
    assert v1.status_code == 200
    user_id = v1.json()["user"]["id"]

    # Enable passkey on user record with Ed25519 public key
    priv_key, pub_pem = generate_ed25519_pem_pair()
    from app.repositories.user_repository import UserRepository

    user = UserRepository(db_session).get_by_id(user_id)
    user.passkey_enabled = True
    user.webauthn_credential_id = "cred-passkey-1"
    user.webauthn_public_key = pub_pem
    db_session.commit()

    challenge = "server-challenge-xyz-999"
    bad_rec = client.post(
        "/api/v1/auth/recovery",
        json={
            "method": "passkey_assertion",
            "phone_e164": "+919876543210",
            "webauthn_credential_id": "cred-passkey-1",
            "webauthn_challenge": challenge,
            "webauthn_signature_b64": base64.b64encode(b"bad-sig").decode("utf-8"),
        },
    )
    assert bad_rec.status_code == 401

    valid_sig = base64.b64encode(priv_key.sign(challenge.encode("utf-8"))).decode("utf-8")
    good_rec = client.post(
        "/api/v1/auth/recovery",
        json={
            "method": "passkey_assertion",
            "phone_e164": "+919876543210",
            "webauthn_credential_id": "cred-passkey-1",
            "webauthn_challenge": challenge,
            "webauthn_signature_b64": valid_sig,
        },
    )
    assert good_rec.status_code == 200
    assert "access_token" in good_rec.json()


def test_device_list_scoping_delete_revocation_notifications_and_security_events(client):
    token_a = _register(client, "firebase-token-user-a")
    token_b = _register(client, "firebase-token-user-b")
    _, pub_pem = generate_ed25519_pem_pair()

    # Duplicate public key check
    e1 = client.post(
        "/api/v1/devices/enroll",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"device_name": "Phone A1", "public_key": pub_pem},
    )
    assert e1.status_code == 201
    device_id = e1.json()["device_id"]

    dup = client.post(
        "/api/v1/devices/enroll",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"device_name": "Phone A1 Duplicate", "public_key": pub_pem},
    )
    assert dup.status_code == 409

    # User B sees 0 devices
    list_b = client.get("/api/v1/devices", headers={"Authorization": f"Bearer {token_b}"})
    assert list_b.status_code == 200
    assert list_b.json()["total"] == 0

    # Register FCM push token and list notifications & security events
    reg_tok = client.post(
        "/api/v1/notifications/register-token",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"fcm_token": "fcm-token-abcdef1234567890", "device_id": device_id, "platform": "android"},
    )
    assert reg_tok.status_code == 201
    assert reg_tok.json()["is_active"] is True

    notifs = client.get("/api/v1/notifications", headers={"Authorization": f"Bearer {token_a}"})
    assert notifs.status_code == 200
    assert len(notifs.json()) >= 1

    sec_events = client.get("/api/v1/security/events", headers={"Authorization": f"Bearer {token_a}"})
    assert sec_events.status_code == 200
    assert any(evt["event_type"] == "DEVICE_ENROLLED" for evt in sec_events.json())

    # Offline discovery report retrieval scoped to owner
    client.post(
        "/api/v1/discovery/reports",
        headers={"Authorization": f"Bearer {token_b}"},
        json={
            "ephemeral_identifier": "eph-ble-owner-check",
            "reporter_pseudonym": "helper-1",
            "report_nonce": "nonce-disc-100",
            "encrypted_payload": "encrypted-blob-123456",
            "integrity_mac": "mac-value-1234567890",
            "observed_at": datetime.now(timezone.utc).isoformat(),
        },
    )
    disc_b = client.get(
        f"/api/v1/discovery/devices/{device_id}?ephemeral_identifier=eph-ble-owner-check",
        headers={"Authorization": f"Bearer {token_b}"},
    )
    assert disc_b.status_code == 403

    disc_a = client.get(
        f"/api/v1/discovery/devices/{device_id}?ephemeral_identifier=eph-ble-owner-check",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert disc_a.status_code == 200
    assert disc_a.json()["reports"][0]["is_verified_report"] is False

    # Delete device and confirm it cannot be accessed anymore
    deleted = client.delete(
        f"/api/v1/devices/{device_id}",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert deleted.status_code == 204
    after_del = client.get(
        f"/api/v1/devices/{device_id}",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert after_del.status_code == 404


def test_location_payload_limit_and_rate_limiting(client):
    token_a = _register(client, "firebase-token-user-a")
    _, pub_pem = generate_ed25519_pem_pair()
    enroll = client.post(
        "/api/v1/devices/enroll",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"device_name": "Rate Test Phone", "public_key": pub_pem},
    )
    device_id = enroll.json()["device_id"]

    # Oversized payload (>4096 bytes) rejected
    huge_meta = {"blob": "x" * 5000}
    oversized = client.post(
        f"/api/v1/devices/{device_id}/location",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "latitude": 17.44,
            "longitude": 78.37,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "source": "GPS",
            "nonce": "nonce-huge-1",
            "metadata": huge_meta,
        },
    )
    assert oversized.status_code == 422
    assert oversized.json()["code"] == "PAYLOAD_TOO_LARGE"

    # Recovery endpoint rate-limiting (5/min)
    rate_limiter.reset_for_tests()
    for _ in range(5):
        r = client.post(
            "/api/v1/auth/recovery",
            json={
                "method": "recovery_code",
                "phone_e164": "+919876543210",
                "recovery_code": "UMRN-FAKE-0000",
            },
        )
        assert r.status_code == 401
    blocked = client.post(
        "/api/v1/auth/recovery",
        json={
            "method": "recovery_code",
            "phone_e164": "+919876543210",
            "recovery_code": "UMRN-FAKE-0000",
        },
    )
    assert blocked.status_code == 429

    # Different phone on the same shared IP/CG-NAT must NOT be blocked by User A's attempts
    other_user = client.post(
        "/api/v1/auth/recovery",
        json={
            "method": "recovery_code",
            "phone_e164": "+919111222333",
            "recovery_code": "UMRN-FAKE-0000",
        },
    )
    assert other_user.status_code == 401
