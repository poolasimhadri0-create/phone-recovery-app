from datetime import datetime
from typing import Optional

from sqlalchemy import select, update
from sqlalchemy.orm import Session, joinedload

from app.core.security import hash_token_sha256, utc_now
from app.models.device import Device
from app.models.device_credential import DeviceCredential
from app.models.recovery_session import RecoverySession


class DeviceRepository:
    def __init__(self, db: Session):
        self.db = db

    def list_by_owner(self, owner_id: str) -> list[Device]:
        return list(
            self.db.execute(
                select(Device)
                .options(joinedload(Device.latest_location))
                .where(Device.owner_id == owner_id, Device.status != "removed")
                .order_by(Device.created_at.desc())
            )
            .scalars()
            .unique()
            .all()
        )

    def get_by_device_id(self, device_id: str) -> Optional[Device]:
        return self.db.execute(
            select(Device)
            .options(joinedload(Device.latest_location), joinedload(Device.credentials))
            .where(Device.device_id == device_id, Device.status != "removed")
        ).unique().scalar_one_or_none()

    def get_by_public_key_and_owner(self, owner_id: str, public_key: str) -> Optional[Device]:
        return self.db.execute(
            select(Device).where(
                Device.owner_id == owner_id,
                Device.public_key == public_key,
                Device.status != "removed",
            )
        ).scalar_one_or_none()

    def create_device(
        self,
        *,
        owner_id: str,
        device_id: str,
        display_name: str,
        platform: str,
        model: Optional[str],
        os_version: Optional[str],
        public_key: str,
        key_algorithm: str,
        location_permitted: bool,
        battery_permitted: bool,
    ) -> Device:
        now = utc_now()
        device = Device(
            owner_id=owner_id,
            device_id=device_id,
            display_name=display_name,
            platform=platform,
            model=model,
            os_version=os_version,
            public_key=public_key,
            enrolled_at=now,
            last_seen_at=now,
            status="active",
            location_permitted=location_permitted,
            battery_permitted=battery_permitted,
        )
        self.db.add(device)
        self.db.flush()

        cred = DeviceCredential(
            device_id_fk=device.id,
            key_algorithm=key_algorithm,
            public_key_pem=public_key,
            fingerprint_sha256=hash_token_sha256(public_key),
            is_active=True,
        )
        self.db.add(cred)
        self.db.flush()
        return device

    def get_active_credentials(self, device_id_fk: str) -> list[DeviceCredential]:
        return list(
            self.db.execute(
                select(DeviceCredential).where(
                    DeviceCredential.device_id_fk == device_id_fk,
                    DeviceCredential.is_active.is_(True),
                    DeviceCredential.revoked_at.is_(None),
                )
            )
            .scalars()
            .all()
        )

    def revoke_all_credentials(self, device_id_fk: str) -> None:
        self.db.execute(
            update(DeviceCredential)
            .where(DeviceCredential.device_id_fk == device_id_fk, DeviceCredential.is_active.is_(True))
            .values(is_active=False, revoked_at=utc_now())
        )

    def bind_new_credential(
        self,
        device: Device,
        *,
        public_key: str,
        key_algorithm: str,
        location_granted: Optional[bool] = None,
    ) -> None:
        now = utc_now()
        self.revoke_all_credentials(device.id)
        device.public_key = public_key
        device.last_seen_at = now
        device.updated_at = now
        if location_granted is not None:
            device.location_permitted = location_granted
        cred = DeviceCredential(
            device_id_fk=device.id,
            key_algorithm=key_algorithm,
            public_key_pem=public_key,
            fingerprint_sha256=hash_token_sha256(public_key),
            is_active=True,
        )
        self.db.add(cred)
        self.db.flush()

    def remove_device(self, device: Device) -> None:
        now = utc_now()
        self.revoke_all_credentials(device.id)
        device.status = "removed"
        device.lost_mode_enabled = False
        device.updated_at = now
        self.db.flush()

    def create_recovery_session(
        self,
        *,
        user_id: str,
        device_id_fk: str,
        lock_message: Optional[str],
        contact_phone: Optional[str],
        expires_at: datetime,
    ) -> RecoverySession:
        # Close any existing active sessions for the same device
        self.db.execute(
            update(RecoverySession)
            .where(RecoverySession.device_id_fk == device_id_fk, RecoverySession.status == "active")
            .values(status="superseded", ended_at=utc_now())
        )
        session = RecoverySession(
            user_id=user_id,
            device_id_fk=device_id_fk,
            status="active",
            lock_message=lock_message,
            contact_phone=contact_phone,
            expires_at=expires_at,
        )
        self.db.add(session)
        self.db.flush()
        return session

    def cancel_active_recovery_sessions(self, device_id_fk: str) -> None:
        self.db.execute(
            update(RecoverySession)
            .where(RecoverySession.device_id_fk == device_id_fk, RecoverySession.status == "active")
            .values(status="cancelled", ended_at=utc_now())
        )
