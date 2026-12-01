from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import rate_limiter
from app.dependencies.auth import AuthContext, get_current_auth
from app.schemas.auth import (
    AccountRecoveryRequest,
    FirebaseRegisterRequest,
    FirebaseVerifyRequest,
    LogoutRequest,
    RecoveryCodesIssuedResponse,
    RefreshTokenRequest,
    TokenPairResponse,
)
from app.services.auth_service import AuthService

router = APIRouter(prefix="/auth", tags=["Authentication & Recovery"])


def _client_key(request: Request, suffix: str) -> str:
    ip = request.client.host if request.client else "unknown"
    return f"auth:{suffix}:{ip}"


@router.post("/register", response_model=TokenPairResponse, status_code=status.HTTP_201_CREATED)
def register(req: FirebaseRegisterRequest, request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    rate_limiter.check_rate_limit(_client_key(request, "register"), settings.rate_limit_auth_per_minute)
    return AuthService(db).register_with_firebase(req)


@router.post("/verify", response_model=TokenPairResponse)
def verify(req: FirebaseVerifyRequest, request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    rate_limiter.check_rate_limit(_client_key(request, "verify"), settings.rate_limit_auth_per_minute)
    return AuthService(db).verify_firebase_login(req)


@router.post("/refresh", response_model=TokenPairResponse)
def refresh(req: RefreshTokenRequest, request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    rate_limiter.check_rate_limit(_client_key(request, "refresh"), settings.rate_limit_auth_per_minute)
    return AuthService(db).refresh_session(req.refresh_token)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    req: LogoutRequest = LogoutRequest(),
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    AuthService(db).logout(
        user_id=auth.user.id,
        session_id=auth.session_id,
        revoke_all=req.revoke_all_sessions,
    )


@router.post("/recovery", response_model=TokenPairResponse)
def recover_account(req: AccountRecoveryRequest, request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    rate_limiter.check_rate_limit(_client_key(request, "recovery"), settings.rate_limit_recovery_per_minute)
    return AuthService(db).recover_account(req)


@router.post("/recovery-codes", response_model=RecoveryCodesIssuedResponse)
def issue_recovery_codes(
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    codes = AuthService(db).generate_user_recovery_codes(auth.user.id)
    return RecoveryCodesIssuedResponse(codes=codes)


@router.get("/recovery-codes/status")
def recovery_codes_status(
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    unused = AuthService(db).users.list_unused_recovery_codes(auth.user.id)
    return {"unused_count": len(unused)}


class DevOtpRequestPayload(BaseModel):
    phone_e164: str = Field(..., pattern=r"^\+[1-9]\d{6,14}$")
    accepted_terms: bool = True


class DevOtpVerifyPayload(BaseModel):
    phone_e164: str = Field(..., pattern=r"^\+[1-9]\d{6,14}$")
    otp: str = Field(..., min_length=6, max_length=6)
    challenge_id: str = Field(..., min_length=8)
    accepted_terms: bool = True


@router.post("/whatsapp-otp/request")
def request_whatsapp_otp(req: DevOtpRequestPayload, request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    rate_limiter.check_rate_limit(_client_key(request, "wa_otp_req"), settings.rate_limit_auth_per_minute)
    return AuthService(db).request_whatsapp_otp(phone_e164=req.phone_e164)


@router.post("/whatsapp-otp/verify", response_model=TokenPairResponse)
def verify_whatsapp_otp(req: DevOtpVerifyPayload, request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    rate_limiter.check_rate_limit(_client_key(request, "wa_otp_ver"), settings.rate_limit_auth_per_minute)
    return AuthService(db).verify_whatsapp_otp(
        phone_e164=req.phone_e164,
        otp=req.otp,
        challenge_id=req.challenge_id,
        accepted_terms=req.accepted_terms,
    )


@router.post("/dev-otp/request")
def request_dev_otp(req: DevOtpRequestPayload, request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    rate_limiter.check_rate_limit(_client_key(request, "dev_otp_req"), settings.rate_limit_auth_per_minute)
    return AuthService(db).request_dev_otp(phone_e164=req.phone_e164)


@router.post("/dev-otp/verify", response_model=TokenPairResponse)
def verify_dev_otp(req: DevOtpVerifyPayload, request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    rate_limiter.check_rate_limit(_client_key(request, "dev_otp_ver"), settings.rate_limit_auth_per_minute)
    return AuthService(db).verify_dev_otp(
        phone_e164=req.phone_e164,
        otp=req.otp,
        challenge_id=req.challenge_id,
        accepted_terms=req.accepted_terms,
    )
