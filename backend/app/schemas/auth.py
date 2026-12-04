from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator


class FirebaseRegisterRequest(BaseModel):
    firebase_token: str = Field(..., min_length=16, description="Firebase ID token obtained after Firebase Phone Auth.")
    accepted_terms: bool = Field(..., description="Must be True to register.")
    preferred_language: str = Field(default="en", max_length=16)

    @field_validator("accepted_terms")
    @classmethod
    def must_accept_terms(cls, v: bool) -> bool:
        if not v:
            raise ValueError("Terms of Service and Privacy Policy must be accepted.")
        return v


class FirebaseVerifyRequest(BaseModel):
    firebase_token: str = Field(..., min_length=16)
    trusted_device_label: Optional[str] = Field(default=None, max_length=120)


class RefreshTokenRequest(BaseModel):
    refresh_token: str = Field(..., min_length=16)


class LogoutRequest(BaseModel):
    revoke_all_sessions: bool = False


class AccountRecoveryRequest(BaseModel):
    method: Literal["recovery_code", "passkey_assertion"] = "recovery_code"
    phone_e164: Optional[str] = Field(default=None, pattern=r"^\+[1-9]\d{6,14}$")
    recovery_code: Optional[str] = Field(default=None, min_length=4, max_length=32)
    firebase_token: Optional[str] = Field(
        default=None,
        description="Optional secondary Firebase verification token from a trusted email/provider.",
    )
    webauthn_credential_id: Optional[str] = Field(default=None, max_length=255)
    webauthn_signature_b64: Optional[str] = Field(default=None, max_length=1024)
    webauthn_challenge: Optional[str] = Field(default=None, max_length=255)
    revoke_existing_sessions: bool = False


class UserSummary(BaseModel):
    id: str
    phone_e164: str
    status: str
    passkey_enabled: bool
    unused_recovery_codes_count: int = 0
    created_at: datetime


class TokenPairResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in_seconds: int
    user: UserSummary


class RecoveryCodesIssuedResponse(BaseModel):
    codes: list[str] = Field(..., description="Displayed at generation time. Backend stores only salted hashes.")
    warning: str = "Save or remember this permanent UMRN recovery code to access your account if your phone is lost."


class SetCustomRecoveryCodeRequest(BaseModel):
    code: str = Field(..., min_length=4, max_length=16, description="Custom 4-16 character number or word code.")

    @field_validator("code")
    @classmethod
    def validate_custom_code(cls, v: str) -> str:
        import re

        cleaned = " ".join((v or "").strip().split()).upper()
        if not re.fullmatch(r"[A-Z0-9-]+", cleaned):
            raise ValueError("Use only numbers and/or English letters (4 to 16 characters, no spaces).")
        if len(cleaned.replace("-", "")) < 4:
            raise ValueError("Recovery code must have at least 4 letters or numbers.")
        return cleaned
