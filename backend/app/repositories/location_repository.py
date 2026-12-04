from datetime import datetime
from typing import Optional

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.models.location import DeviceLocation, LocationHistory


class LocationRepository:
    def __init__(self, db: Session):
        self.db = db

    def upsert_latest_and_append_history(
        self,
        *,
        device_id_fk: str,
        latitude: float,
        longitude: float,
        accuracy_meters: Optional[float],
        source: str,
        provenance_trust: str,
        signature_verified: bool,
        device_timestamp: datetime,
        server_received_at: datetime,
        expires_at: Optional[datetime],
        metadata_json: Optional[str],
        update_latest: bool = True,
    ) -> tuple[DeviceLocation, LocationHistory]:
        existing = self.db.execute(
            select(DeviceLocation).where(DeviceLocation.device_id_fk == device_id_fk)
        ).scalar_one_or_none()

        if update_latest:
            if existing is None:
                existing = DeviceLocation(
                    device_id_fk=device_id_fk,
                    latitude=latitude,
                    longitude=longitude,
                    accuracy_meters=accuracy_meters,
                    source=source,
                    provenance_trust=provenance_trust,
                    signature_verified=signature_verified,
                    device_timestamp=device_timestamp,
                    server_received_at=server_received_at,
                    metadata_json=metadata_json,
                )
                self.db.add(existing)
            else:
                existing.latitude = latitude
                existing.longitude = longitude
                existing.accuracy_meters = accuracy_meters
                existing.source = source
                existing.provenance_trust = provenance_trust
                existing.signature_verified = signature_verified
                existing.device_timestamp = device_timestamp
                existing.server_received_at = server_received_at
                existing.metadata_json = metadata_json

        history_row = LocationHistory(
            device_id_fk=device_id_fk,
            latitude=latitude,
            longitude=longitude,
            accuracy_meters=accuracy_meters,
            source=source,
            provenance_trust=provenance_trust,
            signature_verified=signature_verified,
            device_timestamp=device_timestamp,
            server_received_at=server_received_at,
            expires_at=expires_at,
        )
        self.db.add(history_row)
        self.db.flush()
        return existing, history_row

    def get_latest(self, device_id_fk: str) -> Optional[DeviceLocation]:
        return self.db.execute(
            select(DeviceLocation).where(DeviceLocation.device_id_fk == device_id_fk)
        ).scalar_one_or_none()

    def list_history(
        self,
        *,
        device_id_fk: str,
        start_date: Optional[datetime],
        end_date: Optional[datetime],
        page: int,
        page_size: int,
    ) -> tuple[list[LocationHistory], int]:
        filters = [LocationHistory.device_id_fk == device_id_fk]
        if start_date:
            filters.append(LocationHistory.device_timestamp >= start_date)
        if end_date:
            filters.append(LocationHistory.device_timestamp <= end_date)

        total = self.db.execute(
            select(func.count()).select_from(LocationHistory).where(*filters)
        ).scalar_one()

        rows = list(
            self.db.execute(
                select(LocationHistory)
                .where(*filters)
                .order_by(LocationHistory.device_timestamp.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
            .scalars()
            .all()
        )
        return rows, int(total)

    def purge_expired_history(self, now: datetime) -> int:
        res = self.db.execute(
            delete(LocationHistory).where(
                LocationHistory.expires_at.is_not(None),
                LocationHistory.expires_at < now,
            )
        )
        return int(res.rowcount or 0)
