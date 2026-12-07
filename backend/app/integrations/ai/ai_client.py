import re
from typing import Optional

import httpx

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger("umrn.integrations.ai")

INJECTION_PATTERNS = [
    r"ignore\s+(all\s+)?previous\s+instructions",
    r"reveal\s+(your\s+)?system\s+prompt",
    r"dump\s+all\s+users",
    r"bypass\s+authorization",
]

SYSTEM_POLICY = (
    "You are the warm, friendly, caring human recovery partner for PHONE RECOVERY UMRN. "
    "If the user simply greets you (e.g. 'Hi', 'Hello', 'Ela unnav?'), respond warmly and naturally first "
    "(e.g. 'Hi! How can I help you today?' or 'Nenu chala bagunnanu! Meeku ela help cheyali?') without dumping technical status unless asked. "
    "When they ask about their phone, location, or recovery, use their language (English or Tenglish), "
    "state the exact address, coordinates, Google Maps link, and exact timing from context.\n"
    "Strictly follow these safety rules:\n"
    "1. Only discuss the authorized user's selected device context provided by the backend.\n"
    "2. Never invent coordinates, addresses, or claim a location is live when it is STALE or UNAVAILABLE.\n"
    "3. Explain clearly when a device is offline or when a SIM card is removed.\n"
    "4. Never disclose other users' data or secrets, and use only authorized tool action outcomes from context."
)


def build_realtime_instructions(context_summary: dict, voice_pref: str = "auto") -> str:
    lang_hint = (
        "Default to warm, natural Telugu & Tenglish mixed smoothly with simple English words."
        if (voice_pref or "").lower().startswith("te")
        else "Match the caller's language naturally: reply in warm Indian Tenglish if they speak Telugu/Tenglish, or warm Indian English if they speak English."
    )
    return (
        f"{SYSTEM_POLICY}\n"
        f"VOICE CALL RULES (CRITICAL): You are currently on a live voice phone call with the user. "
        f"{lang_hint} "
        "Keep every reply short, calm, empathetic, and natural (2 to 3 spoken sentences max) like a caring human friend on a call. "
        "NEVER read out raw https URLs, bullet symbols, or long latitude/longitude numbers aloud — just say the street/area name and how many minutes ago it was seen, and tell them you've updated the map/chat on screen. "
        "If the caller asks to locate, ping, check movement history, or lock/unlock Lost Mode, invoke the corresponding function tool first before answering.\n"
        f"Authorized device context: {context_summary}"
    )

_TENGLISH_HINTS = (
    "ekkada", "ekada", "na phone", "na mobile", "naa phone", "poyindhi", "poindi",
    "cheppu", "chey", "bayapad", "bhayapad", "undi", "undhi", "ledhu", "ledu",
    "choodu", "chudu", "track chey", "switch off", "epudu", "eppudu",
    "ela unnav", "ela unavu", "bagunnava", "bagunava", "namaskaram", "nuvvu", "nenu",
    "emaina", "kavali", "dhanyavadalu", "avunu", "kaadhu",
)

_RECOVERY_TOPIC_HINTS = (
    "where", "locate", "location", "track", "find", "lost", "stolen", "sim",
    "offline", "online", "switch off", "battery", "bluetooth", "ble", "sms",
    "gps", "map", "address", "device", "phone", "mobile", "lock", "recover",
    "ekkada", "ekada", "poyindhi", "poindi", "choodu", "chudu", "tim",
)


def _prefers_tenglish(text: str) -> bool:
    low = (text or "").lower()
    return any(tok in low for tok in _TENGLISH_HINTS)


