from urllib.parse import quote_plus

import httpx

from app.core.config import get_settings
from app.core.exceptions import ExternalServiceError
from app.core.logging import get_logger

logger = get_logger("umrn.integrations.whatsapp")


class WhatsAppOtpClient:
    """
    Sends real-time 6-digit OTP messages to a user's WhatsApp number via:
      - local_gateway: Free self-hosted Baileys WhatsApp Web gateway (whatsapp-gateway/)
      - green_api: Green-API Developer Instance (QR scan once, free tier)
      - meta_cloud: Official Meta WhatsApp Cloud API (Graph API v21.0)
      - twilio: Twilio WhatsApp API / Sandbox
      - callmebot: CallMeBot personal WhatsApp gateway
    """

    def send_otp(self, *, phone_e164: str, otp_code: str) -> str:
        settings = get_settings()
        provider = (settings.whatsapp_provider or "none").strip().lower()
        body_text = (
            f"Your PHONE RECOVERY UMRN verification OTP is {otp_code}. "
            "Valid for 2 minutes. Do not share this code."
        )

        if provider == "local_gateway":
            return self._send_local_gateway(phone_e164=phone_e164, body_text=body_text)
        if provider == "green_api":
            return self._send_green_api(phone_e164=phone_e164, body_text=body_text)
        if provider == "meta_cloud":
            return self._send_meta_cloud(phone_e164=phone_e164, otp_code=otp_code, body_text=body_text)
        if provider == "twilio":
            return self._send_twilio(phone_e164=phone_e164, body_text=body_text)
        if provider == "callmebot":
            return self._send_callmebot(phone_e164=phone_e164, body_text=body_text)

        raise ExternalServiceError(
            "WhatsApp OTP gateway is not configured. Set WHATSAPP_PROVIDER (local_gateway, green_api, meta_cloud, twilio, or callmebot) and its settings in backend/.env.",
            code="WHATSAPP_NOT_CONFIGURED",
        )

    def _send_local_gateway(self, *, phone_e164: str, body_text: str) -> str:
        settings = get_settings()
        base_url = (settings.whatsapp_gateway_url or "http://127.0.0.1:3001").strip().rstrip("/")
        token = settings.whatsapp_gateway_token.strip()
        url = f"{base_url}/send-otp"
        headers = {"Content-Type": "application/json"}
        if token:
            headers["X-Gateway-Token"] = token
        payload = {"phone_e164": phone_e164, "message": body_text}

        try:
            with httpx.Client(timeout=15.0) as client:
                resp = client.post(url, headers=headers, json=payload)
            if resp.status_code >= 400:
                detail = resp.text[:300]
                err_code = "WHATSAPP_DELIVERY_FAILED"
                err_msg = f"Local WhatsApp gateway failed ({resp.status_code})."
                try:
                    data = resp.json()
                    if data.get("message"):
                        err_msg = data["message"]
                    if data.get("code"):
                        err_code = data["code"]
                except Exception:
                    pass
                logger.warning("Local WhatsApp gateway failed (%s): %s", resp.status_code, detail)
                raise ExternalServiceError(err_msg, code=err_code)
            logger.info("Local WhatsApp gateway sent OTP to=%s", phone_e164)
            return "local_gateway"
        except ExternalServiceError:
            raise
        except Exception as exc:
            logger.warning("Local WhatsApp gateway transport error: %s", type(exc).__name__)
            raise ExternalServiceError(
                "Local WhatsApp gateway is not running. Start it with 'npm start' inside whatsapp-gateway/ and scan the QR at http://127.0.0.1:3001/qr.",
                code="WHATSAPP_DELIVERY_FAILED",
            ) from exc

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

    def _send_twilio(self, *, phone_e164: str, body_text: str) -> str:
        settings = get_settings()
        sid = settings.twilio_account_sid.strip()
        token = settings.twilio_auth_token.strip()
        from_number = settings.twilio_whatsapp_from.strip() or "+14155238886"
        if not sid or not token:
            raise ExternalServiceError(
                "Twilio WhatsApp requires TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in backend/.env.",
                code="WHATSAPP_NOT_CONFIGURED",
            )

        from_wa = from_number if from_number.startswith("whatsapp:") else f"whatsapp:{from_number}"
        to_wa = phone_e164 if phone_e164.startswith("whatsapp:") else f"whatsapp:{phone_e164}"
        url = f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json"
        try:
            with httpx.Client(timeout=12.0) as client:
                resp = client.post(
                    url,
                    auth=(sid, token),
                    data={"From": from_wa, "To": to_wa, "Body": body_text},
                )
            if resp.status_code >= 400:
                logger.warning("Twilio WhatsApp failed (%s): %s", resp.status_code, resp.text[:300])
                raise ExternalServiceError(
                    f"Twilio WhatsApp delivery failed ({resp.status_code}). Ensure your WhatsApp number joined the Twilio Sandbox.",
                    code="WHATSAPP_DELIVERY_FAILED",
                )
            return "twilio"
        except ExternalServiceError:
            raise
        except Exception as exc:
            logger.warning("Twilio WhatsApp transport error: %s", type(exc).__name__)
            raise ExternalServiceError(
                "Unable to reach Twilio WhatsApp API.",
                code="WHATSAPP_DELIVERY_FAILED",
            ) from exc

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
