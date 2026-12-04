import base64
from datetime import datetime, timedelta, timezone

from tests.conftest import generate_ed25519_pem_pair


def _register_user(client, token: str) -> str:
    resp = client.post(
        "/api/v1/auth/register",
        json={"firebase_token": token, "accepted_terms": True},
    )
    assert resp.status_code == 201
    return resp.json()["access_token"]


def test_device_enrollment_rejects_private_key_and_enforces_ownership(client):
    token_a = _register_user(client, "firebase-token-user-a")
    token_b = _register_user(client, "firebase-token-user-b")
    _, pub_pem = generate_ed25519_pem_pair()

    # Reject private key material
    bad_enroll = client.post(
        "/api/v1/devices/enroll",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "device_name": "Pixel 9",
            "public_key": "-----BEGIN PRIVATE KEY-----\nSECRET\n-----END PRIVATE KEY-----",
        },
    )
    assert bad_enroll.status_code == 422

    # Valid Zero-IMEI enrollment
    enroll = client.post(
        "/api/v1/devices/enroll",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "device_name": "Pixel 9 Pro",
            "platform": "Android",
            "model": "Pixel 9 Pro",
            "public_key": pub_pem,
            "key_algorithm": "ED25519",
        },
    )
    assert enroll.status_code == 201
    device_id = enroll.json()["device_id"]

    # Cross-account IDOR attempt by User B must be forbidden
    cross_get = client.get(
        f"/api/v1/devices/{device_id}",
        headers={"Authorization": f"Bearer {token_b}"},
    )
    assert cross_get.status_code == 403

    cross_loc = client.get(
        f"/api/v1/devices/{device_id}/last-location",
        headers={"Authorization": f"Bearer {token_b}"},
    )
    assert cross_loc.status_code == 403

    # Cross-account permission update blocked, owner update succeeds
    cross_perm = client.patch(
        f"/api/v1/devices/{device_id}/permissions",
        headers={"Authorization": f"Bearer {token_b}"},
        json={"location_granted": True},
    )
    assert cross_perm.status_code == 403

    own_perm = client.patch(
        f"/api/v1/devices/{device_id}/permissions",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"location_granted": False, "notifications_granted": True},
    )
    assert own_perm.status_code == 200
    assert own_perm.json()["location_permitted"] is False

    hb = client.post(
        f"/api/v1/devices/{device_id}/heartbeat",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert hb.status_code == 200
    assert hb.json()["online"] is True


def test_location_ingestion_validation_replay_freshness_and_lost_mode(client, db_session):
    token_a = _register_user(client, "firebase-token-user-a")
    priv_key, pub_pem = generate_ed25519_pem_pair()

    enroll = client.post(
        "/api/v1/devices/enroll",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "device_name": "Galaxy S24",
            "public_key": pub_pem,
            "key_algorithm": "ED25519",
        },
    )
    device_id = enroll.json()["device_id"]

    # Missing location must NOT fabricate coordinates
    empty_loc = client.get(
        f"/api/v1/devices/{device_id}/last-location",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert empty_loc.status_code == 200
    assert empty_loc.json()["available"] is False

    # Invalid coordinates rejected
    bad_coords = client.post(
        f"/api/v1/devices/{device_id}/location",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "latitude": 120.0,
            "longitude": 78.0,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "source": "GPS",
            "nonce": "nonce-bad-coords-1",
        },
    )
    assert bad_coords.status_code == 422

    # Signed live location ingestion
    ts = datetime.now(timezone.utc)
    lat, lng, nonce = 17.4435, 78.3772, "nonce-valid-001"
    canonical = f"{device_id}:{lat:.6f}:{lng:.6f}:{int(ts.timestamp())}:{nonce}".encode("utf-8")
    sig_b64 = base64.b64encode(priv_key.sign(canonical)).decode("utf-8")

    ingest = client.post(
        f"/api/v1/devices/{device_id}/location",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "latitude": lat,
            "longitude": lng,
            "accuracy": 10.5,
            "timestamp": ts.isoformat(),
            "source": "Fused GPS",
            "nonce": nonce,
            "signature_b64": sig_b64,
        },
    )
    assert ingest.status_code == 201
    body = ingest.json()
    assert body["signature_verified"] is True
    assert body["provenance_trust"] == "device_signed_verified"
    assert body["freshness"] == "LIVE"
    assert body["is_stale"] is False

    # Replay with same nonce blocked
    replay = client.post(
        f"/api/v1/devices/{device_id}/location",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "latitude": lat,
            "longitude": lng,
            "timestamp": ts.isoformat(),
            "source": "Fused GPS",
            "nonce": nonce,
            "signature_b64": sig_b64,
        },
    )
    assert replay.status_code == 409

    # Stale location ingestion (1 hour old)
    stale_ts = datetime.now(timezone.utc) - timedelta(hours=1)
    stale_ingest = client.post(
        f"/api/v1/devices/{device_id}/location",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "latitude": 17.385,
            "longitude": 78.4867,
            "timestamp": stale_ts.isoformat(),
            "source": "Cell",
            "nonce": "nonce-stale-002",
        },
    )
    assert stale_ingest.status_code == 201
    assert stale_ingest.json()["freshness"] == "STALE"
    assert stale_ingest.json()["is_stale"] is True

    # Location history pagination
    hist = client.get(
        f"/api/v1/devices/{device_id}/location-history?page=1&page_size=1",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert hist.status_code == 200
    assert hist.json()["total"] == 2
    assert hist.json()["has_more"] is True

    # Lost mode & cancellation
    lm = client.post(
        f"/api/v1/devices/{device_id}/lost-mode",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"lock_message": "Call owner", "duration_minutes": 30},
    )
    assert lm.status_code == 200
    assert lm.json()["device"]["lost_mode_enabled"] is True

    cancel = client.post(
        f"/api/v1/devices/{device_id}/cancel-lost-mode",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert cancel.status_code == 200
    assert cancel.json()["lost_mode_enabled"] is False

    ping = client.post(
        f"/api/v1/devices/{device_id}/locate-request",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert ping.status_code == 200
    assert ping.json()["device_id"] == device_id
    assert ping.json()["last_location"]["latitude"] == 17.385

    # Re-binding public key on reinstall/new APK turns device online and accepts new signatures
    priv_new, pub_new = generate_ed25519_pem_pair()
    rebind = client.post(
        f"/api/v1/devices/{device_id}/bind-key",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"public_key": pub_new, "key_algorithm": "ED25519", "location_granted": True},
    )
    assert rebind.status_code == 200
    assert rebind.json()["online"] is True
    assert rebind.json()["location_permitted"] is True

    ts2 = datetime.now(timezone.utc)
    nonce2 = "nonce-rebound-002"
    canon2 = f"{device_id}:17.445000:78.378000:{int(ts2.timestamp())}:{nonce2}".encode("utf-8")
    sig2 = base64.b64encode(priv_new.sign(canon2)).decode("utf-8")
    ing2 = client.post(
        f"/api/v1/devices/{device_id}/location",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "latitude": 17.445,
            "longitude": 78.378,
            "timestamp": ts2.isoformat(),
            "source": "Fused GPS",
            "nonce": nonce2,
            "signature_b64": sig2,
        },
    )
    assert ing2.status_code == 201
    assert ing2.json()["signature_verified"] is True

    # Real-time locate hub: WS receives instant LOCATE_NOW, heartbeat sees pending flag until GPS arrives
    with client.websocket_connect(f"/api/v1/devices/{device_id}/live-ws?token={token_a}") as ws:
        hello = ws.receive_json()
        assert hello["type"] == "connected"
        assert hello["device_id"] == device_id

        ping2 = client.post(
            f"/api/v1/devices/{device_id}/locate-request",
            headers={"Authorization": f"Bearer {token_a}"},
        )
        assert ping2.status_code == 200
        assert ping2.json()["ping_dispatched"] is True
        assert ping2.json()["ws_targeted"] >= 1

        pushed = ws.receive_json()
        assert pushed["action"] == "LOCATE_NOW"
        assert pushed["device_id"] == device_id

    hb_pending = client.post(
        f"/api/v1/devices/{device_id}/heartbeat",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert hb_pending.status_code == 200
    assert hb_pending.json()["locate_pending"] is True
    assert hb_pending.json()["pending_command"] == "LOCATE_NOW"

    ts3 = datetime.now(timezone.utc)
    nonce3 = "nonce-ws-cleared-003"
    canon3 = f"{device_id}:17.450000:78.380000:{int(ts3.timestamp())}:{nonce3}".encode("utf-8")
    sig3 = base64.b64encode(priv_new.sign(canon3)).decode("utf-8")
    ing3 = client.post(
        f"/api/v1/devices/{device_id}/location",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "latitude": 17.45,
            "longitude": 78.38,
            "timestamp": ts3.isoformat(),
            "source": "Mobile Recovery Live GPS",
            "nonce": nonce3,
            "signature_b64": sig3,
        },
    )
    assert ing3.status_code == 201

    hb_cleared = client.post(
        f"/api/v1/devices/{device_id}/heartbeat",
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert hb_cleared.status_code == 200
    assert hb_cleared.json()["locate_pending"] is False
    assert hb_cleared.json()["pending_command"] is None

    # Offline SMS Locate configuration (Trusted Family Number + Keyword)
    sms_cfg = client.patch(
        f"/api/v1/devices/{device_id}/sms-locate",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"trusted_phone": "+91 98765-43210", "keyword": "  umrn locate "},
    )
    assert sms_cfg.status_code == 200
    assert sms_cfg.json()["offline_sms_contact_phone"] == "+919876543210"
    assert sms_cfg.json()["offline_sms_keyword"] == "UMRN LOCATE"

    # Cross-user update blocked
    token_b = _register_user(client, "firebase-token-user-b")
    sms_forbidden = client.patch(
        f"/api/v1/devices/{device_id}/sms-locate",
        headers={"Authorization": f"Bearer {token_b}"},
        json={"trusted_phone": "+919999988888", "keyword": "UMRN LOCATE"},
    )
    assert sms_forbidden.status_code == 403

    # Invalid short phone rejected cleanly
    sms_invalid = client.patch(
        f"/api/v1/devices/{device_id}/sms-locate",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"trusted_phone": "123", "keyword": "UMRN LOCATE"},
    )
    assert sms_invalid.status_code == 422

    # Clearing trusted contact disables offline SMS responder safely
    sms_clear = client.patch(
        f"/api/v1/devices/{device_id}/sms-locate",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"trusted_phone": "", "keyword": "UMRN LOCATE"},
    )
    assert sms_clear.status_code == 200
    assert sms_clear.json()["offline_sms_contact_phone"] is None


