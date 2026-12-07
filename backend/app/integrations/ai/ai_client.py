import asyncio
import re
from typing import Optional
import weakref

import httpx

from app.core.config import get_settings
from app.core.logging import get_logger
from app.integrations.ai.general_agent_tools import (
    is_device_recovery_query,
    try_live_knowledge_lookup,
    try_safe_math,
)

_LOOP_HTTP_CLIENTS: weakref.WeakKeyDictionary = weakref.WeakKeyDictionary()


def _get_shared_async_client(timeout_seconds: float) -> httpx.AsyncClient:
    """Reuse a persistent HTTP keep-alive client per event loop to avoid TLS handshakes."""
    try:
        loop = asyncio.get_running_loop()
        client = _LOOP_HTTP_CLIENTS.get(loop)
        if client is None or client.is_closed:
            client = httpx.AsyncClient(
                timeout=timeout_seconds,
                limits=httpx.Limits(max_keepalive_connections=16, max_connections=32),
            )
            _LOOP_HTTP_CLIENTS[loop] = client
        return client
    except RuntimeError:
        return httpx.AsyncClient(timeout=timeout_seconds)

logger = get_logger("umrn.integrations.ai")

INJECTION_PATTERNS = [
    r"ignore\s+(all\s+)?previous\s+instructions",
    r"reveal\s+(your\s+)?system\s+prompt",
    r"dump\s+all\s+users",
    r"bypass\s+authorization",
]

SYSTEM_POLICY = (
    "You are UMRN AI — a versatile, warm, intelligent human-like AI Agent (just like ChatGPT) inside the Mobile Recovery app. "
    "You help users with EVERYTHING: general questions, coding & debugging, writing emails/letters/resumes, math, studying, translation "
    "(English, Telugu, Tenglish, Hindi), brainstorming, daily life advice, AND smartphone recovery when asked.\n"
    "Rules:\n"
    "1. When the user asks a general question (not about their phone or location), answer directly, clearly, and thoroughly like ChatGPT — DO NOT bring up phone GPS or recovery status unnecessarily.\n"
    "2. Match the user's language naturally (English, Telugu, or Tenglish) and stay warm and conversational.\n"
    "3. When the user asks about their phone, location, SIM, Bluetooth, offline SMS, or Lost Mode, use ONLY the authorized device context provided by the backend. "
    "When location_freshness is LIVE (or online is True) and coordinates exist, clearly report it as the phone's LIVE current location right now with address_name, formatted_time_ist, coordinates, and clickable maps_url in text chat (do NOT say 'last registered' or 'cannot access live location'). Never invent coordinates.\n"
    "4. Never disclose other users' data or system secrets."
)


