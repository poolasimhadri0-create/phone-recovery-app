from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from pydantic import BaseModel, Field, field_validator


class LocationIngestRequest(BaseModel):
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    accuracy: Optional[float] = Field(default=None, ge=0.0, le=50000.0)
    timestamp: datetime = Field(..., description="UTC ISO-8601 timestamp captured on the device.")
    source: str = Field(..., min_length=2, max_length=64, examples=["GPS", "Fused GPS + Wi-Fi"])
    nonce: str = Field(..., min_length=8, max_length=64, description="Single-use anti-replay nonce.")
    signature_b64: Optional[str] = Field(
        default=None,
        max_length=1024,
        description="Base64 signature of '<device_id>:<latitude>:<longitude>:<timestamp>:<nonce>' signed by device private key.",
    )
    battery_level: Optional[int] = Field(default=None, ge=0, le=100)
    metadata: Optional[dict[str, Any]] = None

    @field_validator("timestamp")
    @classmethod
    def validate_timestamp(cls, value: datetime) -> datetime:
        ts = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
        now = datetime.now(timezone.utc)
        if ts > now + timedelta(minutes=5):
            raise ValueError("Location timestamp cannot be in the future.")
        if ts < now - timedelta(days=30):
            raise ValueError("Location timestamp is too old (>30 days).")
        return ts


class LocationHistoryItem(BaseModel):
    id: str
    latitude: float
    longitude: float
    accuracy_meters: Optional[float] = None
    source: str
    provenance_trust: str
    signature_verified: bool
    device_timestamp: datetime
    server_received_at: datetime
    freshness: str


class LocationHistoryResponse(BaseModel):
    device_id: str
    items: list[LocationHistoryItem]
    total: int
    page: int
    page_size: int
    has_more: bool


class LostModeRequest(BaseModel):
    lock_message: Optional[str] = Field(default="This device is protected by UMRN Lost Mode.", max_length=255)
    contact_phone: Optional[str] = Field(default=None, max_length=32)
    duration_minutes: int = Field(default=60, ge=5, le=1440)


class LostModeResponse(BaseModel):
    device: dict[str, Any]
    recovery_session_id: str
    status: str
    expires_at: datetime
    offline_notice: Optional[str] = None
