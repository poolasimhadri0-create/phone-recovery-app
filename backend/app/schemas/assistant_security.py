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


class AssistantChatResponse(BaseModel):
    conversation_id: str
    reply: str
    provider: str
    context_device_id: Optional[str] = None
    freshness_note: Optional[str] = None
    fallback_used: bool = False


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
