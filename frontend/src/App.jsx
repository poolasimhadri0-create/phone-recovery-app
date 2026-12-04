import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { GuestOnlyRoute, ProtectedRoute } from './core/navigation/AppShell';
import { ThemeProvider } from './core/theme/ThemeContext';
import { AuthProvider } from './features/auth/AuthContext';
import { LoginScreen } from './features/auth/LoginScreen';
import { HomeDashboardScreen } from './features/dashboard/HomeDashboardScreen';
import { MyDevicesScreen } from './features/devices/MyDevicesScreen';
import { SplashScreen } from './features/splash/SplashScreen';
import { WelcomeScreen } from './features/welcome/WelcomeScreen';

// Lazy-load secondary & heavy map/assistant routes so Splash + Dashboard boot fast
const OnboardingScreen = lazy(() =>
  import('./features/onboarding/OnboardingScreen').then((m) => ({ default: m.OnboardingScreen }))
);
const RegisterScreen = lazy(() =>
  import('./features/auth/RegisterScreen').then((m) => ({ default: m.RegisterScreen }))
);
const OtpVerifyScreen = lazy(() =>
  import('./features/auth/OtpVerifyScreen').then((m) => ({ default: m.OtpVerifyScreen }))
);
const RecoveryCodeSetupScreen = lazy(() =>
  import('./features/auth/RecoveryCodeSetupScreen').then((m) => ({ default: m.RecoveryCodeSetupScreen }))
);
const DeviceDetailsScreen = lazy(() =>
  import('./features/devices/DeviceDetailsScreen').then((m) => ({ default: m.DeviceDetailsScreen }))
);
const EnrollDeviceScreen = lazy(() =>
  import('./features/enrollment/EnrollDeviceScreen').then((m) => ({ default: m.EnrollDeviceScreen }))
);
const RecoverMapScreen = lazy(() =>
  import('./features/recovery/RecoverMapScreen').then((m) => ({ default: m.RecoverMapScreen }))
);
const LocationHistoryScreen = lazy(() =>
  import('./features/history/LocationHistoryScreen').then((m) => ({ default: m.LocationHistoryScreen }))
);
const AiAssistantScreen = lazy(() =>
  import('./features/assistant/AiAssistantScreen').then((m) => ({ default: m.AiAssistantScreen }))
);
const SecurityAlertsScreen = lazy(() =>
  import('./features/alerts/SecurityAlertsScreen').then((m) => ({ default: m.SecurityAlertsScreen }))
);
const ProfileSettingsScreen = lazy(() =>
  import('./features/profile/ProfileSettingsScreen').then((m) => ({ default: m.ProfileSettingsScreen }))
);

function RouteFallback() {
  return (
    <div className="umrn-main" style={{ paddingTop: 24 }}>
      <div className="umrn-skeleton" style={{ height: 140, borderRadius: 20, marginBottom: 14 }} />
      <div className="umrn-skeleton" style={{ height: 84, borderRadius: 16 }} />
    </div>
  );
}

export function AppRoutes() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
      <Route path="/" element={<SplashScreen />} />
      <Route element={<GuestOnlyRoute />}>
        <Route path="/welcome" element={<WelcomeScreen />} />
        <Route path="/onboarding" element={<OnboardingScreen />} />
        <Route path="/register" element={<RegisterScreen />} />
        <Route path="/login" element={<LoginScreen />} />
      </Route>
      <Route path="/verify-otp" element={<OtpVerifyScreen />} />

      <Route element={<ProtectedRoute />}>
        <Route path="/recovery-code" element={<RecoveryCodeSetupScreen />} />
        <Route path="/home" element={<HomeDashboardScreen />} />
        <Route path="/devices" element={<MyDevicesScreen />} />
        <Route path="/devices/:deviceId" element={<DeviceDetailsScreen />} />
        <Route path="/enroll" element={<EnrollDeviceScreen />} />
        <Route path="/recover" element={<RecoverMapScreen />} />
        <Route path="/history/:deviceId" element={<LocationHistoryScreen />} />
        <Route path="/assistant" element={<AiAssistantScreen />} />
        <Route path="/alerts" element={<SecurityAlertsScreen />} />
        <Route path="/profile" element={<ProfileSettingsScreen />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
