import { apiClient } from '../../core/api/apiClient';
import { API_ENDPOINTS } from '../../core/config/env';
import {
  bindEnrolledDevicePrivateKey,
  detectCurrentDeviceProfile,
  generateDeviceEnrollmentKeypair,
  getLocallyEnrolledDeviceIds,
  removeLocalDevicePrivateKey,
  signLocationPayload,
} from '../../core/crypto/deviceCrypto';
import { normalizeDevice, normalizeLocation } from '../models/umrnModels';

function makeNonce() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `nonce-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const prodDeviceRepository = {
  async enrollDevice({ deviceName, platform, model, osVersion, permissions }) {
    const { publicKeyPem, privateJwk } = await generateDeviceEnrollmentKeypair();

    // Strictly omits IMEI per privacy & platform requirements; sends public key only
    const payload = await apiClient.post(API_ENDPOINTS.DEVICES_ENROLL, {
      device_name: deviceName,
      platform: platform || 'Android',
      model: model || 'Smartphone',
      os_version: osVersion || '',
      public_key: publicKeyPem,
      key_algorithm: 'ECDSA_P256',
      permissions: {
        location_granted: Boolean(permissions?.locationGranted),
        notifications_granted: Boolean(permissions?.notificationsGranted),
        battery_permitted: Boolean(permissions?.batteryPermitted ?? permissions?.backgroundLocationConsented),
      },
    });

    const normalized = normalizeDevice(payload?.device || payload);
    bindEnrolledDevicePrivateKey(normalized.deviceId, privateJwk);
    try {
      if (typeof window !== 'undefined' && window.UmrnAndroidBridge?.onDeviceEnrolled) {
        window.UmrnAndroidBridge.onDeviceEnrolled(normalized.deviceId);
        if (normalized.bleBeaconId && window.UmrnAndroidBridge?.setBleBeaconId) {
          window.UmrnAndroidBridge.setBleBeaconId(normalized.bleBeaconId);
        }
        if (window.UmrnAndroidBridge?.setSmsLocateConfig) {
          window.UmrnAndroidBridge.setSmsLocateConfig(
            normalized.offlineSmsContactPhone || '',
            normalized.offlineSmsKeyword || 'LOCATE'
          );
        }
      }
    } catch {
      // Ignore bridge error outside Android WebView
    }
    return normalized;
  },

  async listDevices() {
    const payload = await apiClient.get(API_ENDPOINTS.DEVICES_LIST);
    const items = Array.isArray(payload) ? payload : payload?.devices || [];
    const normalizedList = items.map(normalizeDevice);
    try {
      const androidId =
        typeof window !== 'undefined' && window.UmrnAndroidBridge?.getEnrolledDeviceId
          ? window.UmrnAndroidBridge.getEnrolledDeviceId()
          : '';
      const localIds = getLocallyEnrolledDeviceIds();
      const matchedLocal =
        (androidId ? normalizedList.find((d) => d.deviceId === androidId) : null) ||
        normalizedList.find((d) => localIds.includes(d.deviceId));
      if (matchedLocal && typeof window !== 'undefined' && window.UmrnAndroidBridge?.setSmsLocateConfig) {
        window.UmrnAndroidBridge.setSmsLocateConfig(
          matchedLocal.offlineSmsContactPhone || '',
          matchedLocal.offlineSmsKeyword || 'LOCATE'
        );
      }
    } catch {
      // Ignore bridge error outside Android WebView
    }
    return normalizedList;
  },

  async getDevice(deviceId) {
    const payload = await apiClient.get(API_ENDPOINTS.DEVICE_DETAIL(deviceId));
    return normalizeDevice(payload?.device || payload);
  },

  async removeDevice(deviceId) {
    const res = await apiClient.delete(API_ENDPOINTS.DEVICE_DELETE(deviceId));
    removeLocalDevicePrivateKey(deviceId);
    try {
      if (typeof window !== 'undefined' && window.UmrnAndroidBridge?.clearEnrolledDevice) {
        window.UmrnAndroidBridge.clearEnrolledDevice(deviceId);
      }
    } catch {
      // Ignore bridge error outside Android WebView
    }
    return res;
  },

  async updatePermissions(deviceId, { locationGranted, notificationsGranted = false, batteryPermitted = false }) {
    const payload = await apiClient.patch(API_ENDPOINTS.DEVICE_PERMISSIONS(deviceId), {
      location_granted: Boolean(locationGranted),
      notifications_granted: Boolean(notificationsGranted),
      battery_permitted: Boolean(batteryPermitted),
    });
    return normalizeDevice(payload?.device || payload);
  },

  async sendHeartbeat(deviceId) {
    const payload = await apiClient.post(API_ENDPOINTS.DEVICE_HEARTBEAT(deviceId), {});
    return normalizeDevice(payload?.device || payload);
  },

  async bindCurrentDevice(deviceId, locationGranted = true) {
    const { publicKeyPem, privateJwk } = await generateDeviceEnrollmentKeypair();
    const payload = await apiClient.post(API_ENDPOINTS.DEVICE_BIND_KEY(deviceId), {
      public_key: publicKeyPem,
      key_algorithm: 'ECDSA_P256',
      location_granted: Boolean(locationGranted),
    });
    const normalized = normalizeDevice(payload?.device || payload);
    bindEnrolledDevicePrivateKey(normalized.deviceId, privateJwk);
    try {
      if (typeof window !== 'undefined' && window.UmrnAndroidBridge?.onDeviceEnrolled) {
        window.UmrnAndroidBridge.onDeviceEnrolled(normalized.deviceId);
        if (normalized.bleBeaconId && window.UmrnAndroidBridge?.setBleBeaconId) {
          window.UmrnAndroidBridge.setBleBeaconId(normalized.bleBeaconId);
        }
        if (window.UmrnAndroidBridge?.setSmsLocateConfig) {
          window.UmrnAndroidBridge.setSmsLocateConfig(
            normalized.offlineSmsContactPhone || '',
            normalized.offlineSmsKeyword || 'LOCATE'
          );
        }
      }
    } catch {
      // Ignore bridge error outside Android WebView
    }
    return normalized;
  },

  async autoMonitorCurrentDevice({
    locationRes,
    deviceProfile,
    notificationsGranted = false,
    batteryPermitted = true,
  } = {}) {
    const profile = deviceProfile?.deviceName?.trim()
      ? deviceProfile
      : detectCurrentDeviceProfile();
    const granted = Boolean(locationRes?.state === 'granted' || locationRes === true);
    const existingList = await this.listDevices().catch(() => []);
    const targetName = profile.deviceName.trim().toLowerCase();
    const matched = existingList.find(
      (d) =>
        (d.deviceName || '').trim().toLowerCase() === targetName ||
        (d.model || '').trim().toLowerCase() === targetName
    );

    let device;
    if (matched) {
      device = await this.bindCurrentDevice(matched.deviceId, granted);
      if (notificationsGranted || batteryPermitted) {
        device = await this.updatePermissions(matched.deviceId, {
          locationGranted: granted,
          notificationsGranted: Boolean(notificationsGranted),
          batteryPermitted: Boolean(batteryPermitted),
        }).catch(() => device);
      }
    } else {
      device = await this.enrollDevice({
        deviceName: profile.deviceName.trim(),
        platform: profile.platform || 'Android',
        model: profile.model || profile.deviceName.trim(),
        osVersion: profile.osVersion || '',
        permissions: {
          locationGranted: granted,
          notificationsGranted: Boolean(notificationsGranted),
          batteryPermitted: Boolean(batteryPermitted),
          backgroundLocationConsented: Boolean(batteryPermitted),
        },
      });
    }

    if (granted && locationRes?.coords) {
      await this.reportLocation(device.deviceId, locationRes.coords).catch(() => {});
      device = await this.getDevice(device.deviceId).catch(() => device);
    }

    return { device, reconnected: Boolean(matched) };
  },

  async requestRemoteLocate(deviceId) {
    const payload = await apiClient.post(API_ENDPOINTS.DEVICE_LOCATE_REQUEST(deviceId), {});
    return {
      ...payload,
      lastLocation: payload?.last_location ? normalizeLocation(payload.last_location) : null,
    };
  },

  async reportLocation(deviceId, locationData) {
    const lat = Number(locationData.latitude);
    const lng = Number(locationData.longitude);
    const ts = locationData.timestamp || new Date().toISOString();
    const tsEpoch = Math.floor(new Date(ts).getTime() / 1000);
    const nonce = locationData.nonce || makeNonce();
    const canonical = `${deviceId}:${lat.toFixed(6)}:${lng.toFixed(6)}:${tsEpoch}:${nonce}`;
    const signatureB64 = await signLocationPayload(deviceId, canonical);

    const payload = await apiClient.post(API_ENDPOINTS.DEVICE_LOCATION_UPDATE(deviceId), {
      latitude: lat,
      longitude: lng,
      accuracy: locationData.accuracy_meters ?? locationData.accuracy ?? null,
      timestamp: ts,
      source: locationData.source || 'Browser Geolocation API',
      nonce,
      signature_b64: signatureB64 || undefined,
    });
    return normalizeLocation(payload?.location || payload);
  },

  async getLastLocation(deviceId) {
    const payload = await apiClient.get(API_ENDPOINTS.DEVICE_LAST_LOCATION(deviceId));
    if (!payload || payload.available === false) {
      return null;
    }
    return normalizeLocation(payload?.location || payload);
  },

  async getLocationHistory(deviceId) {
    const payload = await apiClient.get(API_ENDPOINTS.DEVICE_LOCATION_HISTORY(deviceId));
    const items = Array.isArray(payload)
      ? payload
      : payload?.items || payload?.history || payload?.locations || [];
    return items.map(normalizeLocation);
  },

  async enableLostMode(deviceId, { message, contactPhone } = {}) {
    const payload = await apiClient.post(API_ENDPOINTS.DEVICE_LOST_MODE(deviceId), {
      lock_message: message || 'This device is protected by UMRN Lost Mode.',
      contact_phone: contactPhone || null,
    });
    return normalizeDevice(payload?.device || payload);
  },

  async cancelLostMode(deviceId) {
    const payload = await apiClient.post(API_ENDPOINTS.DEVICE_CANCEL_LOST_MODE(deviceId), {});
    return normalizeDevice(payload?.device || payload);
  },

  async updateSmsLocateConfig(deviceId, { trustedPhone = '', keyword = 'LOCATE' } = {}) {
    const payload = await apiClient.patch(API_ENDPOINTS.DEVICE_SMS_LOCATE(deviceId), {
      trusted_phone: trustedPhone ? trustedPhone.trim() : '',
      keyword: (keyword || 'LOCATE').trim(),
    });
    const normalized = normalizeDevice(payload?.device || payload);
    try {
      const androidId =
        typeof window !== 'undefined' && window.UmrnAndroidBridge?.getEnrolledDeviceId
          ? window.UmrnAndroidBridge.getEnrolledDeviceId()
          : '';
      if (
        (!androidId || androidId === normalized.deviceId) &&
        typeof window !== 'undefined' &&
        window.UmrnAndroidBridge?.setSmsLocateConfig
      ) {
        window.UmrnAndroidBridge.setSmsLocateConfig(
          normalized.offlineSmsContactPhone || '',
          normalized.offlineSmsKeyword || 'LOCATE'
        );
      }
    } catch {
      // Ignore bridge error outside Android WebView
    }
    return normalized;
  },

  async getOfflineDiscoveryReports(deviceId, ephemeralIdentifier = null) {
    const base = API_ENDPOINTS.DISCOVERY_DEVICE_REPORTS(deviceId);
    const url = ephemeralIdentifier
      ? `${base}?ephemeral_identifier=${encodeURIComponent(ephemeralIdentifier)}`
      : base;
    const payload = await apiClient.get(url);
    return Array.isArray(payload?.reports) ? payload.reports : [];
  },

  async listSavedPlaces() {
    const payload = await apiClient.get(API_ENDPOINTS.SAVED_PLACES);
    return Array.isArray(payload) ? payload : [];
  },

  async saveExactPlace({ placeName, latitude, longitude, radiusMeters = 90 }) {
    return apiClient.post(API_ENDPOINTS.SAVED_PLACES, {
      place_name: String(placeName || '').trim(),
      latitude: Number(latitude),
      longitude: Number(longitude),
      radius_meters: Number(radiusMeters) || 90,
    });
  },

  async deleteSavedPlace(placeId) {
    return apiClient.delete(API_ENDPOINTS.SAVED_PLACE_DELETE(placeId));
  },
};
