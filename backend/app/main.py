from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.api.v1.router import api_v1_router
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import register_exception_handlers
from app.core.logging import configure_logging
from app.integrations.aws.secrets import load_aws_secrets_into_env
from app.integrations.whatsapp.ws_gateway import whatsapp_ws_gateway
from app.middleware.correlation import CorrelationIdMiddleware


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    if settings.aws_secrets_manager_secret_id:
        load_aws_secrets_into_env(settings.aws_secrets_manager_secret_id, settings.aws_region)
    configure_logging("DEBUG" if settings.debug else "INFO")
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
