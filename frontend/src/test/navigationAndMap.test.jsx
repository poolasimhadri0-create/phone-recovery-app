import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { MapScreen } from '../core/components';
import { envConfig } from '../core/config/env';
import { ThemeProvider } from '../core/theme/ThemeContext';
import { AuthProvider } from '../features/auth/AuthContext';
import { PERMISSION_STATE } from '../core/permissions/permissionManager';
import { tokenManager } from '../core/api/tokenManager';
import { LOCATION_FRESHNESS } from '../data/models/umrnModels';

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
});
