/**
 * Transparent Location & Notification Permission Manager.
 * Never collects location secretly; surfaces explicit state transitions.
 */

export const PERMISSION_STATE = {
  NOT_REQUESTED: 'not_requested',
  GRANTED: 'granted',
  DENIED: 'denied',
  PERMANENTLY_DENIED: 'permanently_denied',
  SERVICES_DISABLED: 'services_disabled',
};

export async function queryLocationPermissionState() {
  if (typeof navigator === 'undefined') {
    return PERMISSION_STATE.NOT_REQUESTED;
  }

  if (!('geolocation' in navigator)) {
    return PERMISSION_STATE.SERVICES_DISABLED;
  }

  if (navigator.permissions && navigator.permissions.query) {
    try {
      const status = await navigator.permissions.query({ name: 'geolocation' });
      if (status.state === 'granted') return PERMISSION_STATE.GRANTED;
      if (status.state === 'denied') return PERMISSION_STATE.PERMANENTLY_DENIED;
      return PERMISSION_STATE.NOT_REQUESTED;
    } catch {
      return PERMISSION_STATE.NOT_REQUESTED;
    }
  }

  return PERMISSION_STATE.NOT_REQUESTED;
}

function getPositionOnce(options) {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

export async function requestLocationPermissionExplicit() {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return {
      state: PERMISSION_STATE.SERVICES_DISABLED,
      coords: null,
      message: 'Geolocation API is not supported in this browser.',
    };
  }

  try {
    const position = await getPositionOnce({
      enableHighAccuracy: true,
      timeout: 5000,
      maximumAge: 30000,
    });
    return {
      state: PERMISSION_STATE.GRANTED,
      coords: {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy_meters: position.coords.accuracy,
        timestamp: new Date(position.timestamp).toISOString(),
        source: 'Browser Geolocation (High Accuracy)',
        is_live: true,
      },
    };
  } catch (err) {
    if (err?.code === 1) {
      return {
        state: PERMISSION_STATE.DENIED,
        coords: null,
        message: err.message || 'Location permission denied by browser.',
      };
    }

    // Fallback for laptops/desktops without GPS hardware (Wi-Fi / network positioning)
    try {
      const fallbackPos = await getPositionOnce({
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 120000,
      });
      return {
        state: PERMISSION_STATE.GRANTED,
        coords: {
          latitude: fallbackPos.coords.latitude,
          longitude: fallbackPos.coords.longitude,
          accuracy_meters: fallbackPos.coords.accuracy,
          timestamp: new Date(fallbackPos.timestamp).toISOString(),
          source: 'Browser Network / Wi-Fi Geolocation',
          is_live: true,
        },
      };
    } catch (fallbackErr) {
      if (fallbackErr?.code === 1) {
        return {
          state: PERMISSION_STATE.DENIED,
          coords: null,
          message: fallbackErr.message || 'Location permission denied.',
        };
      }
      return {
        state: PERMISSION_STATE.SERVICES_DISABLED,
        coords: null,
        message:
          fallbackErr?.message ||
          'OS Location Services are turned off or unavailable on this device.',
      };
    }
  }
}

export async function queryNotificationPermissionState() {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return PERMISSION_STATE.SERVICES_DISABLED;
  }
  if (Notification.permission === 'granted') return PERMISSION_STATE.GRANTED;
  if (Notification.permission === 'denied') return PERMISSION_STATE.PERMANENTLY_DENIED;
  return PERMISSION_STATE.NOT_REQUESTED;
}

export async function requestNotificationPermissionExplicit() {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return PERMISSION_STATE.SERVICES_DISABLED;
  }
  const result = await Notification.requestPermission();
  if (result === 'granted') return PERMISSION_STATE.GRANTED;
  if (result === 'denied') return PERMISSION_STATE.DENIED;
  return PERMISSION_STATE.NOT_REQUESTED;
}

export function isPasskeySupported() {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined'
  );
}
