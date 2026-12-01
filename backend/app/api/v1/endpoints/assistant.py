from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import rate_limiter
from app.dependencies.auth import AuthContext, get_current_auth
from app.schemas.assistant_security import AssistantChatRequest, AssistantChatResponse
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
