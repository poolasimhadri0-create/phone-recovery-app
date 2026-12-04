import asyncio
from contextlib import contextmanager
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, Query, WebSocket, WebSocketDisconnect, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import SessionLocal, get_db
from app.core.security import decode_jwt_token, ensure_utc, utc_now
from app.dependencies.auth import AuthContext, get_current_auth
from app.models.location import SavedPlace
from app.repositories.user_repository import UserRepository
from app.schemas.device import (
    DeviceBindKeyRequest,
    DeviceEnrollRequest,
    DeviceListResponse,
    DevicePermissionsPayload,
    DeviceResponse,
    DeviceSmsLocateConfigRequest,
)
from app.services.device_service import DeviceService
from app.services.geocoding_service import (
    match_saved_place_name,
    resolve_address_for_user,
    resolve_address_from_places,
    reverse_geocode_address,
)
from app.services.locate_hub import locate_hub

router = APIRouter(prefix="/devices", tags=["Devices"])


@router.post("/enroll", response_model=DeviceResponse, status_code=status.HTTP_201_CREATED)
def enroll_device(
    req: DeviceEnrollRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return DeviceService(db).enroll_device(owner_id=auth.user.id, req=req)


@router.get("", response_model=DeviceListResponse)
async def list_devices(
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    devices = DeviceService(db).list_owned_devices(auth.user.id)
    places = list(
        db.execute(select(SavedPlace).where(SavedPlace.user_id == auth.user.id)).scalars().all()
    )
    to_resolve = [
        d.last_location
        for d in devices
        if d.last_location
        and (
            not d.last_location.address_label
            or match_saved_place_name(places, d.last_location.latitude, d.last_location.longitude)
        )
    ]
    if to_resolve:
        resolved = await asyncio.gather(
            *(
                resolve_address_from_places(
                    places,
                    loc.latitude,
                    loc.longitude,
                    base_resolver=reverse_geocode_address,
                )
                for loc in to_resolve
            ),
            return_exceptions=True,
        )
        for loc, label in zip(to_resolve, resolved):
            if isinstance(label, str) and label:
                loc.address_label = label
    return DeviceListResponse(devices=devices, total=len(devices))


@router.get("/{device_id}", response_model=DeviceResponse)
async def get_device(
    device_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    dev = DeviceService(db).get_owned_device(owner_id=auth.user.id, device_id=device_id)
    if dev.last_location:
        resolved = await resolve_address_for_user(
            db,
            auth.user.id,
            dev.last_location.latitude,
            dev.last_location.longitude,
            base_resolver=reverse_geocode_address,
        )
        if resolved:
            dev.last_location.address_label = resolved
    return dev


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


@router.patch("/{device_id}/sms-locate", response_model=DeviceResponse)
def update_device_sms_locate(
    device_id: str,
    req: DeviceSmsLocateConfigRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return DeviceService(db).update_sms_locate_config(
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
    response = DeviceService(db).record_heartbeat(owner_id=auth.user.id, device_id=device_id)
    pending = locate_hub.peek_pending(device_id)
    if pending:
        response.locate_pending = True
        response.pending_command = pending["action"]
    return response


@contextmanager
def _open_ws_db(websocket: WebSocket):
    override = websocket.app.dependency_overrides.get(get_db)
    if override is not None:
        gen = override()
        db = next(gen)
        try:
            yield db
        finally:
            try:
                next(gen)
            except StopIteration:
                pass
        return

    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


@router.websocket("/{device_id}/live-ws")
async def device_live_ws(
    websocket: WebSocket,
    device_id: str,
    token: str = Query(default=""),
    authorization: str = Header(default=""),
):
    raw_token = token.strip()
    if not raw_token and authorization.lower().startswith("bearer "):
        raw_token = authorization.split(" ", 1)[1].strip()

    if not raw_token:
        await websocket.close(code=4401)
        return

    try:
        payload = decode_jwt_token(raw_token, expected_type="access")
        user_id = payload["sub"]
        session_id = payload["sid"]
        with _open_ws_db(websocket) as db:
            user_repo = UserRepository(db)
            session = user_repo.get_session(session_id)
            if session is None or session.revoked_at is not None or ensure_utc(session.expires_at) <= utc_now():
                await websocket.close(code=4401)
                return
            user = user_repo.get_by_id(user_id)
            if user is None or user.status != "active":
                await websocket.close(code=4401)
                return
            DeviceService(db).record_heartbeat(owner_id=user.id, device_id=device_id)
    except Exception:
        await websocket.close(code=4401)
        return

    await websocket.accept()
    loop = asyncio.get_running_loop()
    pending_cmd = locate_hub.register_ws(device_id, websocket, loop)
    if pending_cmd:
        await websocket.send_json(pending_cmd)
    else:
        await websocket.send_json({"type": "connected", "device_id": device_id})

    last_db_touch = datetime.now(timezone.utc)
    try:
        while True:
            msg = await websocket.receive_json()
            msg_type = msg.get("type") if isinstance(msg, dict) else None
            if msg_type == "ping":
                now = datetime.now(timezone.utc)
                if (now - last_db_touch).total_seconds() >= 30:
                    last_db_touch = now
                    with _open_ws_db(websocket) as db:
                        try:
                            DeviceService(db).record_heartbeat(owner_id=user_id, device_id=device_id)
                        except Exception:
                            pass
                pending = locate_hub.peek_pending(device_id)
                if pending:
                    await websocket.send_json(
                        {
                            "action": pending["action"],
                            "device_id": device_id,
                            "requested_at": pending["requested_at"].isoformat(),
                        }
                    )
                else:
                    await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        locate_hub.unregister_ws(device_id, websocket)


@router.post("/{device_id}/bind-key", response_model=DeviceResponse)
def bind_device_key(
    device_id: str,
    req: DeviceBindKeyRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return DeviceService(db).bind_device_key(owner_id=auth.user.id, device_id=device_id, req=req)
