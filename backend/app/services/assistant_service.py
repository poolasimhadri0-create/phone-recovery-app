from sqlalchemy.orm import Session

from app.core.security import generate_uuid
from app.integrations.ai.ai_client import ai_client
from app.repositories.location_repository import LocationRepository
from app.repositories.security_repository import SecurityRepository
from app.schemas.assistant_security import AssistantChatRequest, AssistantChatResponse
from app.services.device_service import DeviceService, compute_location_freshness, is_device_online


class AssistantService:
    def __init__(self, db: Session):
        self.db = db
        self.device_service = DeviceService(db)
        self.location_repo = LocationRepository(db)
        self.security_repo = SecurityRepository(db)

    async def handle_chat(
        self,
        *,
        owner_id: str,
        req: AssistantChatRequest,
    ) -> AssistantChatResponse:
        conversation_id = req.conversation_id or generate_uuid()
        context_summary: dict = {
            "device_id": None,
            "device_name": None,
            "online": False,
            "lost_mode_enabled": False,
            "freshness": "UNAVAILABLE",
            "device_timestamp": None,
            "accuracy_meters": None,
        }

        if req.device_id:
            # Strict ownership verification — prevents cross-account context leakage
            device = self.device_service.get_owned_device_entity(
                owner_id=owner_id,
                device_id=req.device_id,
            )
            latest = self.location_repo.get_latest(device.id)
            online = is_device_online(device)
            freshness = "UNAVAILABLE"
            ts_str = None
            accuracy = None
            if latest is not None:
                freshness, _, _ = compute_location_freshness(
                    latest.device_timestamp,
                    device_online=online,
                )
                ts_str = latest.device_timestamp.isoformat()
                accuracy = latest.accuracy_meters

            context_summary = {
                "device_id": device.device_id,
                "device_name": device.display_name,
                "online": online,
                "lost_mode_enabled": device.lost_mode_enabled,
                "freshness": freshness,
                "device_timestamp": ts_str,
                "accuracy_meters": accuracy,
            }

        history_dicts = [{"role": h.role, "content": h.content} for h in req.history]
        reply, provider, fallback_used = await ai_client.generate_reply(
            user_message=req.message,
            context_summary=context_summary,
            history=history_dicts,
        )

        self.security_repo.save_ai_turn(
            user_id=owner_id,
            device_id=context_summary["device_id"],
            conversation_id=conversation_id,
            role="user",
            content=req.message[:1000],
        )
        self.security_repo.save_ai_turn(
            user_id=owner_id,
            device_id=context_summary["device_id"],
            conversation_id=conversation_id,
            role="assistant",
            content=reply,
            provider=provider,
        )
        self.security_repo.add_audit_log(
            actor_id=owner_id,
            actor_type="user",
            action="AI_ASSISTANT_CHAT",
            resource=f"device:{context_summary['device_id'] or 'general'}",
            outcome="success",
            details_safe=f"provider={provider};fallback={fallback_used}",
        )
        self.db.commit()

        freshness_note = None
        if context_summary["freshness"] == "STALE":
            freshness_note = "Last-known location is STALE (device may be offline)."
        elif context_summary["freshness"] == "UNAVAILABLE":
            freshness_note = "No coordinates available for the selected device."

        return AssistantChatResponse(
            conversation_id=conversation_id,
            reply=reply,
            provider=provider,
            context_device_id=context_summary["device_id"],
            freshness_note=freshness_note,
            fallback_used=fallback_used,
        )
