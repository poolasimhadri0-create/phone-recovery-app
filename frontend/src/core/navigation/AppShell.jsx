import { useEffect, useRef } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { envConfig } from '../config/env';
import { tokenManager } from '../api/tokenManager';
import { AppHeader, BottomNavigation } from '../components';
import {
  getLocallyEnrolledDeviceIds,
  removeLocalDevicePrivateKey,
} from '../crypto/deviceCrypto';
import {
  PERMISSION_STATE,
  queryLocationPermissionState,
  requestLocationPermissionExplicit,
} from '../permissions/permissionManager';
import { getDeviceRepository } from '../../data/repositories';
import { useAuth } from '../../features/auth/AuthContext';

export function ProtectedRoute({ children }) {
  const { isAuthenticated } = useAuth();
  const location = useLocation();

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  return children || <Outlet />;
}

export function GuestOnlyRoute({ children }) {
  const { isAuthenticated } = useAuth();

  if (isAuthenticated) {
    return <Navigate to="/home" replace />;
  }

  return children || <Outlet />;
}

export function AppShell({ title = 'Mobile Recovery', subtitle, showBack = false, rightAction, children }) {
  const location = useLocation();
  const ownedIdsCacheRef = useRef(null);

  useEffect(() => {
    let active = true;
    const sockets = [];
    const pingTimers = [];

    const resolveOwnedLocalIds = async () => {
      const localIds = getLocallyEnrolledDeviceIds();
      if (localIds.length === 0) return [];
      const repo = getDeviceRepository();
      if (ownedIdsCacheRef.current === null && typeof repo.listDevices === 'function') {
        const list = await repo.listDevices().catch(() => null);
        if (Array.isArray(list)) {
          ownedIdsCacheRef.current = new Set(list.map((d) => d.deviceId));
        }
      }
      if (ownedIdsCacheRef.current instanceof Set) {
        return localIds.filter((id) => ownedIdsCacheRef.current.has(id));
      }
      return localIds;
    };

    const uploadFreshLocationForIds = async (targetIds) => {
      if (!targetIds || targetIds.length === 0) return;
      const repo = getDeviceRepository();
      const locState = await queryLocationPermissionState().catch(() => PERMISSION_STATE.NOT_REQUESTED);
      if (locState !== PERMISSION_STATE.GRANTED) return;
      const res = await requestLocationPermissionExplicit().catch(() => null);
      if (res?.state === PERMISSION_STATE.GRANTED && res?.coords) {
        targetIds.forEach((id) => {
          repo.reportLocation(id, res.coords).catch(() => {});
        });
      }
    };

    const pingLocalDevices = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const targetIds = await resolveOwnedLocalIds();
      if (!active || targetIds.length === 0) return;
      const repo = getDeviceRepository();
      const validIds = [];
      await Promise.all(
        targetIds.map(async (id) => {
          try {
            await repo.sendHeartbeat(id);
            validIds.push(id);
          } catch (err) {
            if (err?.status === 404) {
              removeLocalDevicePrivateKey(id);
              ownedIdsCacheRef.current?.delete(id);
            } else if (err?.status === 403) {
              ownedIdsCacheRef.current?.delete(id);
            }
          }
        })
      );
      if (!active || validIds.length === 0) return;
      await uploadFreshLocationForIds(validIds);
    };

    const isTestMode = typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test';
    const startDelay = isTestMode ? 0 : 700;
    const initTimer = setTimeout(() => {
      if (!active) return;
      pingLocalDevices();
    }, startDelay);
    const intervalId = setInterval(pingLocalDevices, 45_000);

    // Maintain a live browser WebSocket command channel ONLY for devices owned by current user
    const token = tokenManager.getAccessToken();
    const wsTimer = !isTestMode && typeof WebSocket === 'function' && token
      ? setTimeout(() => {
          if (!active) return;
          resolveOwnedLocalIds().then((targetIds) => {
            if (!active || targetIds.length === 0) return;
            targetIds.forEach((deviceId) => {
              try {
                const wsUrl = `${envConfig.wsBaseUrl}/api/v1/devices/${encodeURIComponent(
                  deviceId
                )}/live-ws?token=${encodeURIComponent(token)}`;
                const ws = new WebSocket(wsUrl);
                sockets.push(ws);
                const pingId = setInterval(() => {
                  if (ws.readyState === WebSocket.OPEN) {
                    try {
                      ws.send(JSON.stringify({ type: 'ping' }));
                    } catch {
                      // Ignore WS send error
                    }
                  }
                }, 25_000);
                pingTimers.push(pingId);
                ws.onmessage = (event) => {
                  try {
                    const data = JSON.parse(event.data);
                    if (data?.action === 'LOCATE_NOW' || data?.action === 'LOST_MODE_ENABLED') {
                      uploadFreshLocationForIds([deviceId]);
                    }
                  } catch {
                    // Ignore malformed WS message
                  }
                };
              } catch {
                // Fallback to periodic heartbeat polling
              }
            });
          });
        }, 700)
      : null;

    return () => {
      active = false;
      clearTimeout(initTimer);
      if (wsTimer) clearTimeout(wsTimer);
      clearInterval(intervalId);
      pingTimers.forEach((id) => clearInterval(id));
      sockets.forEach((ws) => {
        try {
          ws.close();
        } catch {
          // Ignore close error
        }
      });
    };
  }, []);

  return (
    <div className="umrn-shell">
      <AppHeader title={title} subtitle={subtitle} showBack={showBack} rightAction={rightAction} />
      <main className="umrn-main">
        <div key={location.pathname} className="umrn-page-transition">
          {children}
        </div>
      </main>
      <BottomNavigation />
    </div>
  );
}
