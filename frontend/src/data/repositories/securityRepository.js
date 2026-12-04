import { apiClient } from '../../core/api/apiClient';
import { API_ENDPOINTS } from '../../core/config/env';
import { normalizeSecurityEvent } from '../models/umrnModels';

export const prodSecurityRepository = {
  async getSecurityEvents() {
    const payload = await apiClient.get(API_ENDPOINTS.SECURITY_EVENTS);
    const rows = Array.isArray(payload) ? payload : payload?.events || [];
    return rows.map(normalizeSecurityEvent);
  },

  async getNotifications() {
    const payload = await apiClient.get(API_ENDPOINTS.NOTIFICATIONS);
    const rows = Array.isArray(payload) ? payload : payload?.notifications || [];
    return rows.map(normalizeSecurityEvent);
  },

  async registerPushToken({ fcmToken, deviceId, platform = 'web' }) {
    return apiClient.post(API_ENDPOINTS.NOTIFICATIONS_REGISTER_TOKEN, {
      fcm_token: fcmToken,
      device_id: deviceId || null,
      platform,
    });
  },

  async getNotificationSettings() {
    const payload = await apiClient.get(API_ENDPOINTS.SECURITY_NOTIFICATION_SETTINGS);
    return { notificationsEnabled: payload?.notifications_enabled !== false };
  },

  async updateNotificationSettings(enabled) {
    const payload = await apiClient.patch(API_ENDPOINTS.SECURITY_NOTIFICATION_SETTINGS, {
      notifications_enabled: Boolean(enabled),
    });
    return { notificationsEnabled: payload?.notifications_enabled !== false };
  },
};