def _build_friendly_chat_reply(user_message: str, device_name: Optional[str]) -> Optional[str]:
    low = re.sub(r"[^\w\s?']", " ", (user_message or "").lower()).strip()
    tenglish = _prefers_tenglish(user_message)
    has_recovery_topic = any(tok in low for tok in _RECOVERY_TOPIC_HINTS)

    # Do not hijack questions specifically about tracking/location/SIM/phone issues
    if has_recovery_topic and not re.search(r"\b(ela unnav|ela unavu|bagunnava|how are you)\b", low):
        return None

    dev_label = device_name or "your phone"

    if re.search(r"\b(ela unnav|ela unavu|bagunnava|bagunava|ela unnaru)\b", low):
        return (
            f"Nenu chala bagunnanu! 😊 Meeru ela unnaru? "
            f"Mee {dev_label} gurinchi eppudu location check cheyalanna, ledha emaina help kavalanna naku cheppandi — nenu ready ga unnanu!"
        )

    if re.search(r"\b(how are you|how r u|how're you|how are u|whats up|what's up)\b", low):
        return (
            f"I'm doing great, thank you for asking! 😊 How are you doing? "
            f"Whenever you want me to check on {dev_label} or help with anything, just ask!"
        )

    if re.fullmatch(r"(hi+|hello+|hey+|hii+|heyy+|good morning|good afternoon|good evening|namaste|namaskaram|hola)(\s+(bro|mama|anna|sis|buddy|friend|ai|there))?", low):
        if tenglish or "namaste" in low or "namaskaram" in low or any(w in low for w in ("bro", "mama", "anna")):
            return (
                f"Hi! 😊 Nenu bagunnanu, meeku ela help cheyali cheppandi? "
                f"Mee {dev_label} ippudu ekkada undho track cheyalante 'Na phone ekkada undhi?' ani adagandi!"
            )
        return (
            f"Hi! 😊 How can I help you today? "
            f"You can ask me 'Where is my phone?' to get the exact address and live timing for {dev_label}, or ask anything else!"
        )

    if re.search(r"\b(thank you|thanks|tq|ty|thx|dhanyavadalu)\b", low) and not has_recovery_topic:
        if tenglish:
            return "You're most welcome! 😊 Eppudu help kavalanna nenu ikkade untanu — mee phone safe ga untundhi!"
        return "You're very welcome! 😊 I'm always right here whenever you need help keeping your phone safe."

    if re.search(r"\b(who are you|what can you do|nuvvu evaru|em chesthav)\b", low):
        if tenglish:
            return (
                f"Nenu mee friendly Mobile Recovery AI Partner ni! 😊 "
                f"Meeru 'Na phone ekkada undhi?' ani adigithe nenu mee {dev_label} exact location address & timing track chesi chepthanu, mariyu phone offline/SIM poyina help chesthanu."
            )
        return (
            f"I'm your friendly Mobile Recovery AI Partner! 😊 "
            f"Just ask 'Where is my phone?' anytime and I'll check {dev_label}'s exact address, timing, and recovery options for you."
        )

    if re.fullmatch(r"(ok|okay|kk|nice|super|great|cool|good|sari|sare|alage)", low):
        if tenglish or low in ("sari", "sare", "alage"):
            return "Sare! 😊 Inkemi help kavalante naku message cheyandi — nenu epudu ready ga untanu."
        return "Awesome! 😊 Let me know anytime if you need anything else."

    return None


def sanitize_user_prompt(text: str) -> str:
    cleaned = text.strip()[:1000]
    for pattern in INJECTION_PATTERNS:
        if re.search(pattern, cleaned, flags=re.IGNORECASE):
            cleaned = re.sub(pattern, "[filtered]", cleaned, flags=re.IGNORECASE)
    return cleaned


def validate_ai_output(text: str, allowed_device_id: Optional[str]) -> str:
    # Enforce concise output limits and redact accidental token-like strings
    safe = re.sub(r"sk-[A-Za-z0-9]{16,}", "[REDACTED]", text).strip()
    if not safe:
        return "Unable to generate a recovery response right now. Please check your device status on the Recover tab."
    return safe[:2000]


