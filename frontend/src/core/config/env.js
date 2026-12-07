/**
 * Centralized environment configuration for PHONE RECOVERY UMRN.
 * Values are read from Vite environment variables (never hardcoded secrets).
 */

export const envConfig = {
  get apiBaseUrl() {
    const raw = import.meta.env?.VITE_API_BASE_URL || 'http://localhost:8000';
    return raw.replace(/\/+$/, '');
  },
  get wsBaseUrl() {
    const base = this.apiBaseUrl;
    if (base.startsWith('https://')) return `wss://${base.slice('https://'.length)}`;
    if (base.startsWith('http://')) return `ws://${base.slice('http://'.length)}`;
    return base;
  },
  get googleMapsApiKey() {
    return import.meta.env?.VITE_GOOGLE_MAPS_API_KEY || '';
  },
  get googleMapsMapId() {
    return import.meta.env?.VITE_GOOGLE_MAPS_MAP_ID || '';
  },
  get mapTilerApiKey() {
    return import.meta.env?.VITE_MAPTILER_API_KEY || '';
  },
  get useDevOtpAuth() {
    return String(import.meta.env?.VITE_USE_DEV_OTP_AUTH || 'false').toLowerCase() === 'true';
  },
  get otpChannel() {
    if (this.useDevOtpAuth) return 'dev';
    const raw = String(import.meta.env?.VITE_OTP_CHANNEL || 'whatsapp').toLowerCase();
    return ['email', 'sms', 'whatsapp', 'firebase', 'dev'].includes(raw) ? raw : 'whatsapp';
  },
  get firebaseConfig() {
    return {
      apiKey: import.meta.env?.VITE_FIREBASE_API_KEY || '',
      authDomain: import.meta.env?.VITE_FIREBASE_AUTH_DOMAIN || '',
      projectId: import.meta.env?.VITE_FIREBASE_PROJECT_ID || '',
      storageBucket: import.meta.env?.VITE_FIREBASE_STORAGE_BUCKET || '',
      messagingSenderId: import.meta.env?.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
      appId: import.meta.env?.VITE_FIREBASE_APP_ID || '',
    };
  },
};

export const API_ENDPOINTS = {
  AUTH_REGISTER: '/api/v1/auth/register',
  AUTH_VERIFY: '/api/v1/auth/verify',
  AUTH_REFRESH: '/api/v1/auth/refresh',
  AUTH_LOGOUT: '/api/v1/auth/logout',
  AUTH_RECOVERY: '/api/v1/auth/recovery',
  AUTH_RECOVERY_CODES: '/api/v1/auth/recovery-codes',
  AUTH_RECOVERY_CODES_CUSTOM: '/api/v1/auth/recovery-codes/custom',
  AUTH_RECOVERY_CODES_STATUS: '/api/v1/auth/recovery-codes/status',
  AUTH_DEV_OTP_REQUEST: '/api/v1/auth/dev-otp/request',
  AUTH_DEV_OTP_VERIFY: '/api/v1/auth/dev-otp/verify',
  AUTH_WHATSAPP_OTP_REQUEST: '/api/v1/auth/whatsapp-otp/request',
  AUTH_WHATSAPP_OTP_VERIFY: '/api/v1/auth/whatsapp-otp/verify',
  AUTH_WHATSAPP_OTP_WS: '/api/v1/auth/whatsapp-otp/ws',
  AUTH_EMAIL_OTP_REQUEST: '/api/v1/auth/email-otp/request',
  AUTH_EMAIL_OTP_VERIFY: '/api/v1/auth/email-otp/verify',
  AUTH_EMAIL_OTP_WS: '/api/v1/auth/email-otp/ws',

  DEVICES_ENROLL: '/api/v1/devices/enroll',
  DEVICES_LIST: '/api/v1/devices',
  DEVICE_DETAIL: (deviceId) => `/api/v1/devices/${encodeURIComponent(deviceId)}`,
  DEVICE_DELETE: (deviceId) => `/api/v1/devices/${encodeURIComponent(deviceId)}`,
  DEVICE_PERMISSIONS: (deviceId) => `/api/v1/devices/${encodeURIComponent(deviceId)}/permissions`,
  DEVICE_SMS_LOCATE: (deviceId) => `/api/v1/devices/${encodeURIComponent(deviceId)}/sms-locate`,
  DEVICE_HEARTBEAT: (deviceId) => `/api/v1/devices/${encodeURIComponent(deviceId)}/heartbeat`,
  DEVICE_BIND_KEY: (deviceId) => `/api/v1/devices/${encodeURIComponent(deviceId)}/bind-key`,
  DEVICE_LOCATE_REQUEST: (deviceId) =>
    `/api/v1/devices/${encodeURIComponent(deviceId)}/locate-request`,

  DEVICE_LOCATION_UPDATE: (deviceId) => `/api/v1/devices/${encodeURIComponent(deviceId)}/location`,
  DEVICE_LAST_LOCATION: (deviceId) => `/api/v1/devices/${encodeURIComponent(deviceId)}/last-location`,
  DEVICE_LOCATION_HISTORY: (deviceId) =>
    `/api/v1/devices/${encodeURIComponent(deviceId)}/location-history`,
  SAVED_PLACES: '/api/v1/saved-places',
  SAVED_PLACE_DELETE: (placeId) => `/api/v1/saved-places/${encodeURIComponent(placeId)}`,

  DEVICE_LOST_MODE: (deviceId) => `/api/v1/devices/${encodeURIComponent(deviceId)}/lost-mode`,
  DEVICE_CANCEL_LOST_MODE: (deviceId) =>
    `/api/v1/devices/${encodeURIComponent(deviceId)}/cancel-lost-mode`,

  ASSISTANT_CHAT: '/api/v1/assistant/chat',
  ASSISTANT_VOICE_SESSION: '/api/v1/assistant/voice/session',
  ASSISTANT_VOICE_TURN: '/api/v1/assistant/voice/turn',
  ASSISTANT_VOICE_TOOL: '/api/v1/assistant/voice/tool',
  SECURITY_EVENTS: '/api/v1/security/events',
  SECURITY_NOTIFICATION_SETTINGS: '/api/v1/security/notification-settings',
  DISCOVERY_DEVICE_REPORTS: (deviceId) => `/api/v1/discovery/devices/${encodeURIComponent(deviceId)}`,
  NOTIFICATIONS: '/api/v1/notifications',
  NOTIFICATIONS_REGISTER_TOKEN: '/api/v1/notifications/register-token',
  APP_VERSION: '/api/v1/app/version',
};
