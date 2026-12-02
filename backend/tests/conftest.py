import os
from typing import Generator

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ed25519
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

os.environ["DATABASE_URL"] = "sqlite:///:memory:"
os.environ["JWT_SECRET_KEY"] = "test-jwt-secret-key-minimum-32-characters-long"
os.environ["AI_API_KEY"] = ""
os.environ["ALLOW_UNVERIFIED_DEV_AUTH"] = "false"
os.environ["WHATSAPP_WS_AUTOCONNECT"] = "false"

from app.core.database import Base, get_db  # noqa: E402
from app.core.rate_limit import rate_limiter  # noqa: E402
from app.integrations.firebase.firebase_client import firebase_client  # noqa: E402
from app.main import create_app  # noqa: E402


@pytest.fixture()
def db_session() -> Generator[Session, None, None]:
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()
        Base.metadata.drop_all(bind=engine)


@pytest.fixture()
def client(db_session: Session, monkeypatch) -> Generator[TestClient, None, None]:
    rate_limiter.reset_for_tests()

    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    def fake_verify_id_token(token: str):
        if token == "firebase-token-user-a":
            return {"uid": "fb-uid-a", "phone_number": "+919876543210"}
        if token == "firebase-token-user-b":
            return {"uid": "fb-uid-b", "phone_number": "+919111222333"}
        raise AssertionError(f"Unexpected firebase token in test: {token}")

    monkeypatch.setattr(firebase_client, "verify_id_token", fake_verify_id_token)

    app = create_app()
    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client


def generate_ed25519_pem_pair() -> tuple[ed25519.Ed25519PrivateKey, str]:
    private_key = ed25519.Ed25519PrivateKey.generate()
    public_pem = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")
    return private_key, public_pem
