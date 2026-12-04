import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '../core/theme/ThemeContext';
import { AuthProvider } from '../features/auth/AuthContext';
import { AppShell } from '../core/navigation/AppShell';
import { RecoveryCodeSetupScreen } from '../features/auth/RecoveryCodeSetupScreen';
import { LoginScreen } from '../features/auth/LoginScreen';
import { RegisterScreen } from '../features/auth/RegisterScreen';
import { EnrollDeviceScreen } from '../features/enrollment/EnrollDeviceScreen';
import { HomeDashboardScreen } from '../features/dashboard/HomeDashboardScreen';
import { tokenManager } from '../core/api/tokenManager';
import * as repositories from '../data/repositories';

describe('Auth Registration & Zero-IMEI Enrollment', () => {
  it('validates mobile number on RegisterScreen', () => {
    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <RegisterScreen />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /Send OTP/i }));
    expect(screen.getByText(/Mobile number is required/i)).toBeInTheDocument();
  });

  it('renders EnrollDeviceScreen without requesting IMEI', async () => {
    tokenManager.setSession({ accessToken: 'test-token', user: { name: 'User', phone: '+919876543210' } });
    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <EnrollDeviceScreen />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    expect(await screen.findByRole('heading', { name: /Device Information/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/IMEI/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Transparent Permission Setup/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Device Name/i).value.length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getAllByText(/Not Asked|Not Supported|Denied|Allowed/i).length).toBeGreaterThan(0));
  });

  it('displays issued emergency recovery code on RecoveryCodeSetupScreen', () => {
    sessionStorage.setItem('umrn_session_recovery_codes', JSON.stringify(['UMRN-AB12-CD34', 'UMRN-EF56-GH78']));
    tokenManager.setSession({ accessToken: 'test-token', user: { name: 'User', phone: '+919876543210' } });
    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <RecoveryCodeSetupScreen />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    expect(screen.getByRole('heading', { name: /Save Your Recovery Code/i })).toBeInTheDocument();
    expect(screen.getByText('UMRN-AB12-CD34')).toBeInTheDocument();
    sessionStorage.removeItem('umrn_session_recovery_codes');
  });

  it('skips heartbeats for foreign-account device keys stored in localStorage', async () => {
    localStorage.setItem('umrn_dev_priv_jwk_UMRN-DEV-FOREIGN1', JSON.stringify({ kty: 'EC' }));
    localStorage.setItem('umrn_dev_priv_jwk_UMRN-DEV-OWNED1', JSON.stringify({ kty: 'EC' }));
    tokenManager.setSession({ accessToken: 'test-token', user: { name: 'User', phone: '+919876543210' } });

    const sendHeartbeat = vi.fn().mockResolvedValue({ deviceId: 'UMRN-DEV-OWNED1', online: true });
    const spy = vi.spyOn(repositories, 'getDeviceRepository').mockReturnValue({
      listDevices: vi.fn().mockResolvedValue([{ deviceId: 'UMRN-DEV-OWNED1' }]),
      sendHeartbeat,
    });

    try {
      render(
        <ThemeProvider>
          <AuthProvider>
            <MemoryRouter>
              <AppShell title="Test">Content</AppShell>
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );

      await waitFor(() => {
        expect(sendHeartbeat).toHaveBeenCalledWith('UMRN-DEV-OWNED1');
      });
      expect(sendHeartbeat).not.toHaveBeenCalledWith('UMRN-DEV-FOREIGN1');
    } finally {
      spy.mockRestore();
      localStorage.removeItem('umrn_dev_priv_jwk_UMRN-DEV-FOREIGN1');
      localStorage.removeItem('umrn_dev_priv_jwk_UMRN-DEV-OWNED1');
    }
  });

  it('allows setting a custom numeric code on Dashboard and logging in with it on LoginScreen', async () => {
    tokenManager.setSession({
      accessToken: 'dash-custom-code-token',
      user: { name: 'Tester', phone: '+919876543210' },
    });

    const setCustomRecoveryCode = vi.fn().mockResolvedValue({ codes: ['2580'] });
    const recoverAccount = vi.fn().mockResolvedValue({ access_token: 'ok' });

    const devSpy = vi.spyOn(repositories, 'getDeviceRepository').mockReturnValue({
      listDevices: vi.fn().mockResolvedValue([]),
    });
    const secSpy = vi.spyOn(repositories, 'getSecurityRepository').mockReturnValue({
      getSecurityEvents: vi.fn().mockResolvedValue([]),
    });
    const authSpy = vi.spyOn(repositories, 'getAuthRepository').mockReturnValue({
      getRecoveryCodesStatus: vi.fn().mockResolvedValue({ unused_count: 1 }),
      setCustomRecoveryCode,
      recoverAccount,
    });

    try {
      const { unmount } = render(
        <ThemeProvider>
          <AuthProvider>
            <MemoryRouter>
              <HomeDashboardScreen />
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );

      const input = await screen.findByLabelText(/Set Your Own Easy Code \/ Number/i);
      fireEvent.change(input, { target: { value: '2580' } });
      fireEvent.click(screen.getByRole('button', { name: /^Set Code$/i }));

      await waitFor(() => {
        expect(setCustomRecoveryCode).toHaveBeenCalledWith('2580');
      });
      expect(await screen.findByText(/Custom recovery code "2580" saved!/i)).toBeInTheDocument();
      unmount();

      tokenManager.clearSession();
      render(
        <ThemeProvider>
          <AuthProvider>
            <MemoryRouter>
              <LoginScreen />
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );

      fireEvent.click(screen.getByRole('button', { name: /Lost Phone Recovery/i }));
      fireEvent.change(screen.getByLabelText(/Registered Mobile Number/i), {
        target: { value: '9876543210' },
      });
      fireEvent.change(screen.getByLabelText(/Recovery Code or Custom PIN/i), {
        target: { value: '2580' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Verify & Recover Account/i }));

      await waitFor(() => {
        expect(recoverAccount).toHaveBeenCalledWith(
          expect.objectContaining({
            mobileNumber: '9876543210',
            recoveryCode: '2580',
            method: 'recovery_code',
          })
        );
      });
    } finally {
      devSpy.mockRestore();
      secSpy.mockRestore();
      authSpy.mockRestore();
      tokenManager.clearSession();
    }
  });
});
