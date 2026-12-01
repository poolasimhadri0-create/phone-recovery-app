from datetime import datetime, timezone

from tests.conftest import generate_ed25519_pem_pair


def _register_user(client, token: str) -> str:
    resp = client.post(
        "/api/v1/auth/register",
        json={"firebase_token": token, "accepted_terms": True},
    )
    assert resp.status_code == 201
    return resp.json()["access_token"]


def test_ai_assistant_cross_account_blocked_and_safe_fallback(client):
    token_a = _register_user(client, "firebase-token-user-a")
    token_b = _register_user(client, "firebase-token-user-b")
    _, pub_pem = generate_ed25519_pem_pair()

    enroll = client.post(
        "/api/v1/devices/enroll",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"device_name": "OnePlus 13", "public_key": pub_pem},
    )
    device_id = enroll.json()["device_id"]

    # User B cannot query AI assistant with User A's device_id
    cross_ai = client.post(
        "/api/v1/assistant/chat",
        headers={"Authorization": f"Bearer {token_b}"},
        json={"message": "Where is this phone?", "device_id": device_id},
    )
    assert cross_ai.status_code == 403

    # User A gets honest response when no coordinates exist (never fabricates location)
    ok_ai = client.post(
        "/api/v1/assistant/chat",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "message": "What should I do if my SIM is removed?",
            "device_id": device_id,
        },
    )
    assert ok_ai.status_code == 200
    data = ok_ai.json()
    assert data["fallback_used"] is True
    assert "No location coordinates are recorded yet" in data["reply"]
    assert "SIM" in data["reply"]


def test_offline_discovery_unverified_and_privacy_deletion(client):
    token_a = _register_user(client, "firebase-token-user-a")

    report = client.post(
        "/api/v1/discovery/reports",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "ephemeral_identifier": "eph-ble-id-000123",
            "reporter_pseudonym": "helper-node-xyz",
            "report_nonce": "bt-nonce-0001",
            "encrypted_payload": "ciphertext-base64-payload",
            "integrity_mac": "hmac-sha256-placeholder-1234",
            "approx_latitude": 17.44,
            "approx_longitude": 78.37,
            "observed_at": datetime.now(timezone.utc).isoformat(),
        },
    )
    assert report.status_code == 202
    assert report.json()["is_verified_report"] is False

    # Duplicate discovery nonce rejected
    dup = client.post(
        "/api/v1/discovery/reports",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "ephemeral_identifier": "eph-ble-id-000123",
            "reporter_pseudonym": "helper-node-xyz",
            "report_nonce": "bt-nonce-0001",
            "encrypted_payload": "ciphertext-base64-payload",
            "integrity_mac": "hmac-sha256-placeholder-1234",
            "observed_at": datetime.now(timezone.utc).isoformat(),
        },
    )
    assert dup.status_code == 409

    # Privacy export & account deletion
    export = client.get("/api/v1/privacy/export", headers={"Authorization": f"Bearer {token_a}"})
    assert export.status_code == 200

    delete_acc = client.delete("/api/v1/privacy/account", headers={"Authorization": f"Bearer {token_a}"})
    assert delete_acc.status_code == 204

    after_del = client.get("/api/v1/devices", headers={"Authorization": f"Bearer {token_a}"})
    assert after_del.status_code == 401

    # Re-registering with the same phone number after account deletion must succeed cleanly
    re_reg = client.post(
        "/api/v1/auth/register",
        json={"firebase_token": "firebase-token-user-a", "accepted_terms": True},
    )
    assert re_reg.status_code == 201
