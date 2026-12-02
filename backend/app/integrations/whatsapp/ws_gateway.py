import asyncio
import base64
import io
import os
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator, Optional

import aiohttp
import httpx
import piwapp
import piwapp.socket.connection as _piwapp_conn
import qrcode
from piwapp.transport.websocket import TransportClosed, WATransport

from app.core.config import get_settings
from app.core.exceptions import ExternalServiceError
from app.core.logging import get_logger

logger = get_logger("umrn.integrations.whatsapp.ws")

_FALLBACK_WA_VERSION: tuple[int, int, int] = (2, 3000, 1056670190)
_CHROME_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


class AiohttpWATransport(WATransport):
    """
    WhatsApp WebSocket transport backed by aiohttp.
    Avoids HTTP 403 'WebSocket upgrades are not allowed' rejections triggered
    by the default python-websockets handshake headers.
    """

    def __init__(self, url: str, origin: str, *, open_timeout: float = 20.0) -> None:
        super().__init__(url, origin, open_timeout=open_timeout)
        self._session: Optional[aiohttp.ClientSession] = None
        self._aio_ws: Optional[aiohttp.ClientWebSocketResponse] = None

    async def connect(self) -> None:
        timeout = aiohttp.ClientTimeout(total=None, sock_connect=self._open_timeout)
        self._session = aiohttp.ClientSession(timeout=timeout)
        self._aio_ws = await self._session.ws_connect(
            self._url,
            headers={
                "Origin": self._origin,
                "User-Agent": _CHROME_USER_AGENT,
            },
            heartbeat=None,
            max_msg_size=2**24,
        )

    async def send(self, data: bytes) -> None:
        if self._aio_ws is None or self._aio_ws.closed:
            raise TransportClosed("transport not connected")
        await self._aio_ws.send_bytes(data)

    async def recv(self) -> bytes:
        if self._aio_ws is None:
            raise TransportClosed("transport not connected")
        msg = await self._aio_ws.receive()
        if msg.type == aiohttp.WSMsgType.BINARY:
            return msg.data
        if msg.type == aiohttp.WSMsgType.TEXT:
            return msg.data.encode()
        raise TransportClosed(f"websocket closed: {msg.type}")

    async def messages(self) -> AsyncIterator[bytes]:
        if self._aio_ws is None:
            raise TransportClosed("transport not connected")
        async for msg in self._aio_ws:
            if msg.type == aiohttp.WSMsgType.BINARY:
                yield msg.data
            elif msg.type == aiohttp.WSMsgType.TEXT:
                yield msg.data.encode()
            elif msg.type in (
                aiohttp.WSMsgType.CLOSE,
                aiohttp.WSMsgType.CLOSED,
                aiohttp.WSMsgType.ERROR,
            ):
                break

    async def close(self) -> None:
        if self._aio_ws is not None:
            await self._aio_ws.close()
            self._aio_ws = None
        if self._session is not None:
            await self._session.close()
            self._session = None

    @property
    def is_open(self) -> bool:
        return self._aio_ws is not None and not self._aio_ws.closed

    @property
    def close_code(self) -> Optional[int]:
        return self._aio_ws.close_code if self._aio_ws else None


_piwapp_conn.WATransport = AiohttpWATransport


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _qr_to_png_data_url(qr_text: str) -> str:
    img = qrcode.make(qr_text, box_size=8, border=2)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


async def _fetch_live_wa_version() -> tuple[int, int, int]:
    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            resp = await client.get(
                "https://web.whatsapp.com/sw.js",
                headers={"User-Agent": _CHROME_USER_AGENT},
            )
        if resp.status_code == 200:
            match = re.search(r'client_revision["\':\s]+(\d+)', resp.text)
            if match:
                return (2, 3000, int(match.group(1)))
    except Exception as exc:
        logger.debug("Using fallback WA Web version (%s)", type(exc).__name__)
    return _FALLBACK_WA_VERSION