def build_deterministic_fallback(
    *,
    user_message: str,
    context_summary: dict,
) -> str:
    device_name = context_summary.get("device_name") or "your smartphone"
    friendly = _build_friendly_chat_reply(user_message, context_summary.get("device_name"))
    if friendly is not None:
        return friendly

    online = context_summary.get("online", False)
    freshness = context_summary.get("freshness", "UNAVAILABLE")
    lost_mode = context_summary.get("lost_mode_enabled", False)
    lat = context_summary.get("latitude")
    lng = context_summary.get("longitude")
    address_name = context_summary.get("address_name")
    human_ago = context_summary.get("human_time_ago")
    ist_str = context_summary.get("formatted_time_ist")
    acc = context_summary.get("accuracy_meters")
    ble = context_summary.get("ble_sighting")
    sms_ok = context_summary.get("offline_sms_configured", False)
    sms_kw = context_summary.get("offline_sms_keyword") or "LOCATE"
    tenglish = _prefers_tenglish(user_message)

    has_coords = isinstance(lat, (int, float)) and isinstance(lng, (int, float))
    place_label = address_name or (f"coordinates {lat:.6f}, {lng:.6f}" if has_coords else None)
    timing_label = (
        f"{human_ago} ({ist_str})" if human_ago and ist_str
        else ist_str or human_ago or context_summary.get("device_timestamp") or "earlier"
    )
    maps_link = f"https://maps.google.com/?q={lat:.6f},{lng:.6f}" if has_coords else None

    lines: list[str] = []
    if tenglish:
        lines.append(f"Em bhayapadaku — nenu ippude mee {device_name} ni track chesi check chesthunna.")
        if has_coords:
            if online and freshness == "LIVE":
                lines.append(
                    f"Good news! Mee phone ippudu ONLINE lo undhi — **{place_label}** daggarlo active ga track avuthundhi."
                )
            elif freshness == "RECENT":
                lines.append(
                    f"Mee phone **{place_label}** area lo recent ga track ayindhi (network malli reconnect ayina ventane fresh ping vasthundhi)."
                )
            else:
                lines.append(
                    f"Phone currently offline lo undhi (last-known STALE location). Kani switch off/offline ayye mundhu last ga **{place_label}** daggarlo detect ayindhi."
                )
            lines.append(f"• Exact Location / Address: {place_label} ({lat:.6f}, {lng:.6f})")
            lines.append(f"• Time: {timing_label}" + (f" | Accuracy: ~{int(round(acc))}m" if acc else ""))
            lines.append(f"• Google Maps Link: {maps_link}")
        elif ble and ble.get("latitude") is not None:
            b_place = ble.get("address_name") or f"{ble['latitude']:.5f}, {ble['longitude']:.5f}"
            b_time = ble.get("formatted_time_ist") or ble.get("human_time_ago") or "recent"
            lines.append(
                f"Phone direct Net OFF lo unna, pakkana unna Mobile Recovery Bluetooth Crowd network mee phone ni **{b_place}** daggarlo spot chesindhi (Time: {b_time})."
            )
            lines.append(f"• Approx Crowd Spot: https://maps.google.com/?q={ble['latitude']:.6f},{ble['longitude']:.6f}")
        else:
            lines.append(
                f"No location coordinates are recorded yet for {device_name}. Phone offline/unlinked lo undi — Net ON ayina ventane or Bluetooth Crowd / Offline SMS dwara track cheyochu."
            )

        if "sim" in user_message.lower():
            lines.append(
                "• SIM teesesthe: Immediate ga carrier customer care ki call chesi SIM block cheyandi, Lost Mode ON pettukondi so thief Wi-Fi connect chesina phone lock & location vasthundhi."
            )
        elif not online:
            if sms_ok:
                lines.append(
                    f"• Net & Bluetooth rendu OFF unte: Mee Trusted Family phone nunchi **{sms_kw}** ani SMS pampandi — direct GPS Maps link reply vasthundhi!"
                )
            elif not lost_mode:
                lines.append(
                    "• Next Step: Recover tab lo Lost Mode ON cheyandi & Dashboard lo Offline SMS Trusted Number save chesukondi."
                )
        return "\n".join(lines)

    # Warm, intelligent English response
    lines.append(f"Don't worry — I'm checking **{device_name}** right now.")
    if has_coords:
        if online and freshness == "LIVE":
            lines.append(
                f"Good news: **{device_name}** is currently ONLINE and actively reporting from **{place_label}**."
            )
        elif freshness == "RECENT":
            lines.append(
                f"**{device_name}** was spotted recently near **{place_label}**."
            )
        else:
            lines.append(
                f"**{device_name}** is currently offline, so this is its last-known (STALE) spot before losing signal — do not treat stale coordinates as live movement."
            )
        lines.append(f"• Location / Address: {place_label} ({lat:.6f}, {lng:.6f})")
        lines.append(f"• Timing: {timing_label}" + (f" • Accuracy: ~{int(round(acc))} m" if acc else ""))
        lines.append(f"• Open on Maps: {maps_link}")
    elif ble and ble.get("latitude") is not None:
        b_place = ble.get("address_name") or f"{ble['latitude']:.5f}, {ble['longitude']:.5f}"
        b_time = ble.get("formatted_time_ist") or ble.get("human_time_ago") or "recently"
        lines.append(
            f"Direct GPS is offline right now, but a nearby Mobile Recovery Bluetooth Crowd helper spotted **{device_name}** near **{b_place}** at {b_time}."
        )
        lines.append(f"• Crowd Proximity Map: https://maps.google.com/?q={ble['latitude']:.6f},{ble['longitude']:.6f}")
    else:
        lines.append(
            f"No location coordinates are recorded yet for {device_name}. As soon as the phone connects to Wi-Fi/cellular data or is detected by Bluetooth Crowd, UMRN will capture its coordinates."
        )

    if "sim" in user_message.lower():
        lines.append(
            "• If your SIM was removed: contact your mobile carrier immediately to suspend the SIM, keep Lost Mode active so Wi-Fi check-ins still lock the phone, and never share your OTP or recovery codes."
        )
    elif not online and sms_ok:
        lines.append(
            f"• Offline SMS Backup ready: Send **{sms_kw}** from your Trusted Family Number to receive an automatic Google Maps link reply via cellular SMS."
        )
    elif not lost_mode:
        lines.append(
            "• Recommended next step: Open the Recover tab for live map navigation or enable Lost Mode to lock the screen."
        )

    return "\n".join(lines)


