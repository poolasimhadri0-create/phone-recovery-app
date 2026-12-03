import asyncio
from datetime import datetime, timedelta, timezone
from threading import Lock
from typing import Any, Optional

from fastapi import WebSocket


class DeviceLocateHub:
    """In-memory real-time command dispatcher and pending-locate queue per device_id."""

    def __init__(self) -> None:
        self._lock = Lock()
        # Maps device_id -> dict[WebSocket, asyncio.AbstractEventLoop]
        self._sockets: dict[str, dict[WebSocket, asyncio.AbstractEventLoop]] = {}
        # Maps device_id -> {"action": str, "requested_at": datetime, "expires_at": datetime}
        self._pending: dict[str, dict[str, Any]] = {}

    def register_ws(
        self,
        device_id: str,
        websocket: WebSocket,
        loop: asyncio.AbstractEventLoop,
    ) -> Optional[dict[str, Any]]:
        now = datetime.now(timezone.utc)
        pending_payload: Optional[dict[str, Any]] = None
        with self._lock:
            self._sockets.setdefault(device_id, {})[websocket] = loop
            pending = self._pending.get(device_id)
            if pending and pending["expires_at"] > now:
                pending_payload = {
                    "action": pending["action"],
                    "device_id": device_id,
                    "requested_at": pending["requested_at"].isoformat(),
                }
            elif pending:
                self._pending.pop(device_id, None)
        return pending_payload

    def unregister_ws(self, device_id: str, websocket: WebSocket) -> None:
        with self._lock:
            sockets = self._sockets.get(device_id)
            if not sockets:
                return
            sockets.pop(websocket, None)
            if not sockets:
                self._sockets.pop(device_id, None)

    def queue_and_push_locate(
        self,
        device_id: str,
        *,
        action: str = "LOCATE_NOW",
        ttl_seconds: int = 180,
    ) -> int:
        now = datetime.now(timezone.utc)
        payload = {
            "action": action,
            "device_id": device_id,
            "requested_at": now.isoformat(),
        }
        with self._lock:
            self._pending[device_id] = {
                "action": action,
                "requested_at": now,
                "expires_at": now + timedelta(seconds=ttl_seconds),
            }
            targets = list(self._sockets.get(device_id, {}).items())

        delivered = 0
        for ws, loop in targets:
            try:
                loop.call_soon_threadsafe(self._schedule_send, ws, payload)
                delivered += 1
            except RuntimeError:
                self.unregister_ws(device_id, ws)
        return delivered

    @staticmethod
    def _schedule_send(ws: WebSocket, payload: dict[str, Any]) -> None:
        async def _send() -> None:
            try:
                await ws.send_json(payload)
            except Exception:
                pass

        asyncio.create_task(_send())

    def peek_pending(self, device_id: str) -> Optional[dict[str, Any]]:
        now = datetime.now(timezone.utc)
        with self._lock:
            pending = self._pending.get(device_id)
            if not pending:
                return None
            if pending["expires_at"] <= now:
                self._pending.pop(device_id, None)
                return None
            return dict(pending)

    def clear_pending(self, device_id: str) -> None:
        with self._lock:
            self._pending.pop(device_id, None)


locate_hub = DeviceLocateHub()