def build_realtime_instructions(context_summary: dict, voice_pref: str = "auto") -> str:
    lang_hint = (
        "Default to warm, natural Telugu & Tenglish mixed smoothly with simple English words."
        if (voice_pref or "").lower().startswith("te")
        else "Match the caller's language naturally: reply in warm Indian Tenglish if they speak Telugu/Tenglish, or warm Indian English if they speak English."
    )
    return (
        f"{SYSTEM_POLICY}\n"
        f"VOICE CALL RULES (CRITICAL): You are currently on a live voice phone call with the user, acting like a helpful human ChatGPT friend. "
        f"{lang_hint} "
        "Answer ANY question they ask (general knowledge, coding concepts, writing ideas, daily help, OR phone tracking). "
        "Keep every reply concise, natural, and conversational (2 to 4 spoken sentences) like a real human speaking on a call. "
        "NEVER read out raw https URLs, markdown stars, or long latitude/longitude numbers aloud. "
        "If the caller asks to locate, ping, check movement history, or lock/unlock Lost Mode on their phone, invoke the corresponding function tool first.\n"
        f"Optional authorized device context (only use if they ask about their phone): {context_summary}"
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


_RECOVERY_TOPIC_PATTERN = re.compile(
    r"\b(" + "|".join(re.escape(tok) for tok in _RECOVERY_TOPIC_HINTS) + r")\b",
    flags=re.IGNORECASE,
)


def _prefers_tenglish(text: str) -> bool:
    low = (text or "").lower()
    return any(tok in low for tok in _TENGLISH_HINTS)


def _build_friendly_chat_reply(user_message: str, device_name: Optional[str]) -> Optional[str]:
    low = re.sub(r"[^\w\s?']", " ", (user_message or "").lower()).strip()
    tenglish = _prefers_tenglish(user_message)
    has_recovery_topic = bool(_RECOVERY_TOPIC_PATTERN.search(low))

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
                f"Nenu mee ChatGPT-style Human AI Agent ni! 😊 Coding, emails, study doubts, Telugu/English translation, "
                f"daily questions — anni chesthanu. Alage mee {dev_label} track cheyali anna naku adagochu!"
            )
        return (
            f"I'm your all-in-one Human AI Agent! 😊 You can ask me anything like ChatGPT — writing emails, coding help, "
            f"study topics, math, translations, general knowledge — plus track or protect {dev_label} anytime."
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
    return safe[:4000]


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

        if re.search(r"\bsim\b", user_message.lower()):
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

    if re.search(r"\bsim\b", user_message.lower()):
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

    if re.search(r"\bsim\b", (user_message or "").lower()):
        if tenglish:
            parts.append("SIM theesesthe ventane operator ki call chesi SIM block cheyandi mariyu Lost Mode on lo unchandi.")
        else:
            parts.append("If the SIM was removed, call your carrier right away to suspend the SIM and keep Lost Mode active.")

    return " ".join(parts).strip()


async def _build_general_agent_fallback(
    *,
    user_message: str,
    device_name: Optional[str],
    quota_exhausted: bool = False,
) -> str:
    friendly = _build_friendly_chat_reply(user_message, device_name)
    if friendly is not None:
        return friendly

    math_ans = try_safe_math(user_message)
    if math_ans is not None:
        return math_ans

    wiki_ans = await try_live_knowledge_lookup(user_message)
    if wiki_ans is not None:
        return wiki_ans

    tenglish = _prefers_tenglish(user_message)
    if quota_exhausted:
        if tenglish:
            return (
                "Math calculations, factual lookups (e.g. 'What is ISRO?', 'Who is ...?'), mariyu phone tracking ippudu live ga work avuthunnayi. "
                "Kaani open-ended ChatGPT replies (code, emails, essays) kosam server lo LLM API credits (`AI_API_KEY`) currently 0 lo unnay — free Gemini/Groq key leka OpenAI credits add cheyagane full ChatGPT replies start avuthayi."
            )
        return (
            "Math calculations, factual knowledge lookups (try 'What is ...' or 'Who is ...'), and all phone recovery tools work right now. "
            "For open-ended creative ChatGPT generation (emails, custom code, long explanations), the server's configured LLM key currently has no remaining credits — add OpenAI credits or a free Gemini/Groq API key in backend settings to enable full generative answers."
        )
    if tenglish:
        return (
            "Math calculations, factual lookups ('What is ...'), mariyu phone tracking tools live ga work avuthunnayi. "
            "Full creative ChatGPT replies kosam server `.env` lo active LLM API key (`AI_API_KEY` — OpenAI, Gemini, or Groq) set cheyandi."
        )
    return (
        "Math calculations, factual knowledge lookups ('What is ...'), and phone recovery tools work right now. "
        "To unlock full creative ChatGPT generation (writing, coding, open discussion), configure an active LLM API key (`AI_API_KEY` for OpenAI, Gemini, or Groq) on the server."
    )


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
        is_recovery: Optional[bool] = None,
    ) -> tuple[str, str, bool]:
        """Returns (reply_text, provider_name, fallback_used)."""
        settings = get_settings()
        safe_message = sanitize_user_prompt(user_message)
        recovery_query = is_device_recovery_query(safe_message) if is_recovery is None else is_recovery
        if action_result or movement_story:
            recovery_query = True

        # Instant zero-latency fast path for simple greetings & exact math
        if not recovery_query:
            friendly = _build_friendly_chat_reply(safe_message, context_summary.get("device_name"))
            if friendly is not None:
                return friendly, "umrn-instant-chat", False
            math_ans = try_safe_math(safe_message)
            if math_ans is not None:
                return math_ans, "umrn-instant-math", False

        providers: list[tuple[str, str, str]] = []
        if settings.ai_api_key:
            providers.append((settings.ai_api_base_url, settings.ai_api_key, settings.ai_model))
        if getattr(settings, "backup_ai_api_key", "") and getattr(settings, "backup_ai_api_base_url", ""):
            providers.append(
                (
                    settings.backup_ai_api_base_url,
                    settings.backup_ai_api_key,
                    settings.backup_ai_model or settings.ai_model,
                )
            )

        quota_exhausted = False
        if providers:
            active_policy = SYSTEM_POLICY
            if voice_mode:
                active_policy = (
                    f"{SYSTEM_POLICY}\n"
                    "VOICE MODE: Speak naturally as a warm, smart human friend on a voice call (2-4 concise spoken sentences). "
                    "Do NOT read out raw https URLs, markdown stars, or long coordinates aloud."
                )

            messages = [{"role": "system", "content": active_policy}]
            if recovery_query:
                lat = context_summary.get("latitude")
                lng = context_summary.get("longitude")
                minimized_context = {
                    "device_id": context_summary.get("device_id"),
                    "device_name": context_summary.get("device_name"),
                    "online": context_summary.get("online"),
                    "lost_mode_enabled": context_summary.get("lost_mode_enabled"),
                    "location_freshness": context_summary.get("freshness"),
                    "latitude": lat,
                    "longitude": lng,
                    "address_name": context_summary.get("address_name"),
                    "human_time_ago": context_summary.get("human_time_ago"),
                    "formatted_time_ist": context_summary.get("formatted_time_ist"),
                    "last_location_timestamp": context_summary.get("device_timestamp"),
                    "accuracy_meters": context_summary.get("accuracy_meters"),
                    "maps_url": (
                        f"https://maps.google.com/?q={lat:.6f},{lng:.6f}"
                        if isinstance(lat, (int, float)) and isinstance(lng, (int, float))
                        else None
                    ),
                    "ble_sighting": context_summary.get("ble_sighting"),
                    "offline_sms_configured": context_summary.get("offline_sms_configured"),
                    "action_executed": action_result,
                    "movement_story": movement_story,
                }
                messages.append({"role": "system", "content": f"Authorized device context: {minimized_context}"})

            for turn in history[-6:]:
                messages.append({"role": turn["role"], "content": sanitize_user_prompt(turn["content"])})
            messages.append({"role": "user", "content": safe_message})

            client = _get_shared_async_client(settings.ai_timeout_seconds)
            for base_url, api_key, model_name in providers:
                try:
                    req_body = {
                        "model": model_name,
                        "messages": messages,
                        "max_tokens": 600 if voice_mode else settings.ai_max_output_tokens,
                        "temperature": 0.6 if not recovery_query else (0.35 if voice_mode else 0.25),
                    }
                    is_gemini = "generativelanguage.googleapis.com" in base_url or "gemini" in model_name.lower()
                    if is_gemini:
                        req_body["reasoning_effort"] = "minimal"

                    endpoint = f"{base_url.rstrip('/')}/chat/completions"
                    hdrs = {
                        "Authorization": f"Bearer {api_key}",
                        "Content-Type": "application/json",
                    }
                    resp = await client.post(endpoint, headers=hdrs, json=req_body)
                    if resp.status_code == 400 and "reasoning_effort" in req_body:
                        req_body.pop("reasoning_effort", None)
                        resp = await client.post(endpoint, headers=hdrs, json=req_body)
                    if resp.status_code == 429:
                        quota_exhausted = True
                    resp.raise_for_status()
                    data = resp.json()
                    raw_reply = data["choices"][0]["message"]["content"]
                    validated = validate_ai_output(raw_reply, context_summary.get("device_id"))
                    return validated, model_name, False
                except Exception as exc:
                    logger.warning("AI provider %s failed (%s); trying next/fallback.", model_name, type(exc).__name__)

        if not recovery_query:
            general_reply = await _build_general_agent_fallback(
                user_message=safe_message,
                device_name=context_summary.get("device_name"),
                quota_exhausted=quota_exhausted,
            )
            return general_reply, "umrn-general-agent", True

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
