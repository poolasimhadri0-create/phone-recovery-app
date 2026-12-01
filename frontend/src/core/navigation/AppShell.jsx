import { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { AppHeader, BottomNavigation } from '../components';
import { getLocallyEnrolledDeviceIds } from '../crypto/deviceCrypto';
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

export function AppShell({ title = 'PHONE RECOVERY UMRN', subtitle, showBack = false, rightAction, children }) {
  useEffect(() => {
    const pingLocalDevices = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const localIds = getLocallyEnrolledDeviceIds();
      if (localIds.length === 0) return;
      const repo = getDeviceRepository();
      localIds.forEach((id) => {
        repo.sendHeartbeat(id).catch(() => {});
      });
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
