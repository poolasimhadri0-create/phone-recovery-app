from datetime import datetime, timedelta, timezone
from typing import Optional

import httpx
from sqlalchemy.orm import Session

from app.core.security import ensure_utc, generate_uuid, utc_now
from app.integrations.ai.ai_client import ai_client
from app.repositories.location_repository import LocationRepository
from app.repositories.security_repository import SecurityRepository
from app.schemas.assistant_security import AssistantChatRequest, AssistantChatResponse
from app.services.device_service import DeviceService, compute_location_freshness, is_device_online
from app.services.discovery_service import DiscoveryService
from app.services.locate_hub import locate_hub

_GEOCODE_CACHE: dict[tuple[float, float], str] = {}
_IST_TZ = timezone(timedelta(hours=5, minutes=30), name="IST")


def _format_human_timing(dt: Optional[datetime]) -> tuple[Optional[str], Optional[str]]:
    if dt is None:
        return None, None
    utc_dt = ensure_utc(dt)
    diff_sec = max(0, int((utc_now() - utc_dt).total_seconds()))
    if diff_sec < 45:
        rel = "just now"
    elif diff_sec < 3600:
        mins = max(1, diff_sec // 60)
        rel = f"{mins} minute{'s' if mins != 1 else ''} ago"
    elif diff_sec < 86400:
        hrs = diff_sec // 3600
        rel = f"{hrs} hour{'s' if hrs != 1 else ''} ago"
    else:
        days = diff_sec // 86400
        rel = f"{days} day{'s' if days != 1 else ''} ago"
    ist_str = utc_dt.astimezone(_IST_TZ).strftime("%d %b %Y, %I:%M %p IST")
    return rel, ist_str


async def reverse_geocode_address(lat: float, lng: float) -> Optional[str]:
    key = (round(lat, 4), round(lng, 4))
    if key in _GEOCODE_CACHE:
        return _GEOCODE_CACHE[key]
    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            resp = await client.get(
                "https://nominatim.openstreetmap.org/reverse",
                params={"format": "jsonv2", "lat": f"{lat:.6f}", "lon": f"{lng:.6f}", "zoom": 17},
                headers={"User-Agent": "MobileRecoveryUMRN/1.0"},
            )
            if resp.status_code != 200:
                return None
            data = resp.json()
            addr = data.get("address") or {}
            parts = [
                addr.get("road") or addr.get("neighbourhood") or addr.get("suburb"),
                addr.get("suburb") or addr.get("city_district") or addr.get("town"),
                addr.get("city") or addr.get("state_district") or addr.get("state"),
            ]
            clean = ", ".join(dict.fromkeys(p.strip() for p in parts if p and p.strip()))
            label = clean or data.get("display_name")
            if label:
                label = label[:220]
                if len(_GEOCODE_CACHE) > 256:
                    _GEOCODE_CACHE.clear()
                _GEOCODE_CACHE[key] = label
            return label
    except Exception:
        return None


class AssistantService:
    def __init__(self, db: Session):
        self.db = db
        self.device_service = DeviceService(db)
        self.location_repo = LocationRepository(db)
        self.security_repo = SecurityRepository(db)

    async def handle_chat(
        self,
        *,
        owner_id: str,
        req: AssistantChatRequest,
    ) -> AssistantChatResponse:
        conversation_id = req.conversation_id or generate_uuid()
        context_summary: dict = {
            "device_id": None,
            "device_name": None,
            "online": False,
            "lost_mode_enabled": False,
            "freshness": "UNAVAILABLE",
            "device_timestamp": None,
            "human_time_ago": None,
            "formatted_time_ist": None,
            "latitude": None,
            "longitude": None,
            "address_name": None,
            "source": None,
            "accuracy_meters": None,
            "ble_sighting": None,
            "offline_sms_configured": False,
            "offline_sms_keyword": "UMRN LOCATE",
        }

        device = None
        if req.device_id:
            # Strict ownership verification — prevents cross-account context leakage
            device = self.device_service.get_owned_device_entity(
                owner_id=owner_id,
                device_id=req.device_id,
            )
        else:
            owned_devices = self.device_service.repo.list_by_owner(owner_id)
            if owned_devices:
                device = owned_devices[0]

        if device is not None:
            latest = self.location_repo.get_latest(device.id)
            online = is_device_online(device)

            # Actively ping online phone when user asks where their phone is
            low_msg = req.message.lower()
            if online and any(k in low_msg for k in ("where", "locate", "find", "ekkada", "track", "spot", "location")):
                try:
                    await locate_hub.dispatch_locate(device.device_id, "LOCATE_NOW")
                except Exception:
                    pass

            freshness = "UNAVAILABLE"
            ts_str = None
            human_ago = None
            ist_str = None
            lat = None
            lng = None
            addr_name = None
            source = None
            accuracy = None
            if latest is not None:
                freshness, _, _ = compute_location_freshness(
                    latest.device_timestamp,
                    device_online=online,
                )
                ts_str = latest.device_timestamp.isoformat()
                human_ago, ist_str = _format_human_timing(latest.device_timestamp)
                lat = latest.latitude
                lng = latest.longitude
                source = latest.source
                accuracy = latest.accuracy_meters
                addr_name = await reverse_geocode_address(lat, lng)

            ble_sighting = None
            if latest is None or not online:
                try:
                    reports = DiscoveryService(self.db).list_reports_for_owner(
                        owner_id=owner_id,
                        device_id=device.device_id,
                    )
                    if reports:
                        top = reports[0]
                        b_lat = top.get("approx_latitude")
                        b_lng = top.get("approx_longitude")
                        b_addr = await reverse_geocode_address(b_lat, b_lng) if b_lat is not None and b_lng is not None else None
                        b_ts = top.get("observed_at")
                        b_ago, b_ist = _format_human_timing(datetime.fromisoformat(b_ts)) if isinstance(b_ts, str) else (None, None)
                        ble_sighting = {
                            "latitude": b_lat,
                            "longitude": b_lng,
                            "address_name": b_addr,
                            "human_time_ago": b_ago,
                            "formatted_time_ist": b_ist,
                        }
                except Exception:
                    pass

            context_summary = {
                "device_id": device.device_id,
                "device_name": device.display_name,
                "online": online,
                "lost_mode_enabled": device.lost_mode_enabled,
                "freshness": freshness,
                "device_timestamp": ts_str,
                "human_time_ago": human_ago,
                "formatted_time_ist": ist_str,
                "latitude": lat,
                "longitude": lng,
                "address_name": addr_name,
                "source": source,
                "accuracy_meters": accuracy,
                "ble_sighting": ble_sighting,
                "offline_sms_configured": bool(getattr(device, "offline_sms_contact_phone", None)),
                "offline_sms_keyword": getattr(device, "offline_sms_keyword", None) or "UMRN LOCATE",
            }

        history_dicts = [{"role": h.role, "content": h.content} for h in req.history]
        reply, provider, fallback_used = await ai_client.generate_reply(
            user_message=req.message,
            context_summary=context_summary,
            history=history_dicts,
        )

        self.security_repo.save_ai_turn(
            user_id=owner_id,
            device_id=context_summary["device_id"],
            conversation_id=conversation_id,
            role="user",
            content=req.message[:1000],
        )
        self.security_repo.save_ai_turn(
            user_id=owner_id,
            device_id=context_summary["device_id"],
            conversation_id=conversation_id,
            role="assistant",
            content=reply,
            provider=provider,
        )
        self.security_repo.add_audit_log(
            actor_id=owner_id,
            actor_type="user",
            action="AI_ASSISTANT_CHAT",
            resource=f"device:{context_summary['device_id'] or 'general'}",
            outcome="success",
            details_safe=f"provider={provider};fallback={fallback_used}",
        )
        self.db.commit()

        freshness_note = None
        if context_summary["freshness"] == "STALE":
            freshness_note = "Last-known location is STALE (device may be offline)."
        elif context_summary["freshness"] == "UNAVAILABLE":
            freshness_note = "No coordinates available for the selected device."

        return AssistantChatResponse(
            conversation_id=conversation_id,
            reply=reply,
            provider=provider,
            context_device_id=context_summary["device_id"],
            freshness_note=freshness_note,
            fallback_used=fallback_used,
        )
