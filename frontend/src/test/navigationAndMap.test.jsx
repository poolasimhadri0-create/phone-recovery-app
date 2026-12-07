import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { AppUpdateBanner, MapScreen } from '../core/components';
import { apiClient } from '../core/api/apiClient';
import { envConfig } from '../core/config/env';
import { ThemeProvider } from '../core/theme/ThemeContext';
import { AuthProvider } from '../features/auth/AuthContext';
import { PERMISSION_STATE } from '../core/permissions/permissionManager';
import { tokenManager } from '../core/api/tokenManager';
import { LOCATION_FRESHNESS } from '../data/models/umrnModels';
import * as repositories from '../data/repositories';

function renderWithRouter(initialRoute) {
  return render(
    <ThemeProvider>
      <AuthProvider>
        <MemoryRouter initialEntries={[initialRoute]}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

describe('Navigation & Map States', () => {
  it('renders Welcome to UMRN App intro before login and navigates to /login', () => {
    renderWithRouter('/welcome');
    expect(screen.getByRole('heading', { name: /Welcome to UMRN App/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Sign In to Your Account/i }));
    expect(screen.getByRole('heading', { name: /Sign In to UMRN/i })).toBeInTheDocument();
  });

  it('redirects unauthenticated users from protected routes to /login', () => {
    renderWithRouter('/home');
    expect(screen.getByRole('heading', { name: /Sign In to UMRN/i })).toBeInTheDocument();
  });

  it('renders 5-tab BottomNavigation when authenticated', () => {
    tokenManager.setSession({
      accessToken: 'test-token',
      user: { name: 'Tester', phone: '+919999999999' },
    });
    renderWithRouter('/devices');
    expect(screen.getByRole('navigation', { name: /Primary Bottom Navigation/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Home$/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^My Devices$/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Recover$/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^AI Assistant$/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Profile$/i })).toBeInTheDocument();
  });

  it('handles MapScreen permission denied, unavailable, and network error states without inventing coordinates', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <MapScreen location={null} deviceName="Pixel 9" permissionState={PERMISSION_STATE.DENIED} />
    );
    expect(screen.getByText(/Location permission denied/i)).toBeInTheDocument();

    rerender(<MapScreen location={null} deviceName="Pixel 9" permissionState={PERMISSION_STATE.GRANTED} onRetry={onRetry} />);
    expect(screen.getByText(/Location unavailable/i)).toBeInTheDocument();

    rerender(
      <MapScreen
        location={{
          latitude: 17.44,
          longitude: 78.37,
          timestamp: new Date().toISOString(),
          freshness: LOCATION_FRESHNESS.LIVE,
        }}
        networkError="Timeout"
        onRetry={onRetry}
      />
    );
    expect(screen.getByText(/Network error fetching location/i)).toBeInTheDocument();
  });

  it('renders interactive MapTiler Satellite and Streets view when VITE_MAPTILER_API_KEY is set', () => {
    vi.spyOn(envConfig, 'googleMapsApiKey', 'get').mockReturnValue('');
    vi.spyOn(envConfig, 'mapTilerApiKey', 'get').mockReturnValue('test-maptiler-key');

    render(
      <MapScreen
        location={{
          latitude: 17.4435,
          longitude: 78.3772,
          accuracyMeters: 12,
          timestamp: new Date().toISOString(),
          freshness: LOCATION_FRESHNESS.LIVE,
        }}
        deviceName="Pixel 9"
      />
    );

    const toggleBtn = screen.getByRole('button', { name: /Switch to Street map view/i });
    expect(toggleBtn).toHaveTextContent('Satellite');
    fireEvent.click(toggleBtn);
    expect(screen.getByRole('button', { name: /Switch to Satellite map view/i })).toHaveTextContent('Streets');
  });

  it('dispatches remote locate request and polls until Phone #1 live coordinates arrive', async () => {
    tokenManager.setSession({
      accessToken: 'recovery-token',
      user: { name: 'Tester', phone: '+919390691063' },
    });

    const initialLoc = {
      latitude: 12.91,
      longitude: 77.61,
      accuracyMeters: 45,
      timestamp: '2026-12-03T06:00:00Z',
      serverReceivedAt: '2026-12-03T06:00:01Z',
      freshness: LOCATION_FRESHNESS.STALE,
    };
    const updatedLoc = {
      latitude: 12.9716,
      longitude: 77.5946,
      accuracyMeters: 9,
      timestamp: '2026-12-03T07:40:00Z',
      serverReceivedAt: '2026-12-03T07:40:01Z',
      freshness: LOCATION_FRESHNESS.LIVE,
    };

    const requestRemoteLocate = vi.fn().mockResolvedValue({
      device_id: 'UMRN-DEV-REMOTE1',
      ping_dispatched: true,
      ws_targeted: 1,
      lastLocation: initialLoc,
      note: 'Live wake-up signal delivered to device channel; waiting for fresh GPS coordinates...',
    });
    const getLastLocation = vi
      .fn()
      .mockResolvedValueOnce(initialLoc)
      .mockResolvedValue(updatedLoc);
    const getDevice = vi.fn().mockResolvedValue({
      deviceId: 'UMRN-DEV-REMOTE1',
      deviceName: 'OPPO CPH2705',
      online: true,
      locationPermitted: true,
      lastSeen: updatedLoc.timestamp,
      lastLocation: updatedLoc,
    });

    const spy = vi.spyOn(repositories, 'getDeviceRepository').mockReturnValue({
      listDevices: vi.fn().mockResolvedValue([
        {
          deviceId: 'UMRN-DEV-REMOTE1',
          deviceName: 'OPPO CPH2705',
          online: false,
          locationPermitted: true,
          lastSeen: initialLoc.timestamp,
          lastLocation: initialLoc,
        },
      ]),
      getLastLocation,
      getDevice,
      requestRemoteLocate,
    });

    try {
      renderWithRouter('/recover');
      const locateBtn = await screen.findByRole('button', { name: /Locate My Phone/i });
      fireEvent.click(locateBtn);

      await waitFor(() => {
        expect(requestRemoteLocate).toHaveBeenCalledWith('UMRN-DEV-REMOTE1');
      });

      await waitFor(
        () => {
          expect(screen.getByText(/Live GPS location updated for "OPPO CPH2705"/i)).toBeInTheDocument();
        },
        { timeout: 5000 }
      );
    } finally {
      spy.mockRestore();
      tokenManager.clearSession();
    }
  });

  it('opens directly into redesigned Dashboard when authenticated or restored from Android bridge, until explicit logout', async () => {
    const originalBridge = window.UmrnAndroidBridge;
    window.UmrnAndroidBridge = {
      getSavedSessionJson: () =>
        JSON.stringify({
          accessToken: 'native-saved-jwt',
          refreshToken: 'native-refresh-jwt',
          phone: '+919390691063',
        }),
      syncSession: vi.fn(),
      clearSession: vi.fn(),
    };

    const devSpy = vi.spyOn(repositories, 'getDeviceRepository').mockReturnValue({
      listDevices: vi.fn().mockResolvedValue([
        {
          deviceId: 'UMRN-DEV-OPPO1',
          deviceName: 'OPPO CPH2705',
          model: 'OPPO CPH2705',
          online: true,
          locationPermitted: true,
          lastSeen: new Date().toISOString(),
          lastLocation: {
            latitude: 12.9716,
            longitude: 77.5946,
            timestamp: new Date().toISOString(),
            freshness: LOCATION_FRESHNESS.LIVE,
          },
        },
      ]),
    });
    const authSpy = vi.spyOn(repositories, 'getAuthRepository').mockReturnValue({
      getRecoveryCodesStatus: vi.fn().mockResolvedValue({ unused_count: 1 }),
    });
    const secSpy = vi.spyOn(repositories, 'getSecurityRepository').mockReturnValue({
      getSecurityEvents: vi.fn().mockResolvedValue([]),
    });

    try {
      tokenManager.clearSession();
      renderWithRouter('/login');

      expect(await screen.findByText(/1 Phone Live & Trackable/i)).toBeInTheDocument();
      expect(screen.getByText(/Switch-Off & Theft Shield/i)).toBeInTheDocument();
      expect(screen.getAllByText(/OPPO CPH2705/i).length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByRole('heading', { name: /Sign In to UMRN/i })).not.toBeInTheDocument();
    } finally {
      devSpy.mockRestore();
      authSpy.mockRestore();
      secSpy.mockRestore();
      window.UmrnAndroidBridge = originalBridge;
      tokenManager.clearSession();
    }

    renderWithRouter('/');
    await waitFor(
      () => {
        expect(screen.getByRole('heading', { name: /Welcome to UMRN App/i })).toBeInTheDocument();
      },
      { timeout: 1500 }
    );
  });

  it('displays Nearby Bluetooth Crowd Sighting on RecoverMapScreen when phone has no GPS report', async () => {
    tokenManager.setSession({
      accessToken: 'recovery-ble-token',
      user: { name: 'Tester', phone: '+919390691063' },
    });

    const spy = vi.spyOn(repositories, 'getDeviceRepository').mockReturnValue({
      listDevices: vi.fn().mockResolvedValue([
        {
          deviceId: 'UMRN-DEV-BLE1',
          deviceName: 'OPPO F29',
          online: false,
          locationPermitted: true,
          bleBeaconId: 'umrnble-0123456789abcdef00112233',
          lastSeen: '2026-12-04T06:00:00Z',
          lastLocation: null,
        },
      ]),
      getLastLocation: vi.fn().mockResolvedValue(null),
      getOfflineDiscoveryReports: vi.fn().mockResolvedValue([
        {
          id: 'ble-rep-1',
          approx_latitude: 12.9716,
          approx_longitude: 77.5946,
          is_verified_report: false,
          observed_at: new Date().toISOString(),
        },
      ]),
    });

    try {
      renderWithRouter('/recover');
      expect(await screen.findByText(/Bluetooth Crowd Sighting/i)).toBeInTheDocument();
      expect(screen.getAllByText(/12\.97160, 77\.59460/).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/Bluetooth Crowd Proximity/i).length).toBeGreaterThanOrEqual(1);
    } finally {
      spy.mockRestore();
      tokenManager.clearSession();
    }
  });

  it('configures Trusted Family Number for Offline SMS Locate on Dashboard', async () => {
    tokenManager.setSession({
      accessToken: 'sms-cfg-token',
      user: { name: 'Tester', phone: '+919390691063' },
    });

      const updateSmsLocateConfig = vi.fn().mockResolvedValue({
        deviceId: 'UMRN-DEV-SMS1',
        deviceName: 'OPPO F29',
        online: true,
        locationPermitted: true,
        offlineSmsContactPhone: '+919876543210',
        offlineSmsKeyword: 'LOCATE',
        lastSeen: new Date().toISOString(),
        lastLocation: null,
      });

      const devSpy = vi.spyOn(repositories, 'getDeviceRepository').mockReturnValue({
        listDevices: vi.fn().mockResolvedValue([
          {
            deviceId: 'UMRN-DEV-SMS1',
            deviceName: 'OPPO F29',
            online: true,
            locationPermitted: true,
            offlineSmsContactPhone: null,
            offlineSmsKeyword: 'LOCATE',
            lastSeen: new Date().toISOString(),
            lastLocation: null,
          },
        ]),
        updateSmsLocateConfig,
      });
      const authSpy = vi.spyOn(repositories, 'getAuthRepository').mockReturnValue({
        getRecoveryCodesStatus: vi.fn().mockResolvedValue({ unused_count: 1 }),
      });
      const secSpy = vi.spyOn(repositories, 'getSecurityRepository').mockReturnValue({
        getSecurityEvents: vi.fn().mockResolvedValue([]),
      });

      try {
        renderWithRouter('/home');
        const phoneInput = await screen.findByLabelText(/Trusted Family Phone Number/i);
        fireEvent.change(phoneInput, { target: { value: '+919876543210' } });
        const saveBtn = screen.getByRole('button', { name: /Save Trusted Number/i });
        fireEvent.click(saveBtn);

        await waitFor(() => {
          expect(updateSmsLocateConfig).toHaveBeenCalledWith('UMRN-DEV-SMS1', {
            trustedPhone: '+919876543210',
            keyword: 'LOCATE',
          });
        });

        expect(await screen.findByText(/SMS Ready \(\*\*\*3210\)/i)).toBeInTheDocument();
        expect(screen.getByText(/Offline SMS Locate active!/i)).toBeInTheDocument();
      } finally {
      devSpy.mockRestore();
      authSpy.mockRestore();
      secSpy.mockRestore();
      tokenManager.clearSession();
    }
  });

  it('surfaces Android SMS permission blocked warning and Open App Settings helper on Dashboard', async () => {
    tokenManager.setSession({
      accessToken: 'sms-diag-token',
      user: { name: 'Tester', phone: '+919390691063' },
    });

    const origBridge = window.UmrnAndroidBridge;
    const requestSmsPermissions = vi.fn();
    const testOfflineSmsNow = vi.fn().mockReturnValue('Testing SMS reply to +919876543210...');
    window.UmrnAndroidBridge = {
      getEnrolledDeviceId: () => 'UMRN-DEV-SMS2',
      setSmsLocateConfig: vi.fn(),
      requestSmsPermissions,
      openAppSettings: vi.fn(),
      testOfflineSmsNow,
      getSmsDiagnosticsJson: () =>
        JSON.stringify({
          receiveSmsGranted: false,
          sendSmsGranted: false,
          locationGranted: true,
          trustedPhone: '+919876543210',
          keyword: 'UMRN LOCATE',
          lastStatus: 'Blocked: SEND_SMS permission is not granted on this phone.',
        }),
    };

    const devSpy = vi.spyOn(repositories, 'getDeviceRepository').mockReturnValue({
      listDevices: vi.fn().mockResolvedValue([
        {
          deviceId: 'UMRN-DEV-SMS2',
          deviceName: 'OPPO CPH2705',
          online: true,
          locationPermitted: true,
          offlineSmsContactPhone: '+919876543210',
          offlineSmsKeyword: 'UMRN LOCATE',
          lastSeen: new Date().toISOString(),
          lastLocation: null,
        },
      ]),
      updateSmsLocateConfig: vi.fn().mockResolvedValue({
        deviceId: 'UMRN-DEV-SMS2',
        deviceName: 'OPPO CPH2705',
        offlineSmsContactPhone: '+919876543210',
        offlineSmsKeyword: 'UMRN LOCATE',
      }),
    });
    const authSpy = vi.spyOn(repositories, 'getAuthRepository').mockReturnValue({
      getRecoveryCodesStatus: vi.fn().mockResolvedValue({ unused_count: 1 }),
    });
    const secSpy = vi.spyOn(repositories, 'getSecurityRepository').mockReturnValue({
      getSecurityEvents: vi.fn().mockResolvedValue([]),
    });

    try {
      renderWithRouter('/home');
      expect(await screen.findByText(/SMS Permission Needed/i)).toBeInTheDocument();
      expect(screen.getByText(/Blocked: SEND_SMS permission is not granted/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Open App Settings/i })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Save Trusted Number/i }));
      await waitFor(() => {
        expect(requestSmsPermissions).toHaveBeenCalled();
      });
    } finally {
      window.UmrnAndroidBridge = origBridge;
      devSpy.mockRestore();
      authSpy.mockRestore();
      secSpy.mockRestore();
      tokenManager.clearSession();
    }
  });

  it('defaults MapScreen to live Google Map embed with Satellite/Streets toggle when no API key is set', () => {
    vi.spyOn(envConfig, 'googleMapsApiKey', 'get').mockReturnValue('');
    vi.spyOn(envConfig, 'mapTilerApiKey', 'get').mockReturnValue('');

    render(
      <MapScreen
        location={{
          latitude: 12.9162332,
          longitude: 77.6076577,
          accuracyMeters: 15,
          timestamp: new Date().toISOString(),
          freshness: LOCATION_FRESHNESS.LIVE,
        }}
        deviceName="OPPO CPH2705"
      />
    );

    const iframe = screen.getByTitle(/Google Maps live view for OPPO CPH2705/i);
    expect(iframe).toHaveAttribute(
      'src',
      expect.stringContaining('12.9162332,77.6076577')
    );
    expect(screen.getByRole('button', { name: 'Google Map' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Satellite' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Streets' })).toBeInTheDocument();
  });

  it('shows 1-tap in-app updater banner when Android APK is outdated and Up to date when current', async () => {
    const origBridge = window.UmrnAndroidBridge;
    const downloadAndInstallUpdate = vi.fn().mockReturnValue('Downloading latest Mobile Recovery APK...');
    const apiSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({
      latest_version_code: 4,
      latest_version_name: '1.0.4',
      apk_url: 'https://mobile-recovery.13.236.98.100.sslip.io/apk',
      release_notes: '1-tap in-app updater',
    });

    try {
      window.UmrnAndroidBridge = {
        getAppVersionJson: () => JSON.stringify({ versionCode: 3, versionName: '1.0.3' }),
        downloadAndInstallUpdate,
      };
      const { rerender } = render(<AppUpdateBanner />);
      expect(await screen.findByText(/App Update Available \(v1\.0\.4\)/i)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Update App Now \(v1\.0\.4\)/i }));
      expect(downloadAndInstallUpdate).toHaveBeenCalledWith('https://mobile-recovery.13.236.98.100.sslip.io/apk');

      window.UmrnAndroidBridge = {
        getAppVersionJson: () => JSON.stringify({ versionCode: 4, versionName: '1.0.4' }),
        downloadAndInstallUpdate,
      };
      rerender(<AppUpdateBanner key="current" showStatusWhenCurrent />);
      expect(await screen.findByText(/Mobile Recovery App \(v1\.0\.4\)/i)).toBeInTheDocument();
      expect(screen.getByText('Up to date')).toBeInTheDocument();
    } finally {
      window.UmrnAndroidBridge = origBridge;
      apiSpy.mockRestore();
    }
  });
});
