/**
 * API Request/Response & Domain Models for PHONE RECOVERY UMRN.
 * Aligned with FastAPI + MySQL Backend (/api/v1/*).
 * Note: IMEI is intentionally excluded per product & privacy specification.
 */

export const LOCATION_FRESHNESS = {
  LIVE: 'LIVE',
  RECENT: 'RECENT',
  STALE: 'STALE',
  UNAVAILABLE: 'UNAVAILABLE',
};

export function evaluateLocationFreshness(location) {
  if (!location || typeof location.latitude !== 'number' || typeof location.longitude !== 'number') {
    return LOCATION_FRESHNESS.UNAVAILABLE;
  }

  if (
    location.freshness === LOCATION_FRESHNESS.LIVE ||
    location.freshness === LOCATION_FRESHNESS.RECENT ||
    location.freshness === LOCATION_FRESHNESS.STALE
  ) {
    return location.freshness;
  }

  if (location.is_live === true) {
    return LOCATION_FRESHNESS.LIVE;
  }

  const tsValue = location.timestamp || location.device_timestamp;
  const timestampMs = tsValue ? new Date(tsValue).getTime() : NaN;
  if (Number.isNaN(timestampMs)) {
    return LOCATION_FRESHNESS.STALE;
  }

  const ageMinutes = (Date.now() - timestampMs) / 60000;
  if (ageMinutes <= 2) return LOCATION_FRESHNESS.LIVE;
  if (ageMinutes <= 15) return LOCATION_FRESHNESS.RECENT;
  return LOCATION_FRESHNESS.STALE;
}

export function formatRelativeTime(isoString) {
  if (!isoString) return 'Unknown';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Unknown';

  const diffSec = Math.round((Date.now() - date.getTime()) / 1000);
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function formatDateTime(isoString) {
  if (!isoString) return 'Not available';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Not available';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function normalizeLocation(raw) {
  if (!raw || raw.available === false) return null;
  const lat = raw.latitude ?? raw.lat;
  const lng = raw.longitude ?? raw.lng;
  const timestamp = raw.device_timestamp || raw.timestamp || raw.recorded_at || null;
  const normalized = {
    id: raw.id || `${timestamp || ''}_${lat}_${lng}`,
    latitude: typeof lat === 'number' ? lat : null,
    longitude: typeof lng === 'number' ? lng : null,
    accuracyMeters: typeof raw.accuracy_meters === 'number' ? raw.accuracy_meters : raw.accuracy ?? null,
    timestamp,
    serverReceivedAt: raw.server_received_at || null,
    source: raw.source || raw.location_source || 'GPS / Network',
    provenanceTrust: raw.provenance_trust || '',
    signatureVerified: Boolean(raw.signature_verified),
    addressLabel: raw.address_label || raw.address || '',
    is_live: Boolean(raw.is_live),
    is_stale: Boolean(raw.is_stale),
    freshness: raw.freshness || null,
  };
  normalized.freshness = evaluateLocationFreshness(normalized);
  return normalized;
}

export function normalizeDevice(raw) {
  if (!raw) return null;
  const lastLocation = raw.last_location || raw.lastLocation || null;
  return {
    deviceId: raw.device_id || raw.id,
    deviceName: raw.device_name || raw.display_name || raw.name || 'Unnamed Smartphone',
    platform: raw.platform || 'Android',
    model: raw.model || 'Smartphone',
    osVersion: raw.os_version || '',
    online: Boolean(raw.online ?? raw.status === 'online'),
    lastSeen: raw.last_seen_at || raw.last_seen || raw.lastSeen || null,
    enrolledAt: raw.enrolled_at || raw.created_at || null,
    protectionStatus: raw.lost_mode_enabled
      ? 'lost_mode'
      : raw.location_permitted === false
        ? 'limited'
        : raw.protection_status || 'protected',
    lostModeEnabled: Boolean(raw.lost_mode_enabled ?? raw.lostModeEnabled),
    lostModeMessage: raw.lost_mode_message || null,
    batteryLevel:
      typeof raw.battery_level === 'number' && raw.battery_permitted !== false
        ? raw.battery_level
        : null,
    batteryPermitted: raw.battery_permitted !== false,
    locationPermitted: raw.location_permitted !== false,
    lastLocation: lastLocation ? normalizeLocation(lastLocation) : null,
    bleBeaconId: raw.ble_beacon_id || raw.bleBeaconId || null,
    offlineSmsContactPhone: raw.offline_sms_contact_phone || raw.offlineSmsContactPhone || null,
    offlineSmsKeyword: raw.offline_sms_keyword || raw.offlineSmsKeyword || 'UMRN LOCATE',
    locatePending: Boolean(raw.locate_pending ?? raw.locatePending),
    pendingCommand: raw.pending_command || raw.pendingCommand || null,
    securityHistory: Array.isArray(raw.security_history) ? raw.security_history : [],
  };
}

export function normalizeSecurityEvent(raw) {
  if (!raw) return null;
  return {
    id: raw.id,
    deviceId: raw.device_id || null,
    type: raw.event_type || raw.type || 'ACCOUNT_SECURITY',
    severity: raw.severity || 'info',
    title: raw.title || 'Security Event',
    description: raw.description || raw.body || '',
    timestamp: raw.created_at || raw.timestamp || null,
    correlationId: raw.correlation_id || null,
  };
}
