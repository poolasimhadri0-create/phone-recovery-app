import asyncio
from datetime import datetime, timedelta, timezone
from typing import Optional

from sqlalchemy.orm import Session

from app.core.security import ensure_utc, generate_uuid, utc_now
from app.integrations.ai.ai_client import (
    _prefers_tenglish,
    ai_client,
    build_realtime_instructions,
)
from app.integrations.ai.general_agent_tools import is_device_recovery_query
from app.integrations.ai.voice_client import (
    clean_text_for_speech,
    create_realtime_client_secret,
    synthesize_speech_base64,
)
from app.repositories.location_repository import LocationRepository
from app.repositories.security_repository import SecurityRepository
from app.schemas.assistant_security import (
    AssistantChatRequest,
    AssistantChatResponse,
    VoiceSessionRequest,
    VoiceSessionResponse,
    VoiceToolResponse,
    VoiceTurnRequest,
    VoiceTurnResponse,
)
from app.schemas.location import LostModeRequest
from app.services.device_service import DeviceService, compute_location_freshness, is_device_online
from app.services.discovery_service import DiscoveryService
from app.services.geocoding_service import resolve_address_for_user, reverse_geocode_address
from app.services.locate_hub import locate_hub
from app.services.recovery_service import RecoveryService

_IST_TZ = timezone(timedelta(hours=5, minutes=30), name="IST")

REALTIME_VOICE_TOOLS: list[dict] = [
    {
        "type": "function",
        "name": "ping_live_gps",
        "description": "Trigger a live GPS location ping on the user's enrolled phone and read its latest location.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "type": "function",
        "name": "enable_lost_mode",
        "description": "Activate Lost Mode lock and security alert on the user's protected phone.",
        "parameters": {
            "type": "object",
            "properties": {
                "lock_message": {"type": "string", "description": "Optional screen lock message."},
            },
        },
    },
    {
        "type": "function",
        "name": "cancel_lost_mode",
        "description": "Turn off Lost Mode lock on the user's protected phone once recovered.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "type": "function",
        "name": "get_movement_story",
        "description": "Summarize the recent GPS movement trail of the user's phone over recent hours.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "type": "function",
        "name": "check_sms_backup",
        "description": "Check whether offline cellular SMS LOCATE backup is configured for the device.",
        "parameters": {"type": "object", "properties": {}},
    },
]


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


def _detect_explicit_tool_intent(message: str) -> Optional[str]:
    low = (message or "").lower()
    if any(p in low for p in ("enable lost mode", "turn on lost mode", "activate lost mode", "lost mode on chey", "lock my phone", "phone lock chey")):
        return "enable_lost_mode"
    if any(p in low for p in ("cancel lost mode", "disable lost mode", "turn off lost mode", "lost mode off chey", "unlock my phone")):
        return "cancel_lost_mode"
    if any(
        p in low
        for p in (
            "ping gps",
            "ping chey",
            "ping my phone",
            "refresh gps",
            "live check chey",
            "live location",
            "live loaction",
            "location send",
            "send location",
        )
    ):
        return "ping_live_gps"
    if any(p in low for p in ("movement", "history", "route", "where did it go", "ekkada thirigindhi", "ekkadiki vellindhi")):
        return "get_movement_story"
    return None