class WhatsAppWebSocketGateway:
    """
    In-process pure-Python WhatsApp WebSocket gateway powered by piwapp + aiohttp.
    Eliminates the separate Node.js gateway process so FastAPI handles QR linking
    and real-time OTP delivery over WebSockets inside a single deployment.
    """

    def __init__(self) -> None:
        self._client: Optional[piwapp.Client] = None
        self._task: Optional[asyncio.Task] = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._subscribers: set[asyncio.Queue] = set()
        self._state: dict[str, Any] = {
            "status": "stopped",
            "qr_data_url": None,
            "connected_jid": None,
            "last_error": None,
            "updated_at": _utc_iso(),
        }

    def get_state(self) -> dict[str, Any]:
        return dict(self._state)

    def _session_dir(self) -> Path:
        settings = get_settings()
        base = Path(settings.whatsapp_ws_session_dir or "whatsapp_session")
        if not base.is_absolute():
            backend_root = Path(__file__).resolve().parents[3]
            base = backend_root / base
        return base

    def _update_state(self, **patch: Any) -> None:
        self._state.update(patch)
        self._state["updated_at"] = _utc_iso()
        snapshot = self.get_state()
        for q in list(self._subscribers):
            try:
                q.put_nowait(snapshot)
            except asyncio.QueueFull:
                pass

    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=16)
        self._subscribers.add(q)
        q.put_nowait(self.get_state())
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self._subscribers.discard(q)

    async def start(self) -> None:
        if self._task is not None and not self._task.done():
            return
        self._loop = asyncio.get_running_loop()

        session_dir = self._session_dir()
        session_dir.mkdir(parents=True, exist_ok=True)
        creds_path = session_dir / "creds.json"
        keys_path = session_dir / "keys.json"
        db_path = session_dir / "store.db"

        if creds_path.exists():
            try:
                creds = piwapp.AuthenticationCreds.from_json(creds_path.read_text(encoding="utf-8"))
            except Exception:
                creds = piwapp.AuthenticationCreds.initial()
        else:
            creds = piwapp.AuthenticationCreds.initial()

        def save_creds(updated: piwapp.AuthenticationCreds) -> None:
            tmp = creds_path.with_suffix(".json.tmp")
            tmp.write_text(updated.to_json(), encoding="utf-8")
            os.replace(tmp, creds_path)

        wa_version = await _fetch_live_wa_version()
        cfg = piwapp.ConnectionConfig(
            version=wa_version,
            browser=("Mac OS", "Chrome", "131.0.0"),
        )
        client = piwapp.Client(
            creds,
            config=cfg,
            on_creds_update=save_creds,
            keys_path=keys_path,
            db_path=db_path,
        )

        async def on_connection_update(update: dict[str, Any]) -> None:
            qr_text = update.get("qr")
            if qr_text:
                qr_data_url = _qr_to_png_data_url(qr_text)
                self._update_state(
                    status="qr",
                    qr_data_url=qr_data_url,
                    connected_jid=None,
                    last_error=None,
                )
                logger.info(
                    "WhatsApp WebSocket QR ready. Open /api/v1/auth/whatsapp-qr to scan."
                )
                return

            conn = update.get("connection")
            if conn == "open":
                me = getattr(client.creds, "me", None)
                jid = getattr(me, "id", None) if me else None
                self._update_state(
                    status="open",
                    qr_data_url=None,
                    connected_jid=jid or "linked",
                    last_error=None,
                )
                logger.info("WhatsApp WebSocket connected and ready (jid=%s).", jid or "linked")
            elif conn == "connecting":
                self._update_state(status="connecting", last_error=None)
            elif conn == "close":
                logged_out = bool(update.get("logged_out"))
                err_msg = update.get("error") or f"Connection closed ({update.get('reason')})"
                if logged_out:
                    self._update_state(
                        status="logged_out",
                        qr_data_url=None,
                        connected_jid=None,
                        last_error="WhatsApp session logged out. Resetting session for a fresh QR.",
                    )
                    logger.warning("WhatsApp WebSocket logged out; clearing session.")
                    for f in (creds_path, keys_path):
                        if f.exists():
                            f.unlink(missing_ok=True)
                else:
                    self._update_state(
                        status="connecting",
                        qr_data_url=None,
                        connected_jid=None,
                        last_error=str(err_msg),
                    )
                    logger.warning("WhatsApp WebSocket closed: %s", err_msg)

        client.on("connection.update", on_connection_update)
        self._client = client
        self._update_state(status="connecting", last_error=None)
        self._task = asyncio.create_task(client.start(), name="whatsapp-ws-gateway")

    async def stop(self) -> None:
        if self._client is not None:
            try:
                await self._client.stop()
            except Exception:
                pass
        if self._task is not None and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self._client = None
        self._task = None
        self._update_state(status="stopped", qr_data_url=None, connected_jid=None)

    async def reset_session(self) -> None:
        await self.stop()
        session_dir = self._session_dir()
        if session_dir.exists():
            shutil.rmtree(session_dir, ignore_errors=True)
        await self.start()

    async def send_text_async(self, *, phone_e164: str, message: str) -> str:
        if self._client is None or not self._client.is_open:
            state_name = self._state.get("status", "stopped")
            raise ExternalServiceError(
                f"WhatsApp WebSocket is not connected yet (status={state_name}). "
                "Open /api/v1/auth/whatsapp-qr and scan the QR code first.",
                code="WHATSAPP_NOT_AUTHORIZED",
            )
        digits = phone_e164.lstrip("+")
        target_jid = f"{digits}@s.whatsapp.net"
        try:
            msg_id = await self._client.send_text(target_jid, message)
            logger.info("WhatsApp WebSocket sent OTP to=%s msg_id=%s", target_jid, msg_id)
            return msg_id
        except ExternalServiceError:
            raise
        except Exception as exc:
            logger.warning("WhatsApp WebSocket send error: %s", type(exc).__name__)
            raise ExternalServiceError(
                f"WhatsApp WebSocket failed to send OTP: {exc}",
                code="WHATSAPP_DELIVERY_FAILED",
            ) from exc

    def send_text_sync(self, *, phone_e164: str, message: str) -> str:
        if self._loop is None or self._loop.is_closed():
            raise ExternalServiceError(
                "WhatsApp WebSocket service is not initialized on this server.",
                code="WHATSAPP_NOT_AUTHORIZED",
            )
        future = asyncio.run_coroutine_threadsafe(
            self.send_text_async(phone_e164=phone_e164, message=message),
            self._loop,
        )
        return future.result(timeout=15.0)


whatsapp_ws_gateway = WhatsAppWebSocketGateway()
