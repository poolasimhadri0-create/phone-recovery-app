from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.dependencies.auth import AuthContext, get_current_auth
from app.schemas.assistant_security import NotificationItem, RegisterPushTokenRequest
from app.services.notification_service import NotificationService

router = APIRouter(prefix="/notifications", tags=["Notifications"])


@router.post("/register-token", status_code=status.HTTP_201_CREATED)
def register_push_token(
    req: RegisterPushTokenRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    token_row = NotificationService(db).register_token(
        user_id=auth.user.id,
        fcm_token=req.fcm_token,
        device_id=req.device_id,
        platform=req.platform,
    )
    db.commit()
    return {"id": token_row.id, "platform": token_row.platform, "is_active": token_row.is_active}


@router.get("", response_model=list[NotificationItem])
def list_notifications(
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return NotificationService(db).list_notifications(auth.user.id)
