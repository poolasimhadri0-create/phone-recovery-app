from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import inspect, text
from sqlalchemy.orm import Session

from app.api.v1.router import api_v1_router
from app.core.config import get_settings
from app.core.database import Base, engine, get_db
from app.core.exceptions import register_exception_handlers
from app.core.logging import configure_logging
from app.integrations.aws.secrets import load_aws_secrets_into_env
from app.integrations.whatsapp.ws_gateway import whatsapp_ws_gateway
from app.middleware.correlation import CorrelationIdMiddleware
import app.models  # noqa: F401
from app.models.location import SavedPlace


def ensure_runtime_columns() -> None:
    """Safely add additive columns and tables on existing MySQL/SQLite databases without breaking startup."""
    try:
        inspector = inspect(engine)
        if not inspector.has_table("saved_places"):
            Base.metadata.create_all(bind=engine, tables=[SavedPlace.__table__], checkfirst=True)
        with engine.begin() as conn:
            if inspector.has_table("devices"):
                cols = {c["name"] for c in inspector.get_columns("devices")}
                if "offline_sms_contact_phone" not in cols:
                    conn.execute(text("ALTER TABLE devices ADD COLUMN offline_sms_contact_phone VARCHAR(32) NULL"))
                if "offline_sms_keyword" not in cols:
                    conn.execute(
                        text("ALTER TABLE devices ADD COLUMN offline_sms_keyword VARCHAR(40) NOT NULL DEFAULT 'UMRN LOCATE'")
                    )
            if inspector.has_table("user_profiles"):
                pcols = {c["name"] for c in inspector.get_columns("user_profiles")}
                if "notifications_enabled" not in pcols:
                    conn.execute(
                        text("ALTER TABLE user_profiles ADD COLUMN notifications_enabled TINYINT(1) NOT NULL DEFAULT 1")
                    )
    except Exception:
        # Tests using clean create_all or non-ALTER contexts remain unaffected
        pass


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    if settings.aws_secrets_manager_secret_id:
        load_aws_secrets_into_env(settings.aws_secrets_manager_secret_id, settings.aws_region)
    configure_logging("DEBUG" if settings.debug else "INFO")
    ensure_runtime_columns()
    ws_started = False
    if (settings.whatsapp_provider or "").strip().lower() in ("websocket", "whatsapp_ws") and settings.whatsapp_ws_autoconnect:
        await whatsapp_ws_gateway.start()
        ws_started = True
    try:
        yield
    finally:
        if ws_started:
            await whatsapp_ws_gateway.stop()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=settings.app_name,
        version="1.0.0",
        description="Production-oriented backend for PHONE RECOVERY UMRN (MySQL + FastAPI).",
        lifespan=lifespan,
    )

    app.add_middleware(CorrelationIdMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_exception_handlers(app)

    app.include_router(api_v1_router, prefix=settings.api_v1_prefix)

    @app.get("/", tags=["Health"])
    def root():
        return {
            "service": settings.app_name,
            "status": "running",
            "docs": "/docs",
            "health": "/health",
            "ready": "/ready",
        }

    @app.get("/health", tags=["Health"])
    def health():
        return {"status": "ok", "service": "umrn-backend"}

    @app.get("/ready", tags=["Health"])
    def ready(db: Session = Depends(get_db)):
        db.execute(text("SELECT 1"))
        return {"status": "ready", "database": "connected"}

    return app


app = create_app()
