import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { tokenManager } from '../../core/api/tokenManager';
import { getAuthRepository } from '../../data/repositories';

const ONBOARDED_KEY = 'umrn_onboarding_completed';
const RECOVERY_CODES_SESSION_KEY = 'umrn_session_recovery_codes';

const AuthContext = createContext(null);

function readSessionRecoveryCodes() {
  try {
    const raw = sessionStorage.getItem(RECOVERY_CODES_SESSION_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function AuthProvider({ children }) {
  const [accessToken, setAccessToken] = useState(() => tokenManager.getAccessToken());
  const [user, setUser] = useState(() => tokenManager.getUserSession());
  const [onboarded, setOnboarded] = useState(() => {
    try {
      return localStorage.getItem(ONBOARDED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [pendingAuth, setPendingAuth] = useState(null);
  const [recoveryCodes, setRecoveryCodesState] = useState(() => readSessionRecoveryCodes());

  const setRecoveryCodes = (codes) => {
    const clean = Array.isArray(codes) ? codes : [];
    setRecoveryCodesState(clean);
    try {
      if (clean.length > 0) {
        sessionStorage.setItem(RECOVERY_CODES_SESSION_KEY, JSON.stringify(clean));
      } else {
        sessionStorage.removeItem(RECOVERY_CODES_SESSION_KEY);
      }
    } catch {
      // Ignore storage failures
    }
  };

  useEffect(() => {
    return tokenManager.subscribe(({ accessToken: nextToken, user: nextUser }) => {
      setAccessToken(nextToken || null);
      setUser(nextUser || null);
      if (!nextToken) {
        setRecoveryCodes([]);
      }
    });
  }, []);

  const completeOnboarding = () => {
    setOnboarded(true);
    try {
      localStorage.setItem(ONBOARDED_KEY, 'true');
    } catch {
      // Ignore storage failures
    }
  };

  const logout = async () => {
    await getAuthRepository().logout();
    setPendingAuth(null);
    setRecoveryCodes([]);
  };

  const value = useMemo(
    () => ({
      isAuthenticated: Boolean(accessToken),
      accessToken,
      user,
      onboarded,
      completeOnboarding,
      pendingAuth,
      setPendingAuth,
      recoveryCodes,
      setRecoveryCodes,
      logout,
    }),
    [accessToken, user, onboarded, pendingAuth, recoveryCodes]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
