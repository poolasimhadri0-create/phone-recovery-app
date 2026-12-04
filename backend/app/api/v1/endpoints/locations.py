from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import NotFoundError, ValidationError
from app.core.rate_limit import rate_limiter
from app.core.security import utc_now
from app.dependencies.auth import AuthContext, get_current_auth
from app.models.location import SavedPlace
from app.schemas.device import LocationSnapshotResponse, NoLocationResponse
from app.schemas.location import LocationHistoryResponse, LocationIngestRequest
from app.services.geocoding_service import (
    _haversine_meters,
    resolve_address_for_user,
    reverse_geocode_address,
)
from app.services.locate_hub import locate_hub
from app.services.location_service import LocationService

router = APIRouter(prefix="/devices", tags=["Locations"])
saved_places_router = APIRouter(prefix="/saved-places", tags=["Saved Places"])


class SavedPlaceCreateRequest(BaseModel):
    place_name: str = Field(..., min_length=2, max_length=120)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    radius_meters: float = Field(default=90.0, ge=20.0, le=500.0)


class SavedPlaceResponse(BaseModel):
    id: str
    place_name: str
    latitude: float
    longitude: float
    radius_meters: float
    created_at: datetime
    updated_at: datetime


@saved_places_router.get("", response_model=list[SavedPlaceResponse])
def list_saved_places(
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    rows = (
        db.execute(
            select(SavedPlace)
            .where(SavedPlace.user_id == auth.user.id)
            .order_by(SavedPlace.updated_at.desc())
        )
        .scalars()
        .all()
    )
    return [
        SavedPlaceResponse(
            id=r.id,
            place_name=r.place_name,
            latitude=r.latitude,
            longitude=r.longitude,
            radius_meters=r.radius_meters,
            created_at=r.created_at,
            updated_at=r.updated_at,
        )
        for r in rows
    ]


@saved_places_router.post("", response_model=SavedPlaceResponse, status_code=status.HTTP_201_CREATED)
def upsert_saved_place(
    req: SavedPlaceCreateRequest,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    cleaned_name = " ".join(req.place_name.strip().split())
    existing_rows = (
        db.execute(select(SavedPlace).where(SavedPlace.user_id == auth.user.id))
        .scalars()
        .all()
    )
    matched = None
    for row in existing_rows:
        if _haversine_meters(req.latitude, req.longitude, row.latitude, row.longitude) <= 45.0:
            matched = row
            break

    now = utc_now()
    if matched is not None:
        matched.place_name = cleaned_name
        matched.latitude = req.latitude
        matched.longitude = req.longitude
        matched.radius_meters = req.radius_meters
        matched.updated_at = now
        target = matched
    else:
        target = SavedPlace(
            user_id=auth.user.id,
            place_name=cleaned_name,
            latitude=req.latitude,
            longitude=req.longitude,
            radius_meters=req.radius_meters,
            created_at=now,
            updated_at=now,
        )
        db.add(target)

    db.commit()
    db.refresh(target)
    return SavedPlaceResponse(
        id=target.id,
        place_name=target.place_name,
        latitude=target.latitude,
        longitude=target.longitude,
        radius_meters=target.radius_meters,
        created_at=target.created_at,
        updated_at=target.updated_at,
    )


@saved_places_router.delete("/{place_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_saved_place(
    place_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    row = db.execute(
        select(SavedPlace).where(SavedPlace.id == place_id, SavedPlace.user_id == auth.user.id)
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Saved place not found.", code="SAVED_PLACE_NOT_FOUND")
    db.delete(row)
    db.commit()


@router.post(
    "/{device_id}/location",
    response_model=LocationSnapshotResponse,
    status_code=status.HTTP_201_CREATED,
)
async def ingest_location(
    device_id: str,
    req: LocationIngestRequest,
    request: Request,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    body_bytes = await request.body()
    if len(body_bytes) > settings.max_location_payload_bytes:
        raise ValidationError("Location payload exceeds maximum permitted byte size.", code="PAYLOAD_TOO_LARGE")

    rate_limiter.check_rate_limit(
        f"loc:{auth.user.id}:{device_id}",
        settings.rate_limit_location_per_minute,
    )
    snapshot = LocationService(db).ingest_location(owner_id=auth.user.id, device_id=device_id, req=req)
    locate_hub.clear_pending(device_id)
    resolved = await resolve_address_for_user(
        db,
        auth.user.id,
        snapshot.latitude,
        snapshot.longitude,
        base_resolver=reverse_geocode_address,
    )
    if resolved:
        snapshot.address_label = resolved
    return snapshot


@router.get(
    "/{device_id}/last-location",
    response_model=LocationSnapshotResponse | NoLocationResponse,
)
async def get_last_location(
    device_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    res = LocationService(db).get_last_location(owner_id=auth.user.id, device_id=device_id)
    if getattr(res, "latitude", None) is not None:
        resolved = await resolve_address_for_user(
            db,
            auth.user.id,
            res.latitude,
            res.longitude,
            base_resolver=reverse_geocode_address,
        )
        if resolved:
            res.address_label = resolved
    return res


@router.get("/{device_id}/location-history", response_model=LocationHistoryResponse)
def get_location_history(
    device_id: str,
    start_date: Optional[datetime] = Query(default=None),
    end_date: Optional[datetime] = Query(default=None),
    page: int = Query(default=1, ge=1, le=1000),
    page_size: int = Query(default=25, ge=1, le=100),
    auth: AuthContext = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    return LocationService(db).get_location_history(
        owner_id=auth.user.id,
        device_id=device_id,
        start_date=start_date,
        end_date=end_date,
        page=page,
        page_size=page_size,
    )
