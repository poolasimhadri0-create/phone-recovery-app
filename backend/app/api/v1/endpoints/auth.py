import asyncio
import hmac
import re

from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect, status
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import UMRNException
from app.core.rate_limit import rate_limiter
from app.dependencies.auth import AuthContext, get_current_auth
from app.integrations.whatsapp.ws_gateway import whatsapp_ws_gateway
from app.schemas.auth import (
    AccountRecoveryRequest,
    FirebaseRegisterRequest,
    FirebaseVerifyRequest,
    LogoutRequest,
    RecoveryCodesIssuedResponse,
    RefreshTokenRequest,
    SetCustomRecoveryCodeRequest,
    TokenPairResponse,
)
from app.services.auth_service import AuthService

router = APIRouter(prefix="/auth", tags=["Authentication & Recovery"])


def _client_ip(request: Request) -> str:
    real_ip = (request.headers.get("x-real-ip") or "").strip()
    if real_ip:
        return real_ip
    forwarded = (request.headers.get("x-forwarded-for") or "").strip()
    if forwarded:
        first = forwarded.split(",", 1)[0].strip()
        if first:
            return first
    return request.client.host if request.client else "unknown"


def _client_key(request: Request, suffix: str, subject: str = "") -> str:
    ip = _client_ip(request)
    if subject:
        return f"auth:{suffix}:{ip}:{subject.strip().lower()}"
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
    rate_limiter.check_rate_limit(
        _client_key(request, "refresh", req.refresh_token[-12:]),
        max(settings.rate_limit_auth_per_minute * 4, 60),
    )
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
    rate_limiter.check_rate_limit(
        _client_key(request, "recovery", req.phone_e164 or ""),
        settings.rate_limit_recovery_per_minute,
    )
    rate_limiter.check_rate_limit(
        _client_key(request, "recovery_ip"),
        max(settings.rate_limit_recovery_per_minute * 12, 60),
    )
    return AuthService(db).recover_account(req)


