from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import ValidationError
from app.core.rate_limit import rate_limiter
from app.dependencies.auth import AuthContext, get_current_auth
from app.schemas.device import LocationSnapshotResponse, NoLocationResponse
from app.schemas.location import LocationHistoryResponse, LocationIngestRequest
from app.services.geocoding_service import reverse_geocode_address
from app.services.locate_hub import locate_hub
from app.services.location_service import LocationService

router = APIRouter(prefix="/devices", tags=["Locations"])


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
    if not snapshot.address_label:
        snapshot.address_label = await reverse_geocode_address(snapshot.latitude, snapshot.longitude)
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
    if getattr(res, "latitude", None) is not None and not getattr(res, "address_label", None):
        res.address_label = await reverse_geocode_address(res.latitude, res.longitude)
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
