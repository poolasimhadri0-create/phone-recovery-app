from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.dependencies.auth import AuthContext, get_current_auth
from app.schemas.device import (
    DeviceBindKeyRequest,
    DeviceEnrollRequest,
    DeviceListResponse,
    DevicePermissionsPayload,
    DeviceResponse,
)
from app.services.device_service import DeviceService

router = APIRouter(prefix="/devices", tags=["Devices"])


@router.post("/enroll", response_model=DeviceResponse, status_code=status.HTTP_201_CREATED)
def enroll_device(
    req: DeviceEnrollRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return DeviceService(db).enroll_device(owner_id=auth.user.id, req=req)


@router.get("", response_model=DeviceListResponse)
def list_devices(
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    devices = DeviceService(db).list_owned_devices(auth.user.id)
    return DeviceListResponse(devices=devices, total=len(devices))


@router.get("/{device_id}", response_model=DeviceResponse)
def get_device(
    device_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return DeviceService(db).get_owned_device(owner_id=auth.user.id, device_id=device_id)


@router.delete("/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_device(
    device_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    DeviceService(db).remove_owned_device(owner_id=auth.user.id, device_id=device_id)


@router.patch("/{device_id}/permissions", response_model=DeviceResponse)
def update_device_permissions(
    device_id: str,
    req: DevicePermissionsPayload,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return DeviceService(db).update_permissions(
        owner_id=auth.user.id,
        device_id=device_id,
        req=req,
    )


@router.post("/{device_id}/heartbeat", response_model=DeviceResponse)
def device_heartbeat(
    device_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return DeviceService(db).record_heartbeat(owner_id=auth.user.id, device_id=device_id)


@router.post("/{device_id}/bind-key", response_model=DeviceResponse)
def bind_device_key(
    device_id: str,
    req: DeviceBindKeyRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return DeviceService(db).bind_device_key(owner_id=auth.user.id, device_id=device_id, req=req)