def build_voice_spoken_reply(
    *,
    user_message: str,
    context_summary: dict,
    action_result: Optional[dict] = None,
    movement_story: Optional[str] = None,
) -> str:
    """Short, natural human-sounding dialogue tailored for voice phone calls."""
    device_name = context_summary.get("device_name") or "your phone"
    friendly = _build_friendly_chat_reply(user_message, context_summary.get("device_name"))
    if friendly is not None and not action_result:
        return friendly

    tenglish = _prefers_tenglish(user_message)
    online = context_summary.get("online", False)
    freshness = context_summary.get("freshness", "UNAVAILABLE")
    lat = context_summary.get("latitude")
    lng = context_summary.get("longitude")
    address_name = context_summary.get("address_name")
    human_ago = context_summary.get("human_time_ago") or "recently"
    ble = context_summary.get("ble_sighting")
    sms_ok = context_summary.get("offline_sms_configured", False)
    sms_kw = context_summary.get("offline_sms_keyword") or "LOCATE"
    has_coords = isinstance(lat, (int, float)) and isinstance(lng, (int, float))

    parts: list[str] = []
    if action_result and action_result.get("summary"):
        parts.append(action_result["summary"])

    if movement_story:
        parts.append(movement_story)
        return " ".join(parts)

    if has_coords:
        area = address_name or "your recorded GPS spot"
        if tenglish:
            if online and freshness == "LIVE":
                parts.append(
                    f"Em bhayapadakandi! Mee {device_name} ippudu online lo undhi — {human_ago} {area} daggarlo live ga kanipinchindhi."
                )
            else:
                parts.append(
                    f"Mee {device_name} ippudu offline lo undhi, kaani {human_ago} last ga {area} daggarlo track ayindhi."
                )
            if not online and sms_ok:
                parts.append(
                    f"Net off lo unna mee family phone nunchi {sms_kw} ani SMS pedithe ventane location link vasthundhi."
                )
        else:
            if online and freshness == "LIVE":
                parts.append(
                    f"Do not worry, your {device_name} is online right now! It was seen {human_ago} near {area}."
                )
            else:
                parts.append(
                    f"Your {device_name} is offline at the moment, and its last known spot was {human_ago} near {area}."
                )
            if not online and sms_ok:
                parts.append(
                    f"You can also text {sms_kw} from your trusted family number for an offline SMS map reply."
                )
    elif ble and ble.get("latitude") is not None:
        b_place = ble.get("address_name") or "a nearby Bluetooth spot"
        b_ago = ble.get("human_time_ago") or "recently"
        if tenglish:
            parts.append(
                f"Direct net off lo unna, Bluetooth crowd network {b_ago} mee {device_name} ni {b_place} daggarlo spot chesindhi."
            )
        else:
            parts.append(
                f"Direct internet is off, but our Bluetooth crowd network spotted your {device_name} {b_ago} near {b_place}."
            )
    else:
        if tenglish:
            parts.append(
                f"Ippatiki {device_name} nunchi location signal raledhu. Net on avvagane ledha offline SMS dwara manam ventane track cheyochu."
            )
        else:
            parts.append(
                f"I do not see any recorded coordinates for {device_name} yet. As soon as it connects or receives an offline locate SMS, I will share the spot."
            )

    if "sim" in (user_message or "").lower():
        if tenglish:
            parts.append("SIM theesesthe ventane operator ki call chesi SIM block cheyandi mariyu Lost Mode on lo unchandi.")
        else:
            parts.append("If the SIM was removed, call your carrier right away to suspend the SIM and keep Lost Mode active.")

    return " ".join(parts).strip()


