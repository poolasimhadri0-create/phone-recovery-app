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

  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return PERMISSION_STATE.SERVICES_DISABLED;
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

function currentSiteHost() {
  if (typeof window !== 'undefined' && window.location?.host) {
    return window.location.host;
  }
  return 'this site';
}

export async function requestLocationPermissionExplicit() {
  try {
    if (typeof window !== 'undefined' && window.UmrnAndroidBridge?.requestNativePermissions) {
      window.UmrnAndroidBridge.requestNativePermissions();
    }
  } catch {
    // Ignore bridge errors outside Android app
  }

  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return {
      state: PERMISSION_STATE.SERVICES_DISABLED,
      coords: null,
      message: 'Location access requires HTTPS or localhost.',
    };
  }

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
      timeout: 6000,
      maximumAge: 60000,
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
      message: `Location access granted (±${Math.round(position.coords.accuracy || 0)}m accuracy).`,
    };
  } catch (err) {
    if (err?.code === 1) {
      const queried = await queryLocationPermissionState();
      const state =
        queried === PERMISSION_STATE.PERMANENTLY_DENIED
          ? PERMISSION_STATE.PERMANENTLY_DENIED
          : PERMISSION_STATE.DENIED;
      return {
        state,
        coords: null,
        message: `Location permission denied. Allow Location in browser site settings for ${currentSiteHost()} and retry.`,
      };
    }

    // Fallback for laptops/desktops without GPS hardware (Wi-Fi / network positioning)
    try {
      const fallbackPos = await getPositionOnce({
        enableHighAccuracy: false,
        timeout: 6000,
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
        message: `Location access granted via Wi-Fi/Network (±${Math.round(fallbackPos.coords.accuracy || 0)}m).`,
      };
    } catch (fallbackErr) {
      if (fallbackErr?.code === 1) {
        const queried = await queryLocationPermissionState();
        const state =
          queried === PERMISSION_STATE.PERMANENTLY_DENIED
            ? PERMISSION_STATE.PERMANENTLY_DENIED
            : PERMISSION_STATE.DENIED;
        return {
          state,
          coords: null,
          message: `Location permission denied. Allow Location in browser site settings for ${currentSiteHost()} and retry.`,
        };
      }

      // If browser permission itself IS granted, preserve GRANTED state even when desktop/OS sensor cannot resolve coords
      const currentState = await queryLocationPermissionState();
      if (currentState === PERMISSION_STATE.GRANTED) {
        return {
          state: PERMISSION_STATE.GRANTED,
          coords: null,
          permissionOnly: true,
          message:
            'Browser Location permission is granted, though coordinates could not be resolved right now (check OS Location Services if on Windows/macOS).',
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
  if (Notification.permission === 'denied') {
    return PERMISSION_STATE.PERMANENTLY_DENIED;
  }
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') return PERMISSION_STATE.GRANTED;
    if (result === 'denied') return PERMISSION_STATE.PERMANENTLY_DENIED;
    return PERMISSION_STATE.NOT_REQUESTED;
  } catch {
    return queryNotificationPermissionState();
  }
}

export function describePermissionBadge(kind, state) {
  switch (state) {
    case PERMISSION_STATE.GRANTED:
      return { text: 'Granted', tone: 'success' };
    case PERMISSION_STATE.DENIED:
      return { text: 'Denied', tone: 'warning' };
    case PERMISSION_STATE.PERMANENTLY_DENIED:
      return { text: 'Blocked in Settings', tone: 'danger' };
    case PERMISSION_STATE.SERVICES_DISABLED:
      return {
        text: kind === 'notifications' ? 'Not Supported' : 'Location Services Off',
        tone: 'danger',
      };
    default:
      return { text: 'Not Requested', tone: 'neutral' };
  }
}

export function getPermissionBlockedHint(kind) {
  const label = kind === 'notifications' ? 'Notifications' : 'Location';
  return `Blocked by browser. Click the site settings/tune icon next to ${currentSiteHost()}, set ${label} to Allow, then click again.`;
}

export function isPasskeySupported() {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined'
  );
}
