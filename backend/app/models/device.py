from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.core.security import generate_device_public_id, generate_uuid, utc_now


class Device(Base):
    __tablename__ = "devices"
    __table_args__ = (
        Index("ix_devices_owner_status", "owner_id", "status"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    owner_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    device_id: Mapped[str] = mapped_column(
        String(40), unique=True, nullable=False, default=generate_device_public_id, index=True
    )
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    platform: Mapped[str] = mapped_column(String(32), default="Android", nullable=False)
    model: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    os_version: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    public_key: Mapped[str] = mapped_column(Text, nullable=False)
    enrolled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    last_seen_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_location_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="active", nullable=False)
    lost_mode_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    lost_mode_message: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    lost_mode_contact_phone: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    offline_sms_contact_phone: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    offline_sms_keyword: Mapped[str] = mapped_column(String(40), default="UMRN LOCATE", nullable=False)
    location_permitted: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    battery_permitted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    last_battery_level: Mapped[Optional[int]] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now, nullable=False
    )

    owner: Mapped["User"] = relationship(back_populates="devices")
    credentials: Mapped[list["DeviceCredential"]] = relationship(
        back_populates="device", cascade="all, delete-orphan"
    )
    latest_location: Mapped[Optional["DeviceLocation"]] = relationship(
        back_populates="device", uselist=False, cascade="all, delete-orphan"
    )
