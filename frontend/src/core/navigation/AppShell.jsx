import { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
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
    const pingLocalDevices = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const localIds = getLocallyEnrolledDeviceIds();
      if (localIds.length === 0) return;
      const repo = getDeviceRepository();
      localIds.forEach((id) => {
        repo.sendHeartbeat(id).catch(() => {});
      });
      // When location permission is already explicitly granted, refresh coordinates periodically while app is open
      const locState = await queryLocationPermissionState().catch(() => PERMISSION_STATE.NOT_REQUESTED);
      if (locState === PERMISSION_STATE.GRANTED) {
        const res = await requestLocationPermissionExplicit().catch(() => null);
        if (res?.state === PERMISSION_STATE.GRANTED && res?.coords) {
          localIds.forEach((id) => {
            repo.reportLocation(id, res.coords).catch(() => {});
          });
        }
      }
    };

    pingLocalDevices();
    const intervalId = setInterval(pingLocalDevices, 60_000);
    return () => clearInterval(intervalId);
  }, []);

  return (
    <div className="umrn-shell">
      <AppHeader title={title} subtitle={subtitle} showBack={showBack} rightAction={rightAction} />
      <main className="umrn-main">{children}</main>
      <BottomNavigation />
    </div>
  );
}
