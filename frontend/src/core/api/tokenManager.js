const ACCESS_TOKEN_KEY = 'umrn_access_token';
const REFRESH_TOKEN_KEY = 'umrn_refresh_token';
const USER_SESSION_KEY = 'umrn_user_session';

const listeners = new Set();

function hydrateFromNativeBridgeIfNeeded() {
  if (typeof window === 'undefined' || !window.UmrnAndroidBridge?.getSavedSessionJson) {
    return null;
  }
  try {
    const raw = window.UmrnAndroidBridge.getSavedSessionJson();
    if (!raw || raw === '{}') return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.accessToken && !parsed?.refreshToken) return null;

    const currentAccess = localStorage.getItem(ACCESS_TOKEN_KEY);
    if (parsed.accessToken && parsed.accessToken !== currentAccess) {
      localStorage.setItem(ACCESS_TOKEN_KEY, parsed.accessToken);
    }
    if (parsed.refreshToken && parsed.refreshToken !== localStorage.getItem(REFRESH_TOKEN_KEY)) {
      localStorage.setItem(REFRESH_TOKEN_KEY, parsed.refreshToken);
    }
    if (parsed.phone && !localStorage.getItem(USER_SESSION_KEY)) {
      localStorage.setItem(
        USER_SESSION_KEY,
        JSON.stringify({ phone: parsed.phone, status: 'active' })
      );
    }
    return parsed;
  } catch {
    return null;
  }
}

export const tokenManager = {
  restoreFromNativeBridge() {
    return hydrateFromNativeBridgeIfNeeded();
  },

  getAccessToken() {
    try {
      hydrateFromNativeBridgeIfNeeded();
      return localStorage.getItem(ACCESS_TOKEN_KEY);
    } catch {
      return null;
    }
  },

  getRefreshToken() {
    try {
      hydrateFromNativeBridgeIfNeeded();
      return localStorage.getItem(REFRESH_TOKEN_KEY);
    } catch {
      return null;
    }
  },

  getUserSession() {
    try {
      let raw = localStorage.getItem(USER_SESSION_KEY);
      if (!raw) {
        hydrateFromNativeBridgeIfNeeded();
        raw = localStorage.getItem(USER_SESSION_KEY);
      }
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },

  setSession({ accessToken, refreshToken, user }) {
    try {
      if (accessToken) localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
      if (refreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
      if (user) localStorage.setItem(USER_SESSION_KEY, JSON.stringify(user));
    } catch {
      // Ignore storage failures
    }
    try {
      if (typeof window !== 'undefined' && window.UmrnAndroidBridge?.syncSession && accessToken) {
        window.UmrnAndroidBridge.syncSession(
          accessToken,
          refreshToken || '',
          user?.phone || user?.phone_e164 || ''
        );
      }
    } catch {
      // Ignore bridge errors outside Android app
    }
    listeners.forEach((cb) => cb({ accessToken, user }));
  },

  clearSession() {
    try {
      localStorage.removeItem(ACCESS_TOKEN_KEY);
      localStorage.removeItem(REFRESH_TOKEN_KEY);
      localStorage.removeItem(USER_SESSION_KEY);
      Object.keys(localStorage).forEach((k) => {
        if (k.startsWith('umrn_dash_cache_')) localStorage.removeItem(k);
      });
    } catch {
      // Ignore storage failures
    }
    try {
      if (typeof window !== 'undefined' && window.UmrnAndroidBridge?.clearSession) {
        window.UmrnAndroidBridge.clearSession();
      }
    } catch {
      // Ignore bridge errors outside Android app
    }
    listeners.forEach((cb) => cb({ accessToken: null, user: null }));
  },

  subscribe(callback) {
    listeners.add(callback);
    return () => listeners.delete(callback);
  },
};
