import { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { envConfig } from '../config/env';
import { tokenManager } from '../api/tokenManager';
import { AppHeader, BottomNavigation } from '../components';
import { getLocallyEnrolledDeviceIds } from '../crypto/deviceCrypto';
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

export function AppShell({ title = 'Mobile Recovery', subtitle, showBack = false, rightAction, children }) {
  useEffect(() => {
    const uploadFreshLocationForLocalDevices = async () => {
      const localIds = getLocallyEnrolledDeviceIds();
      if (localIds.length === 0) return;
      const repo = getDeviceRepository();
      const locState = await queryLocationPermissionState().catch(() => PERMISSION_STATE.NOT_REQUESTED);
      if (locState !== PERMISSION_STATE.GRANTED) return;
      const res = await requestLocationPermissionExplicit().catch(() => null);
      if (res?.state === PERMISSION_STATE.GRANTED && res?.coords) {
        localIds.forEach((id) => {
          repo.reportLocation(id, res.coords).catch(() => {});
        });
      }
    };

    const pingLocalDevices = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const localIds = getLocallyEnrolledDeviceIds();
      if (localIds.length === 0) return;
      const repo = getDeviceRepository();
      const hbResults = await Promise.all(
        localIds.map((id) => repo.sendHeartbeat(id).catch(() => null))
      );
      const hasPendingLocate = hbResults.some((hb) => Boolean(hb?.locate_pending || hb?.locatePending));
      if (hasPendingLocate) {
        await uploadFreshLocationForLocalDevices();
        return;
      }
      // When location permission is already explicitly granted, refresh coordinates periodically while app is open
      await uploadFreshLocationForLocalDevices();
    };

    pingLocalDevices();
    const intervalId = setInterval(pingLocalDevices, 45_000);

    // Maintain a live browser WebSocket command channel so LOCATE_NOW hits within 1-2s when UI is open
    const sockets = [];
    const pingTimers = [];
    const isTestMode = typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test';
    const token = tokenManager.getAccessToken();
    const localIds = getLocallyEnrolledDeviceIds();
    if (!isTestMode && typeof WebSocket === 'function' && token && localIds.length > 0) {
      localIds.forEach((deviceId) => {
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
                uploadFreshLocationForLocalDevices();
              }
            } catch {
              // Ignore malformed WS message
            }
          };
        } catch {
          // Fallback to periodic heartbeat polling
        }
      });
    }

    return () => {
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
      <main className="umrn-main">{children}</main>
      <BottomNavigation />
    </div>
  );
}