def test_exact_poi_address_label_on_last_location_devices_and_locate_request(client, monkeypatch):
    from app.api.v1.endpoints import devices as dev_ep
    from app.api.v1.endpoints import locations as loc_ep
    from app.api.v1.endpoints import recovery as rec_ep

    async def fake_poi_geocode(lat: float, lng: float):
        return "Tanish PG for Gents, 100 Feet Road, Madhapur, Hyderabad"

    monkeypatch.setattr(dev_ep, "reverse_geocode_address", fake_poi_geocode)
    monkeypatch.setattr(loc_ep, "reverse_geocode_address", fake_poi_geocode)
    monkeypatch.setattr(rec_ep, "reverse_geocode_address", fake_poi_geocode)

    token = _register_user(client, "firebase-token-user-a")
    _, pub_pem = generate_ed25519_pem_pair()
    dev = client.post(
        "/api/v1/devices/enroll",
        headers={"Authorization": f"Bearer {token}"},
        json={"device_name": "OPPO F29", "public_key": pub_pem},
    ).json()
    device_id = dev["device_id"]

    ing = client.post(
        f"/api/v1/devices/{device_id}/location",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "latitude": 17.4486,
            "longitude": 78.3908,
            "accuracy": 8.0,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "source": "Fused GPS",
            "nonce": "nonce-poi-pg-01",
        },
    )
    assert ing.status_code == 201
    assert ing.json()["address_label"] == "Tanish PG for Gents, 100 Feet Road, Madhapur, Hyderabad"

    last = client.get(f"/api/v1/devices/{device_id}/last-location", headers={"Authorization": f"Bearer {token}"})
    assert last.status_code == 200
    assert last.json()["address_label"] == "Tanish PG for Gents, 100 Feet Road, Madhapur, Hyderabad"

    listed = client.get("/api/v1/devices", headers={"Authorization": f"Bearer {token}"})
    assert listed.status_code == 200
    assert listed.json()["devices"][0]["last_location"]["address_label"] == "Tanish PG for Gents, 100 Feet Road, Madhapur, Hyderabad"

    locate = client.post(f"/api/v1/devices/{device_id}/locate-request", headers={"Authorization": f"Bearer {token}"})
    assert locate.status_code == 200
    assert locate.json()["last_location"]["address_label"] == "Tanish PG for Gents, 100 Feet Road, Madhapur, Hyderabad"


