import { apiClient } from '../../core/api/apiClient';
import { API_ENDPOINTS } from '../../core/config/env';

export const prodAssistantRepository = {
  async sendMessage({ message, deviceId, conversationId, history }) {
    return apiClient.post(API_ENDPOINTS.ASSISTANT_CHAT, {
      message,
      device_id: deviceId || null,
      conversation_id: conversationId || null,
      history: history || [],
    });
  },
};
