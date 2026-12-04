from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator


class DevicePermissionsPayload(BaseModel):
    location_granted: bool = True
    notifications_granted: bool = False
    battery_permitted: bool = False


def _validate_public_key_pem(v: str) -> str:
    if "PRIVATE KEY" in v.upper():
        raise ValueError("Private keys must never be sent to or stored by the backend.")
    if "PUBLIC KEY" not in v.upper():
        raise ValueError("public_key must be a valid PEM-encoded PUBLIC KEY.")
    return v.strip()


class DeviceEnrollRequest(BaseModel):
    device_name: str = Field(..., min_length=1, max_length=120)
    platform: Literal["Android", "iOS", "Web", "Other"] = "Android"
    model: Optional[str] = Field(default=None, max_length=120)
    os_version: Optional[str] = Field(default=None, max_length=64)
    public_key: str = Field(
        ...,
        min_length=32,
        max_length=4096,
        description="PEM-encoded public key generated on-device. Backend NEVER accepts or stores private keys.",
    )
    key_algorithm: Literal["ED25519", "ECDSA_P256", "RSA_SHA256"] = "ECDSA_P256"
    permissions: DevicePermissionsPayload = Field(default_factory=DevicePermissionsPayload)

    @field_validator("public_key")
    @classmethod
    def reject_private_keys(cls, v: str) -> str:
        return _validate_public_key_pem(v)


class DeviceBindKeyRequest(BaseModel):
    public_key: str = Field(..., min_length=32, max_length=4096)
    key_algorithm: Literal["ED25519", "ECDSA_P256", "RSA_SHA256"] = "ECDSA_P256"
    location_granted: Optional[bool] = None

    @field_validator("public_key")
    @classmethod
    def reject_private_keys(cls, v: str) -> str:
        return _validate_public_key_pem(v)


class DeviceSmsLocateConfigRequest(BaseModel):
    trusted_phone: Optional[str] = Field(default=None, max_length=32)
    keyword: str = Field(default="UMRN LOCATE", min_length=3, max_length=40)

    @field_validator("trusted_phone")
    @classmethod
    def validate_trusted_phone(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        stripped = v.strip()
        if not stripped:
            return None
        digits = "".join(ch for ch in stripped if ch.isdigit())
        if len(digits) < 7 or len(digits) > 15:
            raise ValueError("Enter a valid trusted family phone number (7 to 15 digits).")
        return ("+" + digits) if stripped.startswith("+") else digits

    @field_validator("keyword")
    @classmethod
    def validate_keyword(cls, v: str) -> str:
        collapsed = " ".join((v or "").strip().split()).upper()
        if len(collapsed) < 3 or len(collapsed) > 40:
            raise ValueError("SMS keyword must be between 3 and 40 characters.")
        return collapsed


class LocationSnapshotResponse(BaseModel):
    device_id: str
    latitude: float
    longitude: float
    accuracy_meters: Optional[float] = None
    device_timestamp: datetime
    server_received_at: datetime
    source: str
    address_label: Optional[str] = None
    provenance_trust: str
    signature_verified: bool
    freshness: Literal["LIVE", "RECENT", "STALE"]
    is_stale: bool
    is_live: bool
    device_online: bool


class NoLocationResponse(BaseModel):
    device_id: str
    available: bool = False
    device_online: bool
    message: str = "No location data recorded for this device yet."


class DeviceResponse(BaseModel):
    id: str
    owner_id: str
    device_id: str
    device_name: str
    platform: str
    model: Optional[str] = None
    os_version: Optional[str] = None
    enrolled_at: datetime
    last_seen_at: Optional[datetime] = None
    last_location_at: Optional[datetime] = None
    status: str
    online: bool
    lost_mode_enabled: bool
    lost_mode_message: Optional[str] = None
    location_permitted: bool
    battery_permitted: bool
    battery_level: Optional[int] = None
    last_location: Optional[LocationSnapshotResponse] = None
    ble_beacon_id: Optional[str] = None
    offline_sms_contact_phone: Optional[str] = None
    offline_sms_keyword: str = "UMRN LOCATE"
    locate_pending: bool = False
    pending_command: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class DeviceListResponse(BaseModel):
    devices: list[DeviceResponse]
    total: int