class AssistantService:
    def __init__(self, db: Session):
        self.db = db
        self.device_service = DeviceService(db)
        self.location_repo = LocationRepository(db)
        self.security_repo = SecurityRepository(db)

    def _resolve_device(self, owner_id: str, device_id: Optional[str]):
        if device_id:
            # Strict ownership verification — prevents cross-account context leakage
            return self.device_service.get_owned_device_entity(
                owner_id=owner_id,
                device_id=device_id,
            )
        owned_devices = self.device_service.repo.list_by_owner(owner_id)
        return owned_devices[0] if owned_devices else None

    async def _build_device_context(
        self,
        *,
        owner_id: str,
        device,
        low_msg: str = "",
    ) -> dict:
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
            "offline_sms_keyword": "LOCATE",
        }
        if device is None:
            return context_summary

        latest = self.location_repo.get_latest(device.id)
        baseline_ts = latest.device_timestamp if latest is not None else None
        online = is_device_online(device)

        if online and any(k in low_msg for k in ("where", "locate", "find", "ekkada", "track", "spot", "location", "loaction", "ping", "live", "eppudu", "ippudu")):
            try:
                dispatched = await locate_hub.dispatch_locate(device.device_id, "LOCATE_NOW")
                if dispatched:
                    for _ in range(5):
                        await asyncio.sleep(0.45)
                        self.db.expire_all()
                        fresh = self.location_repo.get_latest(device.id)
                        if fresh is not None and (baseline_ts is None or fresh.device_timestamp != baseline_ts):
                            latest = fresh
                            break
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
            addr_name = await resolve_address_for_user(
                self.db,
                owner_id,
                lat,
                lng,
                base_resolver=reverse_geocode_address,
            )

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

        return {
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
            "offline_sms_keyword": getattr(device, "offline_sms_keyword", None) or "LOCATE",
        }

    async def _build_movement_story(self, owner_id: str, device, tenglish: bool = False) -> str:
        if device is None:
            return "Please enroll a smartphone first so I can trace its movement history."
        rows, _ = self.location_repo.list_history(
            device_id_fk=device.id,
            start_date=None,
            end_date=None,
            page=1,
            page_size=5,
        )
        if not rows:
            return (
                f"Ippatiki {device.display_name} movement history record kaledhu."
                if tenglish
                else f"No recent movement trail is recorded yet for {device.display_name}."
            )
        latest = rows[0]
        latest_addr = await resolve_address_for_user(
            self.db,
            owner_id,
            latest.latitude,
            latest.longitude,
            base_resolver=reverse_geocode_address,
        )
        latest_ago, _ = _format_human_timing(latest.device_timestamp)
        if len(rows) == 1:
            place = latest_addr or "its recorded spot"
            return (
                f"Mee {device.display_name} {latest_ago} {place} daggarlo record ayindhi."
                if tenglish
                else f"Your {device.display_name} has one recorded spot {latest_ago} near {place}."
            )
        earliest = rows[-1]
        early_addr = await resolve_address_for_user(
            self.db,
            owner_id,
            earliest.latitude,
            earliest.longitude,
            base_resolver=reverse_geocode_address,
        )
        early_ago, _ = _format_human_timing(earliest.device_timestamp)
        from_place = early_addr or "an earlier spot"
        to_place = latest_addr or "its current spot"
        if tenglish:
            return f"{early_ago} mee {device.display_name} {from_place} daggarlo undhi, mariyu {latest_ago} {to_place} ki vachindhi."
        return f"Around {early_ago}, your {device.display_name} was near {from_place}, and {latest_ago} it moved near {to_place}."

    async def execute_tool_action(
        self,
        *,
        owner_id: str,
        tool_name: str,
        device_id: Optional[str] = None,
        lock_message: Optional[str] = None,
        contact_phone: Optional[str] = None,
        tenglish: bool = False,
    ) -> VoiceToolResponse:
        device = self._resolve_device(owner_id, device_id)
        if device is None:
            return VoiceToolResponse(
                tool_name=tool_name,
                ok=False,
                summary="No enrolled device found on this account yet.",
                data={},
            )

        if tool_name == "ping_live_gps":
            online = is_device_online(device)
            dispatched = False
            if online:
                try:
                    dispatched = await locate_hub.dispatch_locate(device.device_id, "LOCATE_NOW")
                except Exception:
                    dispatched = False
            ctx = await self._build_device_context(owner_id=owner_id, device=device, low_msg="locate")
            if online and dispatched:
                msg = (
                    f"Live GPS ping {device.display_name} ki pampinchanu!"
                    if tenglish
                    else f"I just sent a live GPS ping to {device.display_name}."
                )
            elif ctx.get("address_name"):
                msg = (
                    f"{device.display_name} ippudu offline lo undhi — last signal {ctx.get('human_time_ago') or 'recently'} {ctx['address_name']} daggarlo undhi."
                    if tenglish
                    else f"{device.display_name} appears offline, and its latest signal was {ctx.get('human_time_ago') or 'recently'} near {ctx['address_name']}."
                )
            else:
                msg = (
                    f"{device.display_name} ippudu offline lo undhi — network reconnect ayina ventane update vasthundhi."
                    if tenglish
                    else f"{device.display_name} is offline right now; it will update as soon as network returns."
                )
            return VoiceToolResponse(tool_name=tool_name, ok=True, summary=msg, data=ctx)

        if tool_name == "enable_lost_mode":
            recovery = RecoveryService(self.db)
            req = LostModeRequest(
                lock_message=lock_message or "This phone is protected by UMRN Mobile Recovery. Please contact the owner.",
                contact_phone=contact_phone or getattr(device, "offline_sms_contact_phone", None),
                duration_minutes=60,
            )
            res = recovery.enable_lost_mode(owner_id=owner_id, device_id=device.device_id, req=req)
            msg = (
                f"Lost Mode ippude {device.display_name} meedha ON chesanu!"
                if tenglish
                else f"Done — I enabled Lost Mode on {device.display_name}."
            )
            return VoiceToolResponse(
                tool_name=tool_name,
                ok=True,
                summary=msg,
                data={"lost_mode_enabled": True, "offline_notice": res.offline_notice},
            )

        if tool_name == "cancel_lost_mode":
            RecoveryService(self.db).cancel_lost_mode(owner_id=owner_id, device_id=device.device_id)
            msg = (
                f"Lost Mode ippude {device.display_name} meedha OFF chesanu."
                if tenglish
                else f"Done — I turned off Lost Mode on {device.display_name}."
            )
            return VoiceToolResponse(
                tool_name=tool_name,
                ok=True,
                summary=msg,
                data={"lost_mode_enabled": False},
            )

        if tool_name == "get_movement_story":
            story = await self._build_movement_story(owner_id, device, tenglish=tenglish)
            return VoiceToolResponse(tool_name=tool_name, ok=True, summary=story, data={"device_id": device.device_id})

        if tool_name == "check_sms_backup":
            trusted = getattr(device, "offline_sms_contact_phone", None)
            kw = getattr(device, "offline_sms_keyword", None) or "LOCATE"
            if trusted:
                msg = (
                    f"Offline SMS backup ready ga undhi — mee trusted number nunchi {kw} ani plain SMS pedithe location vasthundhi."
                    if tenglish
                    else f"Offline SMS backup is configured! Text {kw} from your trusted number ({trusted}) to get an offline map reply."
                )
            else:
                msg = (
                    "Offline SMS backup inka set cheyaledhu — Home lo Trusted Family Phone Number save cheyandi."
                    if tenglish
                    else "Offline SMS backup is not set up yet. Save a Trusted Family Number on the Home dashboard."
                )
            return VoiceToolResponse(
                tool_name=tool_name,
                ok=bool(trusted),
                summary=msg,
                data={"offline_sms_configured": bool(trusted), "keyword": kw},
            )

        return VoiceToolResponse(tool_name=tool_name, ok=False, summary="Unsupported action.", data={})

    async def handle_chat(
        self,
        *,
        owner_id: str,
        req: AssistantChatRequest,
    ) -> AssistantChatResponse:
        conversation_id = req.conversation_id or generate_uuid()
        device = self._resolve_device(owner_id, req.device_id)
        tenglish = _prefers_tenglish(req.message)

        action_result: Optional[dict] = None
        movement_story: Optional[str] = None
        action_taken: Optional[str] = None

        detected_intent = _detect_explicit_tool_intent(req.message)
        if detected_intent and device is not None:
            tool_res = await self.execute_tool_action(
                owner_id=owner_id,
                tool_name=detected_intent,
                device_id=device.device_id,
                tenglish=tenglish,
            )
            action_taken = detected_intent
            if detected_intent == "get_movement_story":
                movement_story = tool_res.summary
            else:
                action_result = {"tool": detected_intent, "ok": tool_res.ok, "summary": tool_res.summary}

        history_dicts = [{"role": h.role, "content": h.content} for h in req.history]
        if not history_dicts and req.conversation_id:
            past = self.security_repo.list_ai_turns(user_id=owner_id, conversation_id=conversation_id, limit=8)
            history_dicts = [{"role": r.role, "content": r.content} for r in past if r.role in ("user", "assistant")]

        is_recovery = is_device_recovery_query(req.message, history=history_dicts) or detected_intent is not None
        context_summary = (
            await self._build_device_context(
                owner_id=owner_id,
                device=device,
                low_msg=req.message.lower(),
            )
            if is_recovery
            else {
                "device_id": device.device_id if device else None,
                "device_name": device.display_name if device else None,
                "online": False,
                "lost_mode_enabled": False,
                "freshness": "UNAVAILABLE",
                "latitude": None,
                "longitude": None,
            }
        )

        reply, provider, fallback_used = await ai_client.generate_reply(
            user_message=req.message,
            context_summary=context_summary,
            history=history_dicts,
            voice_mode=req.voice_mode,
            action_result=action_result,
            movement_story=movement_story,
            is_recovery=is_recovery,
        )

        if not req.voice_mode and action_result and action_result.get("summary") and action_result["summary"] not in reply:
            reply = f"{action_result['summary']}\n\n{reply}"

        lat, lng = context_summary.get("latitude"), context_summary.get("longitude")
        maps_url = (
            f"https://maps.google.com/?q={lat:.6f},{lng:.6f}"
            if isinstance(lat, (int, float)) and isinstance(lng, (int, float))
            else None
        )
        if not req.voice_mode and is_recovery and maps_url and maps_url not in reply:
            reply = f"{reply}\n\nGoogle Maps: {maps_url}"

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
            action="AI_ASSISTANT_VOICE" if req.voice_mode else "AI_ASSISTANT_CHAT",
            resource=f"device:{context_summary['device_id'] or 'general'}",
            outcome="success",
            details_safe=f"provider={provider};fallback={fallback_used};tool={action_taken or 'none'}",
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
            action_taken=action_taken,
            maps_url=maps_url,
        )

    async def create_voice_session(
        self,
        *,
        owner_id: str,
        req: VoiceSessionRequest,
    ) -> VoiceSessionResponse:
        conversation_id = generate_uuid()
        device = self._resolve_device(owner_id, req.device_id)
        ctx = await self._build_device_context(owner_id=owner_id, device=device)
        dev_name = ctx.get("device_name") or "your smartphone"

        is_telugu_pref = (req.voice_pref or "").lower().startswith("te")
        if is_telugu_pref:
            greeting = "Hi! Nenu mee AI Friend ni. Meeru em adagalanna — coding, study, emails, leda mee phone location gurinchi — free ga matladandi!"
        else:
            greeting = f"Hi! I'm your AI Partner. Ask me anything at all — coding, writing, daily questions, or tracking {dev_name}!"

        rt_data = {"supported": False, "reason": None}
        if req.prefer_realtime:
            instructions = build_realtime_instructions(ctx, req.voice_pref)
            rt_data = await create_realtime_client_secret(
                instructions=instructions,
                tools=REALTIME_VOICE_TOOLS,
            )

        audio_b64, voice_used = await synthesize_speech_base64(greeting, req.voice_pref)
        mode = "openai_realtime" if rt_data.get("supported") and req.prefer_realtime else "indian_neural_call"

        return VoiceSessionResponse(
            conversation_id=conversation_id,
            mode=mode,
            realtime_supported=bool(rt_data.get("supported")),
            client_secret=rt_data.get("client_secret"),
            model=rt_data.get("model"),
            voice=rt_data.get("voice") or voice_used,
            greeting_text=greeting,
            greeting_audio_base64=audio_b64,
            context_device_id=ctx.get("device_id"),
            device_name=dev_name,
            tools=REALTIME_VOICE_TOOLS,
            realtime_fallback_reason=rt_data.get("reason"),
        )

    async def handle_voice_turn(
        self,
        *,
        owner_id: str,
        req: VoiceTurnRequest,
    ) -> VoiceTurnResponse:
        chat_res = await self.handle_chat(
            owner_id=owner_id,
            req=AssistantChatRequest(
                message=req.message,
                device_id=req.device_id,
                conversation_id=req.conversation_id,
                history=req.history,
                voice_mode=True,
            ),
        )
        spoken = clean_text_for_speech(chat_res.reply)
        audio_b64, voice_used = await synthesize_speech_base64(chat_res.reply, req.voice_pref)
        return VoiceTurnResponse(
            conversation_id=chat_res.conversation_id,
            reply=chat_res.reply,
            spoken_text=spoken,
            provider=chat_res.provider,
            voice_used=voice_used,
            audio_base64=audio_b64,
            context_device_id=chat_res.context_device_id,
            action_taken=chat_res.action_taken,
            maps_url=chat_res.maps_url,
        )
