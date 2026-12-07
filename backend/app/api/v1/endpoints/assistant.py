from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import rate_limiter
from app.dependencies.auth import AuthContext, get_current_auth
from app.integrations.ai.ai_client import _prefers_tenglish
from app.schemas.assistant_security import (
    AssistantChatRequest,
    AssistantChatResponse,
    VoiceSessionRequest,
    VoiceSessionResponse,
    VoiceToolRequest,
    VoiceToolResponse,
    VoiceTurnRequest,
    VoiceTurnResponse,
)
from app.services.assistant_service import AssistantService

router = APIRouter(prefix="/assistant", tags=["AI Recovery Assistant"])


@router.post("/chat", response_model=AssistantChatResponse)
async def assistant_chat(
    req: AssistantChatRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    rate_limiter.check_rate_limit(f"ai:{auth.user.id}", settings.rate_limit_ai_per_minute)
    return await AssistantService(db).handle_chat(owner_id=auth.user.id, req=req)


@router.post("/voice/session", response_model=VoiceSessionResponse)
async def create_voice_call_session(
    req: VoiceSessionRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    rate_limiter.check_rate_limit(f"ai:{auth.user.id}", settings.rate_limit_ai_per_minute)
    return await AssistantService(db).create_voice_session(owner_id=auth.user.id, req=req)


@router.post("/voice/turn", response_model=VoiceTurnResponse)
async def handle_voice_call_turn(
    req: VoiceTurnRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    rate_limiter.check_rate_limit(f"ai:{auth.user.id}", settings.rate_limit_ai_per_minute)
    return await AssistantService(db).handle_voice_turn(owner_id=auth.user.id, req=req)


@router.post("/voice/tool", response_model=VoiceToolResponse)
async def execute_voice_call_tool(
    req: VoiceToolRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    rate_limiter.check_rate_limit(f"ai:{auth.user.id}", settings.rate_limit_ai_per_minute)
    return await AssistantService(db).execute_tool_action(
        owner_id=auth.user.id,
        tool_name=req.tool_name,
        device_id=req.device_id,
        lock_message=req.lock_message,
        contact_phone=req.contact_phone,
        tenglish=_prefers_tenglish(req.lock_message or ""),
    )
