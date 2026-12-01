from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.dependencies.auth import AuthContext, get_current_auth
from app.schemas.device import DeviceResponse
from app.schemas.location import LostModeRequest, LostModeResponse
from app.services.recovery_service import RecoveryService

router = APIRouter(prefix="/devices", tags=["Recovery & Lost Mode"])


@router.post("/{device_id}/lost-mode", response_model=LostModeResponse)
def enable_lost_mode(
    device_id: str,
    req: LostModeRequest = LostModeRequest(),
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return RecoveryService(db).enable_lost_mode(
        owner_id=auth.user.id,
        device_id=device_id,
        req=req,
    )


@router.post("/{device_id}/cancel-lost-mode", response_model=DeviceResponse)
def cancel_lost_mode(
    device_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return RecoveryService(db).cancel_lost_mode(owner_id=auth.user.id, device_id=device_id)


@router.post("/{device_id}/locate-request")
def locate_request(
    device_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return RecoveryService(db).request_remote_locate(owner_id=auth.user.id, device_id=device_id)
