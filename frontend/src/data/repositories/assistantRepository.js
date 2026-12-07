import { apiClient } from '../../core/api/apiClient';
import { API_ENDPOINTS } from '../../core/config/env';

export const prodAssistantRepository = {
  async sendMessage({ message, deviceId, conversationId, history, voiceMode = false }) {
    return apiClient.post(API_ENDPOINTS.ASSISTANT_CHAT, {
      message,
      device_id: deviceId || null,
      conversation_id: conversationId || null,
      history: history || [],
      voice_mode: voiceMode,
    });
  },

  async createVoiceSession({ deviceId, voicePref = 'auto', preferRealtime = false }) {
    return apiClient.post(API_ENDPOINTS.ASSISTANT_VOICE_SESSION, {
      device_id: deviceId || null,
      voice_pref: voicePref,
      prefer_realtime: preferRealtime,
    });
  },

  async sendVoiceTurn({ message, deviceId, conversationId, voicePref = 'auto', history = [] }) {
    return apiClient.post(API_ENDPOINTS.ASSISTANT_VOICE_TURN, {
      message,
      device_id: deviceId || null,
      conversation_id: conversationId || null,
      voice_pref: voicePref,
      history,
    });
  },

  async executeVoiceTool({ toolName, deviceId, lockMessage = null, contactPhone = null }) {
    return apiClient.post(API_ENDPOINTS.ASSISTANT_VOICE_TOOL, {
      tool_name: toolName,
      device_id: deviceId || null,
      lock_message: lockMessage,
      contact_phone: contactPhone,
    });
  },
};
