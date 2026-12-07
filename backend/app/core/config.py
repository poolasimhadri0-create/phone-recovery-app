from functools import lru_cache
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "PHONE RECOVERY UMRN API"
    app_env: str = "development"
    debug: bool = False
    api_v1_prefix: str = "/api/v1"
    allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # MySQL 8.x SQLAlchemy connection string
    database_url: str = (
        "mysql+pymysql://umrn_user:umrn_dev_password@localhost:3306/umrn_db?charset=utf8mb4"
    )
    db_pool_size: int = 25
    db_max_overflow: int = 50
    db_echo: bool = False

    # Redis
    redis_url: str = "redis://localhost:6379/0"

    # JWT Session Security
    jwt_secret_key: str = "change-me-in-production-min-32-chars-secret-key"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 1440
    refresh_token_expire_days: int = 3650

    # Firebase Admin
    firebase_project_id: str = ""
    firebase_credentials_path: str = ""
    firebase_credentials_json: str = ""
    # Must remain false in production; only for isolated local dev if explicitly configured
    allow_unverified_dev_auth: bool = False

    # WhatsApp / SMS OTP Delivery (websocket | twilio_sms | twilio | meta_cloud | green_api | callmebot | none)
    whatsapp_provider: str = "websocket"
    whatsapp_ws_session_dir: str = "whatsapp_session"
    whatsapp_ws_autoconnect: bool = True
    whatsapp_qr_admin_token: str = ""
    whatsapp_cloud_access_token: str = ""
    whatsapp_cloud_phone_number_id: str = ""
    whatsapp_cloud_template_name: str = ""
    whatsapp_cloud_template_lang: str = "en_US"
    twilio_account_sid: str = ""
    twilio_auth_token: str = ""
    twilio_whatsapp_from: str = "+14155238886"
    twilio_sms_from: str = "+17372212163"
    twilio_content_sid: str = ""
    twilio_verify_service_sid: str = ""
    callmebot_api_key: str = ""
    green_api_url: str = "https://api.green-api.com"
    green_api_id_instance: str = ""
    green_api_token_instance: str = ""

    # Email OTP Delivery (SMTP — works with Gmail App Password, SendGrid, AWS SES, etc.)
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from_email: str = ""
    smtp_from_name: str = "PHONE RECOVERY UMRN"
    smtp_use_tls: bool = True

    # AI Assistant & Human Voice Call
    ai_provider: str = "openai_compatible"
    ai_api_base_url: str = "https://api.openai.com/v1"
    ai_api_key: str = ""
    ai_model: str = "gpt-4o-mini"
    backup_ai_api_base_url: str = ""
    backup_ai_api_key: str = ""
    backup_ai_model: str = ""
    ai_timeout_seconds: float = 25.0
    ai_max_output_tokens: int = 1200
    voice_realtime_model: str = "gpt-realtime-mini"
    voice_realtime_voice: str = "coral"
    voice_indian_en: str = "en-IN-NeerjaExpressiveNeural"
    voice_indian_te: str = "te-IN-ShrutiNeural"
    voice_indian_male: str = "en-IN-PrabhatNeural"

    # Location & Retention Policies
    location_live_minutes: int = 2
    location_stale_minutes: int = 15
    location_retention_days: int = 30
    max_location_payload_bytes: int = 4096
    recovery_session_ttl_minutes: int = 60

    # Rate Limiting
    rate_limit_auth_per_minute: int = 20
    rate_limit_recovery_per_minute: int = 5
    rate_limit_location_per_minute: int = 120
    rate_limit_ai_per_minute: int = 25
    rate_limit_discovery_per_minute: int = 30

    # AWS
    aws_region: str = "ap-south-1"
    aws_secrets_manager_secret_id: str = ""
    cloudwatch_log_group: str = "/umrn/backend"

    # Android App Release Metadata
    android_latest_version_code: int = 6
    android_latest_version_name: str = "1.0.6"
    android_apk_url: str = "https://mobile-recovery.13.236.98.100.sslip.io/apk"
    android_direct_release_apk_url: str = (
        "https://github.com/poolasimhadri0-create/phone-recovery-app/releases/download/latest/mobile-recovery.apk"
    )
    android_release_notes: str = (
        "Human AI Voice Call (Indian/Telugu neural voice & realtime mode), AI action tools (GPS ping & Lost Mode), and mic permissions."
    )
    android_force_update: bool = False

    @property
    def cors_origins(self) -> List[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
