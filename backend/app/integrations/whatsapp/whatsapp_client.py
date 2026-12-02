import asyncio
import json
from urllib.parse import quote_plus

import httpx

from app.core.config import get_settings
from app.core.exceptions import ExternalServiceError
from app.core.logging import get_logger
from app.integrations.whatsapp.ws_gateway import whatsapp_ws_gateway

logger = get_logger("umrn.integrations.whatsapp")


class WhatsAppOtpClient:
    """
    Sends real-time 6-digit OTP messages to a user's WhatsApp number via:
      - websocket: In-process pure-Python WhatsApp WebSocket (piwapp + aiohttp)
      - green_api: Green-API Developer Instance (QR scan once, free tier)
      - meta_cloud: Official Meta WhatsApp Cloud API (Graph API v21.0)
      - twilio: Twilio WhatsApp API / Sandbox
      - callmebot: CallMeBot personal WhatsApp gateway
    """

    @staticmethod
    def _build_otp_message(otp_code: str) -> str:
        return (
            f"Your PHONE RECOVERY UMRN verification OTP is {otp_code}. "
            "Valid for 2 minutes. Do not share this code."
        )

    def send_otp(self, *, phone_e164: str, otp_code: str) -> str:
        settings = get_settings()
        provider = (settings.whatsapp_provider or "none").strip().lower()
        body_text = self._build_otp_message(otp_code)

        if provider in ("websocket", "whatsapp_ws"):
            whatsapp_ws_gateway.send_text_sync(phone_e164=phone_e164, message=body_text)
            return "websocket"
        if provider == "twilio_verify":
            return self.start_twilio_verify(phone_e164=phone_e164)
        if provider == "twilio_sms":
            return self._send_twilio_sms(phone_e164=phone_e164, otp_code=otp_code, body_text=body_text)
        if provider == "green_api":
            return self._send_green_api(phone_e164=phone_e164, body_text=body_text)
        if provider == "meta_cloud":
            return self._send_meta_cloud(phone_e164=phone_e164, otp_code=otp_code, body_text=body_text)
        if provider == "twilio":
            return self._send_twilio(phone_e164=phone_e164, otp_code=otp_code, body_text=body_text)
        if provider == "callmebot":
            return self._send_callmebot(phone_e164=phone_e164, body_text=body_text)

        raise ExternalServiceError(
            "WhatsApp OTP gateway is not configured. Set WHATSAPP_PROVIDER (websocket, green_api, meta_cloud, twilio, or callmebot) in backend/.env.",
            code="WHATSAPP_NOT_CONFIGURED",
        )

    async def send_otp_async(self, *, phone_e164: str, otp_code: str) -> str:
        settings = get_settings()
        provider = (settings.whatsapp_provider or "none").strip().lower()
        body_text = self._build_otp_message(otp_code)

        if provider in ("websocket", "whatsapp_ws"):
            await whatsapp_ws_gateway.send_text_async(phone_e164=phone_e164, message=body_text)
            return "websocket"
        return await asyncio.to_thread(self.send_otp, phone_e164=phone_e164, otp_code=otp_code)

    def _send_green_api(self, *, phone_e164: str, body_text: str) -> str:
        settings = get_settings()
        base_url = (settings.green_api_url or "https://api.green-api.com").strip().rstrip("/")
        id_instance = settings.green_api_id_instance.strip()
        token = settings.green_api_token_instance.strip()
        if not id_instance or not token:
            raise ExternalServiceError(
                "Green-API requires GREEN_API_ID_INSTANCE and GREEN_API_TOKEN_INSTANCE in backend/.env.",
                code="WHATSAPP_NOT_CONFIGURED",
            )

        digits = phone_e164.lstrip("+")
        state_url = f"{base_url}/waInstance{id_instance}/getStateInstance/{token}"
        url = f"{base_url}/waInstance{id_instance}/sendMessage/{token}"
        payload = {"chatId": f"{digits}@c.us", "message": body_text}
        try:
            with httpx.Client(timeout=12.0) as client:
                if hasattr(client, "get"):
                    state_resp = client.get(state_url)
                    if state_resp.status_code == 200:
                        state_val = state_resp.json().get("stateInstance")
                        if state_val and state_val != "authorized":
                            logger.warning("Green-API instance not authorized: state=%s", state_val)
                            raise ExternalServiceError(
                                f"Green-API instance is '{state_val}'. Scan QR code in Green-API Console to authorize WhatsApp.",
                                code="WHATSAPP_NOT_AUTHORIZED",
                            )
                resp = client.post(url, json=payload)
            if resp.status_code >= 400:
                logger.warning("Green-API failed (%s): %s", resp.status_code, resp.text[:300])
                raise ExternalServiceError(
                    f"Green-API WhatsApp delivery failed ({resp.status_code}). Check QR authorization and instance credentials.",
                    code="WHATSAPP_DELIVERY_FAILED",
                )
            logger.info("Green-API queued chatId=%s response=%s", payload["chatId"], resp.text[:200])
            return "green_api"
        except ExternalServiceError:
            raise
        except Exception as exc:
            logger.warning("Green-API transport error: %s", type(exc).__name__)
            raise ExternalServiceError(
                "Unable to reach Green-API WhatsApp endpoint.",
                code="WHATSAPP_DELIVERY_FAILED",
            ) from exc

    def _send_meta_cloud(self, *, phone_e164: str, otp_code: str, body_text: str) -> str:
        settings = get_settings()
        token = settings.whatsapp_cloud_access_token.strip()
        phone_number_id = settings.whatsapp_cloud_phone_number_id.strip()
        if not token or not phone_number_id:
            raise ExternalServiceError(
                "Meta WhatsApp Cloud API requires WHATSAPP_CLOUD_ACCESS_TOKEN and WHATSAPP_CLOUD_PHONE_NUMBER_ID in backend/.env.",
                code="WHATSAPP_NOT_CONFIGURED",
            )

        recipient = phone_e164.lstrip("+")
        url = f"https://graph.facebook.com/v21.0/{phone_number_id}/messages"
        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }
        template_name = settings.whatsapp_cloud_template_name.strip()
        if template_name:
            payload = {
                "messaging_product": "whatsapp",
                "to": recipient,
                "type": "template",
                "template": {
                    "name": template_name,
                    "language": {"code": settings.whatsapp_cloud_template_lang or "en_US"},
                    "components": [
                        {
                            "type": "body",
                            "parameters": [{"type": "text", "text": otp_code}],
                        }
                    ],
                },
            }
        else:
            payload = {
                "messaging_product": "whatsapp",
                "recipient_type": "individual",
                "to": recipient,
                "type": "text",
                "text": {"preview_url": False, "body": body_text},
            }

        try:
            with httpx.Client(timeout=12.0) as client:
                resp = client.post(url, headers=headers, json=payload)
            if resp.status_code >= 400:
                detail = resp.text[:300]
                logger.warning("Meta WhatsApp API failed (%s): %s", resp.status_code, detail)
                raise ExternalServiceError(
                    f"Meta WhatsApp delivery failed ({resp.status_code}). Check WHATSAPP_CLOUD_* credentials and template approval.",
                    code="WHATSAPP_DELIVERY_FAILED",
                )
            return "meta_cloud"
        except ExternalServiceError:
            raise
        except Exception as exc:
            logger.warning("Meta WhatsApp transport error: %s", type(exc).__name__)
            raise ExternalServiceError(
                "Unable to reach Meta WhatsApp Cloud API.",
                code="WHATSAPP_DELIVERY_FAILED",
            ) from exc

    def _send_twilio(self, *, phone_e164: str, otp_code: str, body_text: str) -> str:
        settings = get_settings()
        sid = settings.twilio_account_sid.strip()
        token = settings.twilio_auth_token.strip()
        from_number = settings.twilio_whatsapp_from.strip() or "+14155238886"
        content_sid = settings.twilio_content_sid.strip()
        if not sid or not token:
            raise ExternalServiceError(
                "Twilio WhatsApp requires TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in backend/.env.",
                code="WHATSAPP_NOT_CONFIGURED",
            )

        from_wa = from_number if from_number.startswith("whatsapp:") else f"whatsapp:{from_number}"
        to_wa = phone_e164 if phone_e164.startswith("whatsapp:") else f"whatsapp:{phone_e164}"
        url = f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json"
        form_data = {"From": from_wa, "To": to_wa}
        if content_sid:
            form_data["ContentSid"] = content_sid
            form_data["ContentVariables"] = json.dumps({"1": "UMRN", "2": otp_code})
        else:
            form_data["Body"] = body_text

        try:
            with httpx.Client(timeout=12.0) as client:
                resp = client.post(
                    url,
                    auth=(sid, token),
                    data=form_data,
                )
            if resp.status_code >= 400:
                detail = resp.text[:300]
                logger.warning("Twilio WhatsApp failed (%s): %s", resp.status_code, detail)
                err_msg = f"Twilio WhatsApp delivery failed ({resp.status_code}). Ensure your WhatsApp number joined the Twilio Sandbox."
                try:
                    twilio_msg = resp.json().get("message")
                    if twilio_msg:
                        if "ContentSid" in twilio_msg:
                            err_msg = (
                                "Twilio: ContentSid Required — send 'join <sandbox-word>' from your WhatsApp to "
                                "+14155238886 first, OR set TWILIO_CONTENT_SID (HX...) from Twilio Console in backend/.env."
                            )
                        else:
                            err_msg = f"Twilio: {twilio_msg}"
                except Exception:
                    pass
                raise ExternalServiceError(
                    err_msg,
                    code="WHATSAPP_DELIVERY_FAILED",
                )
            logger.info("Twilio WhatsApp accepted to=%s response=%s", to_wa, resp.text[:200])
            return "twilio"
        except ExternalServiceError:
            raise
        except Exception as exc:
            logger.warning("Twilio WhatsApp transport error: %s", type(exc).__name__)
            raise ExternalServiceError(
                "Unable to reach Twilio WhatsApp API.",
                code="WHATSAPP_DELIVERY_FAILED",
            ) from exc

    def _send_twilio_sms(self, *, phone_e164: str, otp_code: str, body_text: str) -> str:
        settings = get_settings()
        sid = settings.twilio_account_sid.strip()
        token = settings.twilio_auth_token.strip()
        from_number = settings.twilio_sms_from.strip() or "+17372212163"
        content_sid = settings.twilio_content_sid.strip()
        if not sid or not token:
            raise ExternalServiceError(
                "Twilio SMS requires TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in backend/.env.",
                code="WHATSAPP_NOT_CONFIGURED",
            )

        url = f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json"
        form_data = {"From": from_number, "To": phone_e164}
        if content_sid:
            form_data["ContentSid"] = content_sid
            form_data["ContentVariables"] = json.dumps({"1": "UMRN", "2": otp_code})
        else:
            form_data["Body"] = body_text

        try:
            with httpx.Client(timeout=12.0) as client:
                resp = client.post(url, auth=(sid, token), data=form_data)
            if resp.status_code >= 400:
                detail = resp.text[:300]
                logger.warning("Twilio SMS failed (%s): %s", resp.status_code, detail)
                err_msg = f"Twilio SMS delivery failed ({resp.status_code}). Verify the recipient phone in Twilio Console."
                try:
                    twilio_msg = resp.json().get("message")
                    if twilio_msg:
                        err_msg = f"Twilio SMS: {twilio_msg}"
                except Exception:
                    pass
                raise ExternalServiceError(err_msg, code="SMS_DELIVERY_FAILED")
            logger.info("Twilio SMS accepted to=%s response=%s", phone_e164, resp.text[:200])
            return "twilio_sms"
        except ExternalServiceError:
            raise
        except Exception as exc:
            logger.warning("Twilio SMS transport error: %s", type(exc).__name__)
            raise ExternalServiceError(
                "Unable to reach Twilio SMS API.",
                code="SMS_DELIVERY_FAILED",
            ) from exc

    def start_twilio_verify(self, *, phone_e164: str, channel: str = "sms") -> str:
        settings = get_settings()
        sid = settings.twilio_account_sid.strip()
        token = settings.twilio_auth_token.strip()
        service_sid = settings.twilio_verify_service_sid.strip()
        if not sid or not token or not service_sid:
            raise ExternalServiceError(
                "Twilio Verify requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_VERIFY_SERVICE_SID in backend/.env.",
                code="WHATSAPP_NOT_CONFIGURED",
            )

        url = f"https://verify.twilio.com/v2/Services/{service_sid}/Verifications"
        try:
            with httpx.Client(timeout=12.0) as client:
                resp = client.post(
                    url,
                    auth=(sid, token),
                    data={"To": phone_e164, "Channel": channel},
                )
            if resp.status_code >= 400:
                detail = resp.text[:300]
                logger.warning("Twilio Verify start failed (%s): %s", resp.status_code, detail)
                err_msg = f"Twilio Verify failed ({resp.status_code}). Verify the recipient phone in Twilio Console."
                try:
                    twilio_msg = resp.json().get("message")
                    if twilio_msg:
                        err_msg = f"Twilio Verify: {twilio_msg}"
                except Exception:
                    pass
                raise ExternalServiceError(err_msg, code="SMS_DELIVERY_FAILED")
            logger.info("Twilio Verify started to=%s channel=%s", phone_e164, channel)
            return "twilio_verify"
        except ExternalServiceError:
            raise
        except Exception as exc:
            logger.warning("Twilio Verify transport error: %s", type(exc).__name__)
            raise ExternalServiceError(
                "Unable to reach Twilio Verify API.",
                code="SMS_DELIVERY_FAILED",
            ) from exc

    def check_twilio_verify(self, *, phone_e164: str, code: str) -> bool:
        settings = get_settings()
        sid = settings.twilio_account_sid.strip()
        token = settings.twilio_auth_token.strip()
        service_sid = settings.twilio_verify_service_sid.strip()
        if not sid or not token or not service_sid:
            raise ExternalServiceError(
                "Twilio Verify is not configured on this server.",
                code="WHATSAPP_NOT_CONFIGURED",
            )

        url = f"https://verify.twilio.com/v2/Services/{service_sid}/VerificationCheck"
        try:
            with httpx.Client(timeout=12.0) as client:
                resp = client.post(
                    url,
                    auth=(sid, token),
                    data={"To": phone_e164, "Code": code},
                )
            if resp.status_code >= 400:
                logger.warning("Twilio Verify check failed (%s): %s", resp.status_code, resp.text[:250])
                return False
            data = resp.json()
            return data.get("status") == "approved" or bool(data.get("valid"))
        except Exception as exc:
            logger.warning("Twilio Verify check error: %s", type(exc).__name__)
            return False

    def _send_callmebot(self, *, phone_e164: str, body_text: str) -> str:
        settings = get_settings()
        apikey = settings.callmebot_api_key.strip()
        if not apikey:
            raise ExternalServiceError(
                "CallMeBot requires CALLMEBOT_API_KEY in backend/.env.",
                code="WHATSAPP_NOT_CONFIGURED",
            )

        phone_digits = phone_e164.lstrip("+")
        url = (
            f"https://api.callmebot.com/whatsapp.php?phone={phone_digits}"
            f"&text={quote_plus(body_text)}&apikey={apikey}"
        )
        try:
            with httpx.Client(timeout=12.0) as client:
                resp = client.get(url)
            if resp.status_code >= 400:
                logger.warning("CallMeBot failed (%s)", resp.status_code)
                raise ExternalServiceError(
                    f"CallMeBot WhatsApp delivery failed ({resp.status_code}).",
                    code="WHATSAPP_DELIVERY_FAILED",
                )
            return "callmebot"
        except ExternalServiceError:
            raise
        except Exception as exc:
            logger.warning("CallMeBot transport error: %s", type(exc).__name__)
            raise ExternalServiceError(
                "Unable to reach CallMeBot WhatsApp API.",
                code="WHATSAPP_DELIVERY_FAILED",
            ) from exc


whatsapp_otp_client = WhatsAppOtpClient()
