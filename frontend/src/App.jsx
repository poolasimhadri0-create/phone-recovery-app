import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { GuestOnlyRoute, ProtectedRoute } from './core/navigation/AppShell';
import { ThemeProvider } from './core/theme/ThemeContext';
import { SecurityAlertsScreen } from './features/alerts/SecurityAlertsScreen';
import { AiAssistantScreen } from './features/assistant/AiAssistantScreen';
import { AuthProvider } from './features/auth/AuthContext';
import { LoginScreen } from './features/auth/LoginScreen';
import { OtpVerifyScreen } from './features/auth/OtpVerifyScreen';
import { RecoveryCodeSetupScreen } from './features/auth/RecoveryCodeSetupScreen';
import { RegisterScreen } from './features/auth/RegisterScreen';
import { HomeDashboardScreen } from './features/dashboard/HomeDashboardScreen';
import { DeviceDetailsScreen } from './features/devices/DeviceDetailsScreen';
import { MyDevicesScreen } from './features/devices/MyDevicesScreen';
import { EnrollDeviceScreen } from './features/enrollment/EnrollDeviceScreen';
import { LocationHistoryScreen } from './features/history/LocationHistoryScreen';
import { OnboardingScreen } from './features/onboarding/OnboardingScreen';
import { ProfileSettingsScreen } from './features/profile/ProfileSettingsScreen';
import { RecoverMapScreen } from './features/recovery/RecoverMapScreen';
import { SplashScreen } from './features/splash/SplashScreen';
import { WelcomeScreen } from './features/welcome/WelcomeScreen';

export function AppRoutes() {
  return (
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
