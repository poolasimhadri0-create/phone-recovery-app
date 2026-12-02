from email.message import EmailMessage
import smtplib

from app.core.config import get_settings
from app.core.exceptions import ExternalServiceError
from app.core.logging import get_logger

logger = get_logger("umrn.integrations.email")


class EmailOtpClient:
    """Sends 6-digit verification OTP codes via SMTP (Gmail App Password, SendGrid, AWS SES, etc.)."""

    def send_otp(self, *, to_email: str, otp_code: str) -> str:
        settings = get_settings()
        host = (settings.smtp_host or "").strip()
        port = int(settings.smtp_port or 587)
        username = (settings.smtp_username or "").strip()
        password = (settings.smtp_password or "").strip()
        if "gmail" in host.lower():
            password = password.replace(" ", "")
        from_email = (settings.smtp_from_email or username).strip()
        from_name = (settings.smtp_from_name or "PHONE RECOVERY UMRN").strip()

        if not host or not username or not password or not from_email:
            raise ExternalServiceError(
                "Email OTP is not configured. Set SMTP_USERNAME, SMTP_PASSWORD (e.g. Gmail App Password), and SMTP_FROM_EMAIL in backend/.env.",
                code="EMAIL_NOT_CONFIGURED",
            )

        msg = EmailMessage()
        msg["Subject"] = f"{otp_code} is your PHONE RECOVERY UMRN verification code"
        msg["From"] = f"{from_name} <{from_email}>"
        msg["To"] = to_email
        msg.set_content(
            f"Your PHONE RECOVERY UMRN verification OTP is: {otp_code}\n\n"
            "Valid for 2 minutes. Do not share this code with anyone."
        )

        try:
            if port == 465:
                with smtplib.SMTP_SSL(host, port, timeout=15) as server:
                    server.login(username, password)
                    server.send_message(msg)
            else:
                with smtplib.SMTP(host, port, timeout=15) as server:
                    server.ehlo()
                    if settings.smtp_use_tls:
                        server.starttls()
                        server.ehlo()
                    server.login(username, password)
                    server.send_message(msg)
            logger.info("Email OTP sent via smtp host=%s", host)
            return "smtp"
        except ExternalServiceError:
            raise
        except smtplib.SMTPAuthenticationError as exc:
            logger.warning("Email OTP authentication failed: %s", exc.smtp_code)
            raise ExternalServiceError(
                "Gmail rejected SMTP_USERNAME or SMTP_PASSWORD. Check that the App Password matches the exact Gmail address in backend/.env.",
                code="EMAIL_AUTH_FAILED",
            ) from exc
        except smtplib.SMTPServerDisconnected as exc:
            logger.warning("Email OTP disconnected during auth/send: %s", type(exc).__name__)
            raise ExternalServiceError(
                "SMTP server closed the connection (usually wrong Gmail address or App Password for smtp.gmail.com).",
                code="EMAIL_AUTH_FAILED",
            ) from exc
        except Exception as exc:
            logger.warning("Email OTP delivery failed: %s", type(exc).__name__)
            raise ExternalServiceError(
                f"Failed to send Email OTP via {host}: {exc}",
                code="EMAIL_DELIVERY_FAILED",
            ) from exc


email_otp_client = EmailOtpClient()
