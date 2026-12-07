import asyncio
import base64
import re
from typing import Optional

import edge_tts
import httpx

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger("umrn.integrations.voice")

_TELUGU_VOICE_HINTS = (
    "ekkada", "ekada", "undhi", "undi", "cheppu", "chey", "bhayapad", "bayapad",
    "nenu", "meeru", "meeku", "phone", "bagun", "namaskaram", "sare", "avunu",
    "kaadhu", "ledhu", "ledu", "thappakunda", "pakkana", "mundhu", "taruvatha",
)


def _has_telugu_script(text: str) -> bool:
    return bool(re.search(r"[\u0C00-\u0C7F]", text or ""))


def select_neural_voice(text: str, voice_pref: str = "auto") -> str:
    """Pick the most natural Indian English or Telugu neural voice for the response."""
    settings = get_settings()
    pref = (voice_pref or "auto").strip().lower()
    if pref in ("te-in", "telugu", "te"):
        return settings.voice_indian_te
    if pref in ("en-in-male", "prabhat", "male"):
        return settings.voice_indian_male
    if pref in ("en-in", "english", "en"):
        return settings.voice_indian_en

    low = (text or "").lower()
    if _has_telugu_script(text) or any(tok in low for tok in _TELUGU_VOICE_HINTS):
        return settings.voice_indian_te
    return settings.voice_indian_en


def clean_text_for_speech(text: str) -> str:
    """Turn Markdown/URL chat text into smooth spoken dialogue for phone calls."""
    cleaned = text or ""
    cleaned = re.sub(r"https?://\S+", "", cleaned)
    cleaned = re.sub(r"\(\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\s*\)", "", cleaned)
    cleaned = re.sub(r"\b-?\d{1,2}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}\b", "", cleaned)
    cleaned = re.sub(r"[*_`•📍🗺️📞😊👍✅🔒🛡️]+", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:900]


_SPEECH_CACHE: dict[tuple[str, str], str] = {}


async def _run_edge_tts_stream(speech_text: str, voice: str) -> bytes:
    communicate = edge_tts.Communicate(speech_text, voice, rate="+6%")
    audio_bytes = bytearray()
    async for chunk in communicate.stream():
        if chunk.get("type") == "audio" and chunk.get("data"):
            audio_bytes.extend(chunk["data"])
    return bytes(audio_bytes)


async def synthesize_speech_base64(
    text: str,
    voice_pref: str = "auto",
) -> tuple[Optional[str], str]:
    """Synthesize MP3 audio via Microsoft Edge Indian/Telugu neural voices."""
    speech_text = clean_text_for_speech(text)
    if not speech_text:
        return None, "none"

    voice = select_neural_voice(speech_text, voice_pref)
    cache_key = (voice, speech_text)
    if cache_key in _SPEECH_CACHE:
        return _SPEECH_CACHE[cache_key], voice

    try:
        raw_bytes = await asyncio.wait_for(_run_edge_tts_stream(speech_text, voice), timeout=4.5)
        if not raw_bytes:
            return None, voice
        b64 = base64.b64encode(raw_bytes).decode("ascii")
        if len(speech_text) <= 220 and len(_SPEECH_CACHE) < 32:
            _SPEECH_CACHE[cache_key] = b64
        return b64, voice
    except Exception as exc:
        logger.warning("Neural TTS synthesis failed (%s); client can use device TTS.", type(exc).__name__)
        return None, voice


async def create_realtime_client_secret(
    *,
    instructions: str,
    tools: list[dict],
    voice: Optional[str] = None,
) -> dict:
    """Create a short-lived ephemeral WebRTC key via OpenAI /v1/realtime/client_secrets."""
    settings = get_settings()
    if not settings.ai_api_key:
        return {"supported": False, "reason": "OpenAI API key is not configured."}

    chosen_voice = voice or settings.voice_realtime_voice
    payload = {
        "session": {
            "type": "realtime",
            "model": settings.voice_realtime_model,
            "instructions": instructions,
            "audio": {"output": {"voice": chosen_voice}},
            "tools": tools,
        }
    }
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                f"{settings.ai_api_base_url.rstrip('/')}/realtime/client_secrets",
                headers={
                    "Authorization": f"Bearer {settings.ai_api_key}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
            if resp.status_code != 200:
                return {
                    "supported": False,
                    "reason": f"Realtime session unavailable (HTTP {resp.status_code}).",
                }
            data = resp.json()
            return {
                "supported": True,
                "client_secret": data.get("value"),
                "expires_at": data.get("expires_at"),
                "model": settings.voice_realtime_model,
                "voice": chosen_voice,
            }
    except Exception as exc:
        logger.warning("Realtime client secret failed (%s)", type(exc).__name__)
        return {"supported": False, "reason": "Unable to reach OpenAI Realtime service."}