@router.post("/recovery-codes", response_model=RecoveryCodesIssuedResponse)
def issue_recovery_codes(
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    codes = AuthService(db).generate_user_recovery_codes(auth.user.id)
    return RecoveryCodesIssuedResponse(codes=codes)


@router.post("/recovery-codes/custom", response_model=RecoveryCodesIssuedResponse)
def set_custom_recovery_code(
    req: SetCustomRecoveryCodeRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    codes = AuthService(db).set_custom_recovery_code(auth.user.id, req.code)
    return RecoveryCodesIssuedResponse(
        codes=codes,
        warning="Remember this custom recovery code or PIN to log in from any other mobile anytime.",
    )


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


class EmailOtpRequestPayload(BaseModel):
    phone_e164: str = Field(..., pattern=r"^\+[1-9]\d{6,14}$")
    email: str = Field(..., min_length=5, max_length=254)
    accepted_terms: bool = True


class EmailOtpVerifyPayload(BaseModel):
    phone_e164: str = Field(..., pattern=r"^\+[1-9]\d{6,14}$")
    email: str = Field(..., min_length=5, max_length=254)
    otp: str = Field(..., min_length=6, max_length=6)
    challenge_id: str = Field(..., min_length=8)
    accepted_terms: bool = True


@router.post("/email-otp/request")
async def request_email_otp(req: EmailOtpRequestPayload, request: Request):
    settings = get_settings()
    rate_limiter.check_rate_limit(
        _client_key(request, "email_otp_req", req.phone_e164),
        settings.rate_limit_auth_per_minute,
    )
    rate_limiter.check_rate_limit(
        _client_key(request, "email_otp_req_ip"),
        max(settings.rate_limit_auth_per_minute * 10, 120),
    )
    if not _EMAIL_RE.match(req.email.strip()):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Enter a valid email address.")
    return await AuthService(None).request_email_otp_async(phone_e164=req.phone_e164, email=req.email)


@router.post("/email-otp/verify", response_model=TokenPairResponse)
def verify_email_otp(req: EmailOtpVerifyPayload, request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    rate_limiter.check_rate_limit(
        _client_key(request, "email_otp_ver", req.phone_e164),
        settings.rate_limit_auth_per_minute,
    )
    rate_limiter.check_rate_limit(
        _client_key(request, "email_otp_ver_ip"),
        max(settings.rate_limit_auth_per_minute * 10, 120),
    )
    return AuthService(db).verify_email_otp(
        phone_e164=req.phone_e164,
        email=req.email,
        otp=req.otp,
        challenge_id=req.challenge_id,
        accepted_terms=req.accepted_terms,
    )


@router.post("/whatsapp-otp/request")
async def request_whatsapp_otp(req: DevOtpRequestPayload, request: Request):
    settings = get_settings()
    rate_limiter.check_rate_limit(
        _client_key(request, "wa_otp_req", req.phone_e164),
        settings.rate_limit_auth_per_minute,
    )
    rate_limiter.check_rate_limit(
        _client_key(request, "wa_otp_req_ip"),
        max(settings.rate_limit_auth_per_minute * 10, 120),
    )
    return await asyncio.to_thread(AuthService(None).request_whatsapp_otp, phone_e164=req.phone_e164)


@router.post("/whatsapp-otp/verify", response_model=TokenPairResponse)
def verify_whatsapp_otp(req: DevOtpVerifyPayload, request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    rate_limiter.check_rate_limit(
        _client_key(request, "wa_otp_ver", req.phone_e164),
        settings.rate_limit_auth_per_minute,
    )
    rate_limiter.check_rate_limit(
        _client_key(request, "wa_otp_ver_ip"),
        max(settings.rate_limit_auth_per_minute * 10, 120),
    )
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


_E164_RE = re.compile(r"^\+[1-9]\d{6,14}$")
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _is_qr_authorized(client_host: str | None, token: str | None) -> bool:
    settings = get_settings()
    admin_token = (settings.whatsapp_qr_admin_token or "").strip()
    if admin_token:
        return bool(token) and hmac.compare_digest(token.strip(), admin_token)
    if settings.app_env != "production":
        return True
    return (client_host or "") in ("127.0.0.1", "::1", "localhost")


def _ws_client_ip(websocket: WebSocket) -> str:
    real_ip = (websocket.headers.get("x-real-ip") or "").strip()
    if real_ip:
        return real_ip
    forwarded = (websocket.headers.get("x-forwarded-for") or "").strip()
    if forwarded:
        first = forwarded.split(",", 1)[0].strip()
        if first:
            return first
    return websocket.client.host if websocket.client else "unknown"


@router.websocket("/whatsapp-otp/ws")
async def whatsapp_otp_websocket(websocket: WebSocket):
    await websocket.accept()
    settings = get_settings()
    client_ip = _ws_client_ip(websocket)
    try:
        while True:
            payload = await websocket.receive_json()
            phone_e164 = str(payload.get("phone_e164") or "").strip()
            if not _E164_RE.match(phone_e164):
                await websocket.send_json(
                    {
                        "status": "error",
                        "code": "VALIDATION_ERROR",
                        "message": "Invalid phone number format. Use E.164 format (e.g. +919876543210).",
                    }
                )
                continue

            try:
                rate_limiter.check_rate_limit(
                    f"auth:wa_otp_ws:{client_ip}:{phone_e164}",
                    settings.rate_limit_auth_per_minute,
                )
                rate_limiter.check_rate_limit(
                    f"auth:wa_otp_ws_ip:{client_ip}",
                    max(settings.rate_limit_auth_per_minute * 10, 120),
                )
                await websocket.send_json(
                    {"status": "sending", "message": f"Sending OTP to {phone_e164} via WhatsApp..."}
                )
                result = await AuthService(None).request_whatsapp_otp_async(phone_e164=phone_e164)
                await websocket.send_json({"status": "sent", **result})
            except UMRNException as exc:
                await websocket.send_json(
                    {"status": "error", "code": exc.code, "message": exc.message}
                )
            except Exception as exc:
                await websocket.send_json(
                    {
                        "status": "error",
                        "code": "WHATSAPP_DELIVERY_FAILED",
                        "message": f"Unable to send WhatsApp OTP: {type(exc).__name__}",
                    }
                )
    except WebSocketDisconnect:
        return


@router.websocket("/email-otp/ws")
async def email_otp_websocket(websocket: WebSocket):
    await websocket.accept()
    settings = get_settings()
    client_ip = _ws_client_ip(websocket)
    try:
        while True:
            payload = await websocket.receive_json()
            phone_e164 = str(payload.get("phone_e164") or "").strip()
            email = str(payload.get("email") or "").strip()
            if not _E164_RE.match(phone_e164):
                await websocket.send_json(
                    {
                        "status": "error",
                        "code": "VALIDATION_ERROR",
                        "message": "Invalid phone number format. Use E.164 format (e.g. +919876543210).",
                    }
                )
                continue
            if not _EMAIL_RE.match(email):
                await websocket.send_json(
                    {
                        "status": "error",
                        "code": "VALIDATION_ERROR",
                        "message": "Please enter a valid email address.",
                    }
                )
                continue

            try:
                rate_limiter.check_rate_limit(
                    f"auth:email_otp_ws:{client_ip}:{phone_e164}",
                    settings.rate_limit_auth_per_minute,
                )
                rate_limiter.check_rate_limit(
                    f"auth:email_otp_ws_ip:{client_ip}",
                    max(settings.rate_limit_auth_per_minute * 10, 120),
                )
                await websocket.send_json(
                    {"status": "sending", "message": f"Sending OTP to {email}..."}
                )
                result = await AuthService(None).request_email_otp_async(phone_e164=phone_e164, email=email)
                await websocket.send_json({"status": "sent", **result})
            except UMRNException as exc:
                await websocket.send_json(
                    {"status": "error", "code": exc.code, "message": exc.message}
                )
            except Exception as exc:
                await websocket.send_json(
                    {
                        "status": "error",
                        "code": "EMAIL_DELIVERY_FAILED",
                        "message": f"Unable to send Email OTP: {type(exc).__name__}",
                    }
                )
    except WebSocketDisconnect:
        return


@router.get("/whatsapp-qr", response_class=HTMLResponse)
def whatsapp_qr_page(request: Request, token: str = ""):
    client_host = request.client.host if request.client else None
    if not _is_qr_authorized(client_host, token):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="QR setup is restricted to localhost/SSH tunnel or valid ?token= in production.",
        )
    token_param = f"?token={token}" if token else ""
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>UMRN WhatsApp WebSocket Link</title>
  <style>
    body {{ font-family: system-ui, -apple-system, sans-serif; background: #0b1220; color: #f1f5f9; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 16px; }}
    .card {{ background: #111827; border: 1px solid #1f2937; border-radius: 16px; padding: 28px; max-width: 420px; width: 100%; text-align: center; box-shadow: 0 20px 50px rgba(0,0,0,0.45); }}
    .badge {{ display: inline-block; padding: 6px 12px; border-radius: 999px; font-size: 13px; font-weight: 600; margin-bottom: 14px; background: rgba(59,130,246,0.18); color: #60a5fa; }}
    .ok {{ background: rgba(16,185,129,0.18); color: #34d399; }}
    .err {{ background: rgba(239,68,68,0.18); color: #f87171; }}
    img {{ background: #fff; padding: 12px; border-radius: 12px; margin: 12px auto; max-width: 280px; width: 100%; display: none; }}
    p {{ color: #94a3b8; font-size: 14px; line-height: 1.5; }}
    button {{ background: #2563eb; color: #fff; border: none; padding: 10px 16px; border-radius: 8px; cursor: pointer; font-weight: 600; margin-top: 10px; }}
  </style>
</head>
<body>
  <div class="card">
    <h2 style="margin-top:0;">UMRN WhatsApp WebSocket</h2>
    <div id="badge" class="badge">Connecting...</div>
    <p id="desc">Connecting to live WebSocket...</p>
    <img id="qr" alt="WhatsApp QR Code" />
    <p id="err" style="color:#f87171;font-size:12px;"></p>
    <button id="resetBtn" onclick="resetSession()">Reset / New QR</button>
  </div>
  <script>
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(proto + '//' + location.host + '/api/v1/auth/whatsapp-qr/ws{token_param}');
    const badge = document.getElementById('badge');
    const desc = document.getElementById('desc');
    const qr = document.getElementById('qr');
    const err = document.getElementById('err');
    ws.onmessage = (e) => {{
      const s = JSON.parse(e.data);
      err.textContent = s.last_error || '';
      if (s.status === 'open') {{
        badge.className = 'badge ok';
        badge.textContent = 'Connected & Ready';
        desc.textContent = 'Linked account: ' + (s.connected_jid || 'Authorized') + '. Users can now receive WhatsApp OTPs!';
        qr.style.display = 'none';
      }} else if (s.status === 'qr' && s.qr_data_url) {{
        badge.className = 'badge';
        badge.textContent = 'Scan QR Code';
        desc.textContent = 'Open WhatsApp -> Linked Devices -> Link a Device and scan:';
        qr.src = s.qr_data_url;
        qr.style.display = 'block';
      }} else {{
        badge.className = 'badge';
        badge.textContent = 'Status: ' + s.status;
        desc.textContent = 'Connecting to WhatsApp WebSocket...';
        qr.style.display = 'none';
      }}
    }};
    async function resetSession() {{
      await fetch('/api/v1/auth/whatsapp-qr/reset{token_param}', {{ method: 'POST' }});
    }}
  </script>
</body>
</html>"""
    return HTMLResponse(content=html)


@router.websocket("/whatsapp-qr/ws")
async def whatsapp_qr_websocket(websocket: WebSocket, token: str = ""):
    client_host = websocket.client.host if websocket.client else None
    if not _is_qr_authorized(client_host, token):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    queue = whatsapp_ws_gateway.subscribe()
    try:
        while True:
            state = await queue.get()
            await websocket.send_json(state)
    except (WebSocketDisconnect, asyncio.CancelledError):
        return
    finally:
        whatsapp_ws_gateway.unsubscribe(queue)


@router.post("/whatsapp-qr/reset")
async def whatsapp_qr_reset(request: Request, token: str = ""):
    client_host = request.client.host if request.client else None
    if not _is_qr_authorized(client_host, token):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")
    await whatsapp_ws_gateway.reset_session()
    return {"status": "resetting"}
