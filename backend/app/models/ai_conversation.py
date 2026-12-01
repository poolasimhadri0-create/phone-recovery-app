from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.core.security import generate_uuid, utc_now


class AIConversation(Base):
    __tablename__ = "ai_conversations"
    __table_args__ = (
        Index("ix_ai_conversations_user_ts", "user_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    device_id: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    conversation_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    provider: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    token_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class OfflineDiscoveryReport(Base):
    """
    Extensible Bluetooth offline discovery report storage.
    Nearby-device reports are stored strictly as unverified until cryptographic
    owner verification and participating-device support are active.
    """

    __tablename__ = "offline_discovery_reports"
    __table_args__ = (
        Index("ix_discovery_ephemeral_exp", "ephemeral_identifier", "expires_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    target_device_id: Mapped[Optional[str]] = mapped_column(String(40), nullable=True, index=True)
    ephemeral_identifier: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    reporter_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    report_nonce: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    encrypted_payload: Mapped[str] = mapped_column(Text, nullable=False)
    integrity_mac: Mapped[str] = mapped_column(String(128), nullable=False)
    approx_latitude: Mapped[Optional[float]] = mapped_column(Float(precision=53), nullable=True)
    approx_longitude: Mapped[Optional[float]] = mapped_column(Float(precision=53), nullable=True)
    is_verified_report: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
