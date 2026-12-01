from dataclasses import dataclass

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.exceptions import AuthenticationError
from app.core.security import decode_jwt_token, ensure_utc, utc_now
from app.models.user import User
from app.repositories.user_repository import UserRepository

bearer_scheme = HTTPBearer(auto_error=False)


@dataclass
class AuthContext:
    user: User
    session_id: str


def get_current_auth(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> AuthContext:
    if credentials is None or not credentials.credentials:
        raise AuthenticationError("Authentication credentials were not provided.", code="MISSING_TOKEN")

    payload = decode_jwt_token(credentials.credentials, expected_type="access")
    user_id = payload["sub"]
    session_id = payload["sid"]

    repo = UserRepository(db)
    session = repo.get_session(session_id)
    if session is None or session.revoked_at is not None:
        raise AuthenticationError("Session has been revoked.", code="SESSION_REVOKED")
    if ensure_utc(session.expires_at) <= utc_now():
        raise AuthenticationError("Session has expired.", code="SESSION_EXPIRED")

    user = repo.get_by_id(user_id)
    if user is None or user.status != "active":
        raise AuthenticationError("Account is inactive or deleted.", code="ACCOUNT_INACTIVE")

    return AuthContext(user=user, session_id=session_id)
