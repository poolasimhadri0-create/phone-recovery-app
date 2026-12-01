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
    "You are the PHONE RECOVERY UMRN AI Assistant. "
    "Strictly follow these safety rules:\n"
    "1. Only discuss the authorized user's selected device context provided by the backend.\n"
    "2. Never invent coordinates, addresses, or claim a location is live when it is STALE or UNAVAILABLE.\n"
    "3. Explain clearly when a device is offline or when a SIM card is removed.\n"
    "4. Never disclose other users' data or secrets, and never claim to execute locks/deletions directly."
)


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

    lines = [f"Guidance for {device_name}:"]
    if not online:
        lines.append(
            "• Your device is currently offline. Live GPS tracking cannot reach an offline phone."
        )
    if freshness == "UNAVAILABLE":
        lines.append(
            "• No location coordinates are recorded yet. If Lost Mode is enabled, UMRN will capture coordinates when the device next connects to Wi-Fi or cellular data."
        )
    elif freshness == "STALE":
        lines.append(
            f"• Only a STALE last-known location is available (captured at {context_summary.get('device_timestamp', 'earlier')}). Do not treat stale data as live movement."
        )
    else:
        lines.append(
            f"• A {freshness} location signal is recorded (accuracy: {context_summary.get('accuracy_meters', 'unknown')} m). Open the Recover tab for Google Maps directions."
        )

    if "sim" in user_message.lower():
        lines.append(
            "• If the SIM was removed: contact your mobile carrier immediately to suspend the SIM, keep Lost Mode active so Wi-Fi check-ins still lock the phone, and do not share your OTP or recovery codes."
        )
    elif not lost_mode:
        lines.append(
            "• Recommended next step: Enable Lost Mode from Device Details after confirming in the UI."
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
            "last_location_timestamp": context_summary.get("device_timestamp"),
            "accuracy_meters": context_summary.get("accuracy_meters"),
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
