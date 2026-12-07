import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { apiClient, ApiError } from '../core/api/apiClient';
import { tokenManager } from '../core/api/tokenManager';
import {
  describePermissionBadge,
  PERMISSION_STATE,
  queryLocationPermissionState,
  requestLocationPermissionExplicit,
} from '../core/permissions/permissionManager';
import { ThemeProvider } from '../core/theme/ThemeContext';
import { AuthProvider } from '../features/auth/AuthContext';
import { AiAssistantScreen } from '../features/assistant/AiAssistantScreen';
import { SecurityAlertsScreen } from '../features/alerts/SecurityAlertsScreen';
import { ChatBubble, handleTiltMove, handleTiltReset } from '../core/components';
import * as repositories from '../data/repositories';
import { normalizeDevice, normalizeLocation, normalizeSecurityEvent } from '../data/models/umrnModels';

describe('API Integration, Permissions & AI Assistant Chat', () => {
  it('normalizes exact FastAPI backend device, location, and security event payloads', () => {
    const dev = normalizeDevice({
      id: 'uuid-1',
      device_id: 'UMRN-DEV-ABCD1234',
      device_name: 'Pixel 9',
      online: true,
      last_seen_at: '2026-12-01T06:00:00Z',
      lost_mode_enabled: false,
      location_permitted: true,
      last_location: {
        device_id: 'UMRN-DEV-ABCD1234',
        latitude: 17.4435,
        longitude: 78.3772,
        accuracy_meters: 10,
        device_timestamp: '2026-12-01T06:00:00Z',
        server_received_at: '2026-12-01T06:00:01Z',
        source: 'GPS',
        freshness: 'LIVE',
        is_live: true,
        is_stale: false,
      },
    });
    expect(dev.deviceId).toBe('UMRN-DEV-ABCD1234');
    expect(dev.deviceName).toBe('Pixel 9');
    expect(dev.lastLocation.freshness).toBe('LIVE');
    expect(normalizeLocation({ available: false })).toBeNull();

    const evt = normalizeSecurityEvent({
      id: 'evt-1',
      event_type: 'LOST_MODE_EVENT',
      severity: 'critical',
      title: 'Lost Mode enabled',
      description: 'Locked',
      created_at: '2026-12-01T06:00:00Z',
    });
    expect(evt.type).toBe('LOST_MODE_EVENT');
    expect(evt.timestamp).toBe('2026-12-01T06:00:00Z');
  });
  it('attaches Bearer token via auth interceptor and handles HTTP errors', async () => {
    tokenManager.setSession({ accessToken: 'abc-jwt-token', user: { id: 'u1' } });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ devices: [] }),
    });

    const res = await apiClient.get('/api/v1/devices');
    expect(res).toEqual({ devices: [] });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/devices'),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer abc-jwt-token' }),
      })
    );

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 400,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ message: 'Bad request', code: 'BAD_INPUT' }),
    });

    await expect(apiClient.post('/api/v1/auth/register', {})).rejects.toBeInstanceOf(ApiError);
  });

  it('reports permission states transparently', async () => {
    const state = await queryLocationPermissionState();
    expect(Object.values(PERMISSION_STATE)).toContain(state);
    expect(describePermissionBadge('notifications', PERMISSION_STATE.SERVICES_DISABLED)).toEqual({
      text: 'Not Supported',
      tone: 'danger',
    });

    const origGeo = navigator.geolocation;
    const origPerm = navigator.permissions;
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (_ok, err) => err({ code: 2, message: 'Position unavailable' }),
      },
    });
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: {
        query: async () => ({ state: 'granted' }),
      },
    });
    try {
      const res = await requestLocationPermissionExplicit();
      expect(res.state).toBe(PERMISSION_STATE.GRANTED);
      expect(res.permissionOnly).toBe(true);
    } finally {
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: origGeo });
      Object.defineProperty(navigator, 'permissions', { configurable: true, value: origPerm });
    }
  });

  it('sends AI Assistant prompt to backend and shows retry on failure', async () => {
    tokenManager.setSession({ accessToken: 'chat-token', user: { name: 'User', phone: '+919876543210' } });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/api/v1/devices')) {
        return {
          ok: true,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({ devices: [] }),
        };
      }
      if (String(url).includes('/api/v1/assistant/chat')) {
        return {
          ok: false,
          status: 503,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({ message: 'Assistant service unreachable' }),
        };
      }
      return {
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({}),
      };
    });

    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={['/assistant']}>
            <AiAssistantScreen />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    const promptBtn = screen.getByRole('button', { name: 'Where is my lost phone?' });
    fireEvent.click(promptBtn);

    await waitFor(() => {
      expect(screen.getAllByText('Where is my lost phone?').length).toBeGreaterThanOrEqual(2);
      expect(screen.getByText(/Assistant service unreachable/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/assistant/chat'),
      expect.objectContaining({ method: 'POST' })
    );
    fetchMock.mockRestore();
  });

  it('refreshes expired JWT via single-flight /auth/refresh and retries concurrent 401 requests', async () => {
    tokenManager.setSession({
      accessToken: 'expired-access-token',
      refreshToken: 'valid-refresh-token',
      user: { id: 'u1', phone: '+919876543210' },
    });

    let refreshCount = 0;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).includes('/api/v1/auth/refresh')) {
        refreshCount += 1;
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            access_token: 'fresh-access-token',
            refresh_token: 'rotated-refresh-token',
            user: { id: 'u1', phone_e164: '+919876543210', status: 'active' },
          }),
        };
      }
      const authHeader = init?.headers?.Authorization || '';
      if (authHeader === 'Bearer expired-access-token') {
        return {
          ok: false,
          status: 401,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({ code: 'TOKEN_EXPIRED', message: 'Expired' }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ devices: [{ device_id: 'UMRN-DEV-1' }] }),
      };
    });

    try {
      const [res1, res2] = await Promise.all([
        apiClient.get('/api/v1/devices'),
        apiClient.get('/api/v1/devices'),
      ]);
      expect(refreshCount).toBe(1);
      expect(res1).toEqual({ devices: [{ device_id: 'UMRN-DEV-1' }] });
      expect(res2).toEqual({ devices: [{ device_id: 'UMRN-DEV-1' }] });
      expect(tokenManager.getAccessToken()).toBe('fresh-access-token');
      expect(tokenManager.getRefreshToken()).toBe('rotated-refresh-token');
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('renders clickable Google Maps link in ChatBubble, 3D tilt props, and Notification ON/OFF toggle', async () => {
    render(
      <ChatBubble
        message={{
          id: 'ai-1',
          role: 'assistant',
          status: 'sent',
          content: 'Em bhayapadaku — https://maps.google.com/?q=17.443500,78.377200',
        }}
      />
    );
    const link = screen.getByRole('link', { name: /maps\.google\.com/i });
    expect(link).toHaveAttribute('href', 'https://maps.google.com/?q=17.443500,78.377200');

    const fakeEl = document.createElement('div');
    fakeEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
    handleTiltMove({ currentTarget: fakeEl, clientX: 80, clientY: 20 }, 6);
    expect(fakeEl.style.getPropertyValue('--ry')).not.toBe('');
    handleTiltReset({ currentTarget: fakeEl });
    expect(fakeEl.style.getPropertyValue('--rx')).toBe('0deg');

    tokenManager.setSession({ accessToken: 'alerts-tok', user: { id: 'u1', phone: '+919999999999' } });
    const updateNotificationSettings = vi.fn().mockResolvedValue({ notificationsEnabled: false });
    const secSpy = vi.spyOn(repositories, 'getSecurityRepository').mockReturnValue({
      getSecurityEvents: vi.fn().mockResolvedValue([]),
      getNotificationSettings: vi.fn().mockResolvedValue({ notificationsEnabled: true }),
      updateNotificationSettings,
    });
    try {
      render(
        <ThemeProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={['/alerts']}>
              <SecurityAlertsScreen />
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );
      const sw = await screen.findByRole('switch');
      expect(sw).toHaveAttribute('aria-checked', 'true');
      fireEvent.click(sw);
      await waitFor(() => {
        expect(updateNotificationSettings).toHaveBeenCalledWith(false);
      });
      expect(await screen.findByText(/OFF \(Muted\)/i)).toBeInTheDocument();
    } finally {
      secSpy.mockRestore();
      tokenManager.clearSession();
    }
  });

  it('opens Human AI Voice Call screen, runs voice turn, and syncs transcript to chat', async () => {
    tokenManager.setSession({ accessToken: 'voice-tok', user: { id: 'u1', phone: '+919999999999' } });
    const devSpy = vi.spyOn(repositories, 'getDeviceRepository').mockReturnValue({
      listDevices: vi.fn().mockResolvedValue([
        { deviceId: 'DEV-VOICE-1', deviceName: 'OPPO Voice Phone', online: true },
      ]),
    });
    const createVoiceSession = vi.fn().mockResolvedValue({
      conversation_id: 'conv-voice-1',
      mode: 'indian_neural_call',
      voice: 'te-IN-ShrutiNeural',
      greeting_text: 'Hi! Nenu mee Mobile Recovery friend ni.',
      greeting_audio_base64: null,
    });
    const sendVoiceTurn = vi.fn().mockResolvedValue({
      conversation_id: 'conv-voice-1',
      reply: 'Live GPS ping pampinchanu — mee OPPO Voice Phone BTM Layout daggarlo undhi.',
      spoken_text: 'Live GPS ping pampinchanu.',
      voice_used: 'te-IN-ShrutiNeural',
      audio_base64: null,
      maps_url: 'https://maps.google.com/?q=12.916200,77.607600',
    });
    const astSpy = vi.spyOn(repositories, 'getAssistantRepository').mockReturnValue({
      sendMessage: vi.fn(),
      createVoiceSession,
      sendVoiceTurn,
      executeVoiceTool: vi.fn(),
    });

    try {
      render(
        <ThemeProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={['/assistant']}>
              <AiAssistantScreen />
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );

      fireEvent.click(await screen.findByRole('button', { name: /Call AI Partner/i }));
      expect(await screen.findByRole('dialog', { name: /Human AI Voice Call/i })).toBeInTheDocument();
      await waitFor(() => {
        expect(createVoiceSession).toHaveBeenCalledWith(
          expect.objectContaining({ deviceId: 'DEV-VOICE-1' })
        );
      });
      expect(await screen.findByText(/Nenu mee Mobile Recovery friend ni/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Ping Live GPS/i }));
      await waitFor(() => {
        expect(sendVoiceTurn).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'Na phone ping chey', deviceId: 'DEV-VOICE-1' })
        );
      });
      const matches = await screen.findAllByText(/BTM Layout daggarlo undhi/i);
      expect(matches.length).toBeGreaterThanOrEqual(2);

      fireEvent.click(screen.getByRole('button', { name: /End Voice Call/i }));
      expect(screen.queryByRole('dialog', { name: /Human AI Voice Call/i })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /maps\.google\.com/i })).toBeInTheDocument();
    } finally {
      devSpy.mockRestore();
      astSpy.mockRestore();
      tokenManager.clearSession();
    }
  });
});
