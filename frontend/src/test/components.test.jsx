import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ConfirmationDialog,
  DeviceCard,
  EmptyState,
  ErrorState,
  LocationCard,
  OTPInput,
  PrimaryButton,
  ScrollReveal,
} from '../core/components';
import { LOCATION_FRESHNESS } from '../data/models/umrnModels';

describe('Reusable UI Components', () => {
  it('renders OTPInput and captures 6 digits', () => {
    const handleChange = vi.fn();
    render(<OTPInput value="" onChange={handleChange} />);
    const firstInput = screen.getByLabelText('OTP digit 1');
    fireEvent.change(firstInput, { target: { value: '123456' } });
    expect(handleChange).toHaveBeenCalledWith('123456');
  });

  it('renders DeviceCard without IMEI and triggers actions', () => {
    const onViewDetails = vi.fn();
    const onLocate = vi.fn();
    const device = {
      deviceId: 'UMRN-DEV-1001',
      deviceName: 'Pixel 9 Pro',
      platform: 'Android',
      model: 'Google Pixel 9 Pro',
      online: true,
      lastSeen: new Date().toISOString(),
      protectionStatus: 'protected',
      lostModeEnabled: false,
      batteryPermitted: false,
      batteryLevel: null,
      lastLocation: {
        latitude: 17.44,
        longitude: 78.37,
        timestamp: new Date().toISOString(),
        freshness: LOCATION_FRESHNESS.LIVE,
      },
    };

    render(<DeviceCard device={device} onViewDetails={onViewDetails} onLocate={onLocate} />);
    expect(screen.getByText('Pixel 9 Pro')).toBeInTheDocument();
    expect(screen.getByText('UMRN-DEV-1001')).toBeInTheDocument();
    expect(screen.queryByText(/IMEI/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /View Details/i }));
    expect(onViewDetails).toHaveBeenCalledWith('UMRN-DEV-1001');

    fireEvent.click(screen.getByRole('button', { name: /Locate/i }));
    expect(onLocate).toHaveBeenCalledWith('UMRN-DEV-1001');
  });

  it('distinguishes Last-Known Location from Live Location in LocationCard', () => {
    render(
      <LocationCard
        location={{
          latitude: 17.385,
          longitude: 78.4867,
          accuracyMeters: 42,
          timestamp: new Date(Date.now() - 3 * 3600_000).toISOString(),
          freshness: LOCATION_FRESHNESS.STALE,
          source: 'Cell + Wi-Fi',
        }}
      />
    );
    expect(screen.getAllByText(/Last-Known Location/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/STALE • LAST KNOWN/i)).toBeInTheDocument();
    expect(screen.getByText(/not a real-time live stream/i)).toBeInTheDocument();
  });

  it('renders EmptyState, ErrorState, and ConfirmationDialog', () => {
    const onRetry = vi.fn();
    const onConfirm = vi.fn();
    render(
      <>
        <EmptyState title="No devices" description="Enroll one now." />
        <ErrorState title="Network error" message="Failed request" onRetry={onRetry} />
        <ConfirmationDialog
          open
          title="Enable Lost Mode?"
          message="Locks your smartphone."
          onConfirm={onConfirm}
          onCancel={vi.fn()}
        />
      </>
    );

    expect(screen.getByText('No devices')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Try Again/i }));
    expect(onRetry).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Confirm/i }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it('renders ScrollReveal and spawns tactile touch ripple on PrimaryButton press', () => {
    render(
      <ScrollReveal delayMs={80}>
        <PrimaryButton>Scan Now</PrimaryButton>
      </ScrollReveal>
    );
    const btn = screen.getByRole('button', { name: /Scan Now/i });
    expect(btn).toBeInTheDocument();
    fireEvent.pointerDown(btn, { clientX: 20, clientY: 16 });
    expect(btn.querySelector('.umrn-ripple-ink')).not.toBeNull();
    expect(btn.querySelector('.umrn-ripple-burst')).not.toBeNull();
  });
});
