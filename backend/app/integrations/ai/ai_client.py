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
    "You are the caring, intelligent human recovery partner for PHONE RECOVERY UMRN. "
    "Respond naturally and warmly — reassure the user (never robotic), use the user's language (English or Tenglish if they write in Tenglish), "
    "state the exact address, coordinates, Google Maps link, and exact timing when available from context.\n"
    "Strictly follow these safety rules:\n"
    "1. Only discuss the authorized user's selected device context provided by the backend.\n"
    "2. Never invent coordinates, addresses, or claim a location is live when it is STALE or UNAVAILABLE.\n"
    "3. Explain clearly when a device is offline or when a SIM card is removed.\n"
    "4. Never disclose other users' data or secrets, and never claim to execute locks/deletions directly."
)

_TENGLISH_HINTS = (
    "ekkada", "ekada", "na phone", "na mobile", "naa phone", "poyindhi", "poindi",
    "cheppu", "chey", "bayapad", "bhayapad", "undi", "undhi", "ledhu", "ledu",
    "choodu", "chudu", "track chey", "switch off", "epudu", "eppudu",
)


def _prefers_tenglish(text: str) -> bool:
    low = (text or "").lower()
    return any(tok in low for tok in _TENGLISH_HINTS)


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
    sms_kw = context_summary.get("offline_sms_keyword") or "UMRN LOCATE"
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


class AIAssistantClient:
    async def generate_reply(
        self,
        *,
        user_message: str,
        context_summary: dict,
        history: list[dict[str, str]],
    ) -> tuple[str, str, bool]:
        """Returns (reply_text, provider_name, fallback_used)."""
        settings = get_settings()
        safe_message = sanitize_user_prompt(user_message)

        if not settings.ai_api_key:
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
        }

        messages = [
            {"role": "system", "content": SYSTEM_POLICY},
            {"role": "system", "content": f"Authorized minimal device context: {minimized_context}"},
        ]
        for turn in history[-6:]:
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
                        "max_tokens": settings.ai_max_output_tokens,
                        "temperature": 0.2,
                    },
                )
                resp.raise_for_status()
                data = resp.json()
                raw_reply = data["choices"][0]["message"]["content"]
                validated = validate_ai_output(raw_reply, context_summary.get("device_id"))
                return validated, settings.ai_model, False
        except Exception as exc:
            logger.warning("AI provider call failed (%s); using safe policy fallback.", type(exc).__name__)
            return (
                build_deterministic_fallback(
                    user_message=safe_message,
                    context_summary=context_summary,
                ),
                "umrn-policy-fallback",
                True,
            )


ai_client = AIAssistantClient()
