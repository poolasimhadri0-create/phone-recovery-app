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

    # Enrolled device gets a deterministic 12-byte BLE beacon ID (`umrnble-<24hex>`)
    _, ble_pub = generate_ed25519_pem_pair()
    ble_dev = client.post(
        "/api/v1/devices/enroll",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"device_name": "BLE Beacon Phone", "public_key": ble_pub},
    )
    assert ble_dev.status_code == 201
    ble_device_id = ble_dev.json()["device_id"]
    ble_beacon_id = ble_dev.json()["ble_beacon_id"]
    assert ble_beacon_id.startswith("umrnble-")
    assert len(ble_beacon_id) == 32  # umrnble- + 24 hex chars (12 bytes)

    # Helper user B spots User A's offline phone over BLE and uploads unverified proximity report
    token_b = _register_user(client, "firebase-token-user-b")
    helper_spot = client.post(
        "/api/v1/discovery/reports",
        headers={"Authorization": f"Bearer {token_b}"},
        json={
            "ephemeral_identifier": ble_beacon_id,
            "reporter_pseudonym": "helper-userb-01",
            "report_nonce": "bt-nonce-helper-01",
            "encrypted_payload": "ble-crowd-spot-encrypted-payload",
            "integrity_mac": "sha256-mac-placeholder-1234",
            "approx_latitude": 12.9716,
            "approx_longitude": 77.5946,
            "observed_at": datetime.now(timezone.utc).isoformat(),
        },
    )
    assert helper_spot.status_code == 202

    # Owner A queries discovery reports without needing to manually supply ephemeral_identifier
    owner_reports = client.get(
        f"/api/v1/discovery/devices/{ble_device_id}",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert owner_reports.status_code == 200
    assert len(owner_reports.json()["reports"]) == 1
    assert owner_reports.json()["reports"][0]["approx_latitude"] == 12.9716
    assert owner_reports.json()["reports"][0]["is_verified_report"] is False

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


def test_human_ai_location_address_timing_and_notification_toggle(client, monkeypatch):
    from app.services import assistant_service

    async def fake_geocode(lat: float, lng: float):
        return "Hitech City Road, Madhapur, Hyderabad"

    monkeypatch.setattr(assistant_service, "reverse_geocode_address", fake_geocode)

    token = _register_user(client, "firebase-token-user-a")
    _, pub_pem = generate_ed25519_pem_pair()

    # Default notification preference is ON
    pref0 = client.get("/api/v1/security/notification-settings", headers={"Authorization": f"Bearer {token}"})
    assert pref0.status_code == 200
    assert pref0.json()["notifications_enabled"] is True

    # Turn OFF notifications so routine events don't annoy user
    pref_off = client.patch(
        "/api/v1/security/notification-settings",
        headers={"Authorization": f"Bearer {token}"},
        json={"notifications_enabled": False},
    )
    assert pref_off.status_code == 200
    assert pref_off.json()["notifications_enabled"] is False

    enroll = client.post(
        "/api/v1/devices/enroll",
        headers={"Authorization": f"Bearer {token}"},
        json={"device_name": "OPPO F29", "public_key": pub_pem},
    )
    assert enroll.status_code == 201
    device_id = enroll.json()["device_id"]

    # Zero device notifications emitted while muted
    ev_muted = client.get("/api/v1/security/events", headers={"Authorization": f"Bearer {token}"})
    assert ev_muted.status_code == 200
    assert all(evt["device_id"] != device_id for evt in ev_muted.json())

    # Turn Notifications back ON
    pref_on = client.patch(
        "/api/v1/security/notification-settings",
        headers={"Authorization": f"Bearer {token}"},
        json={"notifications_enabled": True},
    )
    assert pref_on.status_code == 200
    assert pref_on.json()["notifications_enabled"] is True

    # Ingest live location and query human AI Assistant in Tenglish
    ing = client.post(
        f"/api/v1/devices/{device_id}/location",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "latitude": 17.4435,
            "longitude": 78.3772,
            "accuracy": 14.0,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "source": "Fused GPS",
            "nonce": "nonce-ai-human-01",
        },
    )
    assert ing.status_code == 201

    # Routine GPS check-in (Lost Mode OFF) should not spam notifications
    notifs_after_routine = client.get("/api/v1/notifications", headers={"Authorization": f"Bearer {token}"})
    if notifs_after_routine.status_code == 200:
        assert all(n["event_type"] != "LOCATION_UPDATE" for n in notifs_after_routine.json())

    ai_tenglish = client.post(
        "/api/v1/assistant/chat",
        headers={"Authorization": f"Bearer {token}"},
        json={"message": "Na phone ekkada undhi cheppu?", "device_id": device_id},
    )
    assert ai_tenglish.status_code == 200
    reply = ai_tenglish.json()["reply"]
    assert "Em bhayapadaku" in reply
    assert "Hitech City Road, Madhapur, Hyderabad" in reply
    assert "IST" in reply
    assert "maps.google.com/?q=17.443500,78.377200" in reply

    # Friendly English greeting & Telugu well-being replies
    hi_resp = client.post(
        "/api/v1/assistant/chat",
        headers={"Authorization": f"Bearer {token}"},
        json={"message": "Hi", "device_id": device_id},
    )
    assert hi_resp.status_code == 200
    assert "How can I help you" in hi_resp.json()["reply"]

    telugu_resp = client.post(
        "/api/v1/assistant/chat",
        headers={"Authorization": f"Bearer {token}"},
        json={"message": "ela unnav", "device_id": device_id},
    )
    assert telugu_resp.status_code == 200
    assert "Nenu chala bagunnanu" in telugu_resp.json()["reply"]


