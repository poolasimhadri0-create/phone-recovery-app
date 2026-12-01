import contextvars
import json
import logging
import re
from datetime import datetime, timezone
from typing import Any

correlation_id_ctx: contextvars.ContextVar[str] = contextvars.ContextVar("correlation_id", default="-")

REDACTED_FIELDS = {
    "password",
    "otp",
    "private_key",
    "recovery_code",
    "secret",
    "authorization",
    "token",
    "access_token",
    "refresh_token",
    "firebase_token",
    "id_token",
}


def redact_sensitive_dict(data: Any) -> Any:
    if isinstance(data, dict):
        sanitized = {}
        for key, value in data.items():
            if str(key).lower() in REDACTED_FIELDS:
                sanitized[key] = "[REDACTED]"
            else:
                sanitized[key] = redact_sensitive_dict(value)
        return sanitized
    if isinstance(data, list):
        return [redact_sensitive_dict(item) for item in data]
    if isinstance(data, str):
        # Redact bearer tokens if embedded in message strings
        return re.sub(r"Bearer\s+[A-Za-z0-9\-_\.]+", "Bearer [REDACTED]", data, flags=re.IGNORECASE)
    return data


class JsonCloudWatchFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "correlation_id": correlation_id_ctx.get("-"),
            "message": redact_sensitive_dict(record.getMessage()),
        }
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


def configure_logging(level: str = "INFO") -> None:
    root = logging.getLogger()
    root.setLevel(getattr(logging, level.upper(), logging.INFO))
    handler = logging.StreamHandler()
    handler.setFormatter(JsonCloudWatchFormatter())
    root.handlers = [handler]


def get_logger(name: str) -> logging.Logger:
    return logging.getLogger(name)
