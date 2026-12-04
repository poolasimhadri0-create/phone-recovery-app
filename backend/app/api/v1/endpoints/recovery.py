from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.dependencies.auth import AuthContext, get_current_auth
from app.schemas.device import DeviceResponse
from app.schemas.location import LostModeRequest, LostModeResponse
from app.services.geocoding_service import resolve_address_for_user, reverse_geocode_address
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
async def locate_request(
    device_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    res = RecoveryService(db).request_remote_locate(owner_id=auth.user.id, device_id=device_id)
    last_loc = res.get("last_location") if isinstance(res, dict) else None
    if last_loc and last_loc.get("latitude") is not None:
        addr = await resolve_address_for_user(
            db,
            auth.user.id,
            last_loc["latitude"],
            last_loc["longitude"],
            base_resolver=reverse_geocode_address,
        )
        if addr:
            last_loc["address_label"] = addr
    return res
