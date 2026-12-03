import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '../core/theme/ThemeContext';
import { AuthProvider } from '../features/auth/AuthContext';
import { RecoveryCodeSetupScreen } from '../features/auth/RecoveryCodeSetupScreen';
import { RegisterScreen } from '../features/auth/RegisterScreen';
import { EnrollDeviceScreen } from '../features/enrollment/EnrollDeviceScreen';
import { tokenManager } from '../core/api/tokenManager';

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

  it('renders EnrollDeviceScreen without requesting IMEI', () => {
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

    expect(screen.getByRole('heading', { name: /Device Information/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/IMEI/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Transparent Permission Setup/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Device Name/i).value.length).toBeGreaterThan(0);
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
});