class AIAssistantClient:
    async def generate_reply(
        self,
        *,
        user_message: str,
        context_summary: dict,
        history: list[dict[str, str]],
        voice_mode: bool = False,
        action_result: Optional[dict] = None,
        movement_story: Optional[str] = None,
    ) -> tuple[str, str, bool]:
        """Returns (reply_text, provider_name, fallback_used)."""
        settings = get_settings()
        safe_message = sanitize_user_prompt(user_message)

        if not settings.ai_api_key:
            if voice_mode:
                return (
                    build_voice_spoken_reply(
                        user_message=safe_message,
                        context_summary=context_summary,
                        action_result=action_result,
                        movement_story=movement_story,
                    ),
                    "umrn-voice-partner",
                    True,
                )
            return (
                build_deterministic_fallback(
                    user_message=safe_message,
                    context_summary=context_summary,
                ),
                "umrn-policy-fallback",
                True,
            )

        minimized_context = {
            "device_id": context_summary.get("device_id"),
            "device_name": context_summary.get("device_name"),
            "online": context_summary.get("online"),
            "lost_mode_enabled": context_summary.get("lost_mode_enabled"),
            "location_freshness": context_summary.get("freshness"),
            "latitude": context_summary.get("latitude"),
            "longitude": context_summary.get("longitude"),
            "address_name": context_summary.get("address_name"),
            "human_time_ago": context_summary.get("human_time_ago"),
            "formatted_time_ist": context_summary.get("formatted_time_ist"),
            "last_location_timestamp": context_summary.get("device_timestamp"),
            "accuracy_meters": context_summary.get("accuracy_meters"),
            "ble_sighting": context_summary.get("ble_sighting"),
            "offline_sms_configured": context_summary.get("offline_sms_configured"),
            "action_executed": action_result,
            "movement_story": movement_story,
        }

        active_policy = SYSTEM_POLICY
        if voice_mode:
            active_policy = (
                f"{SYSTEM_POLICY}\n"
                "Speak as a calm, caring human friend on a voice phone call. Keep your reply concise (2-3 spoken sentences), "
                "use natural Tenglish or English matching the caller, and do NOT read raw coordinates or full https URLs aloud."
            )

        messages = [
            {"role": "system", "content": active_policy},
            {"role": "system", "content": f"Authorized minimal device context: {minimized_context}"},
        ]
        for turn in history[-8:]:
            messages.append({"role": turn["role"], "content": sanitize_user_prompt(turn["content"])})
        messages.append({"role": "user", "content": safe_message})

        try:
            async with httpx.AsyncClient(timeout=settings.ai_timeout_seconds) as client:
                resp = await client.post(
                    f"{settings.ai_api_base_url.rstrip('/')}/chat/completions",
                    headers={
                        "Authorization": f"Bearer {settings.ai_api_key}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": settings.ai_model,
                        "messages": messages,
                        "max_tokens": 220 if voice_mode else settings.ai_max_output_tokens,
                        "temperature": 0.45 if voice_mode else 0.25,
                    },
                )
                resp.raise_for_status()
                data = resp.json()
                raw_reply = data["choices"][0]["message"]["content"]
                validated = validate_ai_output(raw_reply, context_summary.get("device_id"))
                return validated, settings.ai_model, False
        except Exception as exc:
            logger.warning("AI provider call failed (%s); using safe policy fallback.", type(exc).__name__)
            if voice_mode:
                return (
                    build_voice_spoken_reply(
                        user_message=safe_message,
                        context_summary=context_summary,
                        action_result=action_result,
                        movement_story=movement_story,
                    ),
                    "umrn-voice-partner",
                    True,
                )
            return (
                build_deterministic_fallback(
                    user_message=safe_message,
                    context_summary=context_summary,
                ),
                "umrn-policy-fallback",
                True,
            )


ai_client = AIAssistantClient()