def test_saved_exact_place_pin_and_accuracy_protection(client, monkeypatch):
    from app.api.v1.endpoints import devices as dev_ep
    from app.api.v1.endpoints import locations as loc_ep
    from app.api.v1.endpoints import recovery as rec_ep

    async def fake_road_geocode(lat: float, lng: float):
        return "2nd Cross Road, BTM Layout 2nd Stage, Bengaluru"

    monkeypatch.setattr(dev_ep, "reverse_geocode_address", fake_road_geocode)
    monkeypatch.setattr(loc_ep, "reverse_geocode_address", fake_road_geocode)
    monkeypatch.setattr(rec_ep, "reverse_geocode_address", fake_road_geocode)

    token = _register_user(client, "firebase-token-user-a")
    _, pub_pem = generate_ed25519_pem_pair()
    dev = client.post(
        "/api/v1/devices/enroll",
        headers={"Authorization": f"Bearer {token}"},
        json={"device_name": "OPPO CPH2705", "public_key": pub_pem},
    ).json()
    device_id = dev["device_id"]

    # Precise GPS fix (±15m)
    now = datetime.now(timezone.utc)
    ing_gps = client.post(
        f"/api/v1/devices/{device_id}/location",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "latitude": 12.9162332,
            "longitude": 77.6076577,
            "accuracy": 15.5,
            "timestamp": now.isoformat(),
            "source": "Android Fused GPS",
            "nonce": "nonce-gps-pin-01",
        },
    )
    assert ing_gps.status_code == 201
    assert ing_gps.json()["address_label"] == "2nd Cross Road, BTM Layout 2nd Stage, Bengaluru"

    # Coarse IP/Wi-Fi fallback (±1200m) arriving right after must NOT overwrite precise GPS
    ing_coarse = client.post(
        f"/api/v1/devices/{device_id}/location",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "latitude": 12.9138688,
            "longitude": 77.6028525,
            "accuracy": 1200.0,
            "timestamp": (now + timedelta(seconds=10)).isoformat(),
            "source": "Browser Network / Wi-Fi Geolocation",
            "nonce": "nonce-coarse-ip-02",
        },
    )
    assert ing_coarse.status_code == 201
    assert ing_coarse.json()["latitude"] == 12.9162332
    assert ing_coarse.json()["accuracy_meters"] == 15.5

    # Pinning exact place name attaches "Thanish PG for Gents" to device & assistant locations
    saved = client.post(
        "/api/v1/saved-places",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "place_name": "Thanish PG for Gents",
            "latitude": 12.9162332,
            "longitude": 77.6076577,
            "radius_meters": 90.0,
        },
    )
    assert saved.status_code == 201
    place_id = saved.json()["id"]

    listed = client.get("/api/v1/saved-places", headers={"Authorization": f"Bearer {token}"})
    assert listed.status_code == 200
    assert len(listed.json()) == 1
    assert listed.json()[0]["place_name"] == "Thanish PG for Gents"

    last = client.get(f"/api/v1/devices/{device_id}/last-location", headers={"Authorization": f"Bearer {token}"})
    assert last.status_code == 200
    assert last.json()["address_label"] == "Thanish PG for Gents, 2nd Cross Road, BTM Layout 2nd Stage, Bengaluru"

    chat = client.post(
        "/api/v1/assistant/chat",
        headers={"Authorization": f"Bearer {token}"},
        json={"message": "Na phone ekkada undhi?", "device_id": device_id},
    )
    assert chat.status_code == 200
    assert "Thanish PG for Gents" in chat.json()["reply"]

    deleted = client.delete(f"/api/v1/saved-places/{place_id}", headers={"Authorization": f"Bearer {token}"})
    assert deleted.status_code == 204