def test_app_version_metadata_endpoint(client):
    resp = client.get("/api/v1/app/version")
    assert resp.status_code == 200
    data = resp.json()
    assert data["latest_version_code"] >= 6
    assert data["latest_version_name"] == "1.0.6"
    assert data["apk_url"].endswith("/apk")
    assert "direct_release_apk_url" in data
    assert data["force_update"] is False


def test_human_voice_call_session_tools_and_spoken_turn(client, monkeypatch):
    async def fake_synth(text: str, voice_pref: str = "auto"):
        return "ZmFrZS1tcDMtYXVkaW8=", "te-IN-ShrutiNeural" if "te" in voice_pref else "en-IN-NeerjaExpressiveNeural"

    monkeypatch.setattr("app.services.assistant_service.synthesize_speech_base64", fake_synth)

    token_a = _register_user(client, "firebase-token-user-a")
    token_b = _register_user(client, "firebase-token-user-b")
    _, pub_pem = generate_ed25519_pem_pair()

    enroll = client.post(
        "/api/v1/devices/enroll",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"device_name": "OPPO Voice Phone", "public_key": pub_pem},
    )
    assert enroll.status_code == 201
    device_id = enroll.json()["device_id"]

    # Session start returns warm Telugu greeting + audio + tool definitions
    sess = client.post(
        "/api/v1/assistant/voice/session",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"device_id": device_id, "voice_pref": "te-IN", "prefer_realtime": False},
    )
    assert sess.status_code == 200
    sdata = sess.json()
    assert sdata["mode"] == "indian_neural_call"
    assert sdata["voice"] == "te-IN-ShrutiNeural"
    assert sdata["greeting_audio_base64"] == "ZmFrZS1tcDMtYXVkaW8="
    assert any(t["name"] == "enable_lost_mode" for t in sdata["tools"])

    # Spoken turn triggers Lost Mode tool naturally and returns conversational audio + text
    turn = client.post(
        "/api/v1/assistant/voice/turn",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "message": "Na phone lost mode on chey",
            "device_id": device_id,
            "conversation_id": sdata["conversation_id"],
            "voice_pref": "te-IN",
        },
    )
    assert turn.status_code == 200
    tdata = turn.json()
    assert tdata["action_taken"] == "enable_lost_mode"
    assert tdata["audio_base64"] == "ZmFrZS1tcDMtYXVkaW8="
    assert "Lost Mode" in tdata["spoken_text"]
    assert "https://" not in tdata["spoken_text"]

    # Direct voice tool execution cancels Lost Mode cleanly, while cross-user is blocked (403)
    cancel_ok = client.post(
        "/api/v1/assistant/voice/tool",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"tool_name": "cancel_lost_mode", "device_id": device_id},
    )
    assert cancel_ok.status_code == 200
    assert cancel_ok.json()["ok"] is True

    cross_tool = client.post(
        "/api/v1/assistant/voice/tool",
        headers={"Authorization": f"Bearer {token_b}"},
        json={"tool_name": "ping_live_gps", "device_id": device_id},
    )
    assert cross_tool.status_code == 403


def test_general_chatgpt_agent_mode_answers_non_phone_queries(client):
    token = _register_user(client, "firebase-token-user-a")

    math_resp = client.post(
        "/api/v1/assistant/chat",
        headers={"Authorization": f"Bearer {token}"},
        json={"message": "What is 25 * 48?"},
    )
    assert math_resp.status_code == 200
    assert "1200" in math_resp.json()["reply"]
    assert "No location coordinates" not in math_resp.json()["reply"]

    pct_resp = client.post(
        "/api/v1/assistant/chat",
        headers={"Authorization": f"Bearer {token}"},
        json={"message": "15% of 2400"},
    )
    assert pct_resp.status_code == 200
    assert "360" in pct_resp.json()["reply"]

    # Words like "simple", "enable", or "shopping" must NOT trigger phone recovery mode
    from app.integrations.ai.general_agent_tools import is_device_recovery_query

    assert is_device_recovery_query("Python loop ante enti simple Tenglish lo cheppu") is False
    assert is_device_recovery_query("Help me write a shopping list to enable healthy habits") is False
    assert is_device_recovery_query("What if my SIM card is removed?") is True
    assert is_device_recovery_query("phone live loaction") is True
    assert is_device_recovery_query("live location") is True
    assert is_device_recovery_query(
        "Eppudu",
        history=[{"role": "assistant", "content": "Your OPPO CPH2705 GPS location is in BTM Layout"}],
    ) is True
