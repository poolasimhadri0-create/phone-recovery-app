from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field


class ChatHistoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=1500)


class AssistantChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=1000)
    device_id: Optional[str] = Field(default=None, max_length=40)
    conversation_id: Optional[str] = Field(default=None, max_length=64)
    history: list[ChatHistoryMessage] = Field(default_factory=list, max_length=10)
    voice_mode: bool = False


class AssistantChatResponse(BaseModel):
    conversation_id: str
    reply: str
    provider: str
    context_device_id: Optional[str] = None
    freshness_note: Optional[str] = None
    fallback_used: bool = False
    action_taken: Optional[str] = None
    maps_url: Optional[str] = None


class VoiceSessionRequest(BaseModel):
    device_id: Optional[str] = Field(default=None, max_length=40)
    voice_pref: str = Field(default="auto", max_length=24)
    prefer_realtime: bool = False


class VoiceSessionResponse(BaseModel):
    conversation_id: str
    mode: Literal["openai_realtime", "indian_neural_call"]
    realtime_supported: bool = False
    client_secret: Optional[str] = None
    model: Optional[str] = None
    voice: str
    greeting_text: str
    greeting_audio_base64: Optional[str] = None
    greeting_audio_mime: str = "audio/mpeg"
    context_device_id: Optional[str] = None
    device_name: Optional[str] = None
    tools: list[dict] = Field(default_factory=list)
    realtime_fallback_reason: Optional[str] = None


class VoiceTurnRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=1000)
    device_id: Optional[str] = Field(default=None, max_length=40)
    conversation_id: Optional[str] = Field(default=None, max_length=64)
    voice_pref: str = Field(default="auto", max_length=24)
    history: list[ChatHistoryMessage] = Field(default_factory=list, max_length=10)


class VoiceTurnResponse(BaseModel):
    conversation_id: str
    reply: str
    spoken_text: str
    provider: str
    voice_used: str
    audio_base64: Optional[str] = None
    audio_mime: str = "audio/mpeg"
    context_device_id: Optional[str] = None
    action_taken: Optional[str] = None
    maps_url: Optional[str] = None


class VoiceToolRequest(BaseModel):
    tool_name: Literal["ping_live_gps", "enable_lost_mode", "cancel_lost_mode", "get_movement_story", "check_sms_backup"]
    device_id: Optional[str] = Field(default=None, max_length=40)
    lock_message: Optional[str] = Field(default=None, max_length=240)
    contact_phone: Optional[str] = Field(default=None, max_length=32)


class VoiceToolResponse(BaseModel):
    tool_name: str
    ok: bool
    summary: str
    data: dict = Field(default_factory=dict)


class RegisterPushTokenRequest(BaseModel):
    fcm_token: str = Field(..., min_length=16, max_length=512)
    device_id: Optional[str] = Field(default=None, max_length=40)
    platform: Literal["android", "ios", "web"] = "android"


class NotificationItem(BaseModel):
    id: str
    device_id: Optional[str] = None
    event_type: str
    severity: str
    title: str
    body: str
    delivery_status: str
    is_read: bool
    created_at: datetime


class SecurityEventItem(BaseModel):
    id: str
    device_id: Optional[str] = None
    event_type: str
    severity: str
    title: str
    description: Optional[str] = None
    correlation_id: Optional[str] = None
    created_at: datetime


class OfflineDiscoveryIngestRequest(BaseModel):
    ephemeral_identifier: str = Field(..., min_length=12, max_length=128)
    reporter_pseudonym: str = Field(..., min_length=8, max_length=128)
    report_nonce: str = Field(..., min_length=8, max_length=64)
    encrypted_payload: str = Field(..., min_length=16, max_length=4096)
    integrity_mac: str = Field(..., min_length=16, max_length=128)
    approx_latitude: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    approx_longitude: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    observed_at: datetime
