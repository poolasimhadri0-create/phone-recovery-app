import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  BatteryCharging,
  Bluetooth,
  Bot,
  Check,
  ChevronRight,
  Copy,
  Crosshair,
  KeyRound,
  Lock,
  MapPin,
  MessageSquare,
  Plus,
  Power,
  Radar,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  AppUpdateBanner,
  CardListSkeleton,
  EmptyState,
  ErrorState,
  NotificationCard,
  PrimaryButton,
  ScrollReveal,
  SecondaryButton,
  StatusBadge,
  TextInput,
  handleTiltMove,
  handleTiltReset,
  triggerTouchRipple,
} from '../../core/components';
import { AppShell } from '../../core/navigation/AppShell';
import { getLocallyEnrolledDeviceIds } from '../../core/crypto/deviceCrypto';
import {
  PERMISSION_STATE,
  requestLocationPermissionExplicit,
} from '../../core/permissions/permissionManager';
import { formatRelativeTime } from '../../data/models/umrnModels';
import { getAuthRepository, getDeviceRepository, getSecurityRepository } from '../../data/repositories';
import { useAuth } from '../auth/AuthContext';

const DASH_CACHE_PREFIX = 'umrn_dash_cache_v1_';

function readDashboardCache(phoneKey) {
  try {
    if (!phoneKey) return null;
    const raw = localStorage.getItem(`${DASH_CACHE_PREFIX}${phoneKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.devices)) return null;
    return {
      devices: parsed.devices,
      events: Array.isArray(parsed.events) ? parsed.events : [],
    };
  } catch {
    return null;
  }
}

function writeDashboardCache(phoneKey, devices, events) {
  try {
    if (!phoneKey) return;
    localStorage.setItem(
      `${DASH_CACHE_PREFIX}${phoneKey}`,
      JSON.stringify({ devices, events, savedAt: Date.now() })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function HomeDashboardScreen() {
  const navigate = useNavigate();
  const { user, recoveryCodes, setRecoveryCodes } = useAuth();
  const cacheKey = user?.phone || user?.phone_e164 || '';
  const initialCache = readDashboardCache(cacheKey);

  const [devices, setDevices] = useState(() => initialCache?.devices || []);
  const [events, setEvents] = useState(() => initialCache?.events || []);
  const [loading, setLoading] = useState(() => !initialCache);
  const [error, setError] = useState('');
  const [unusedCodesCount, setUnusedCodesCount] = useState(() => user?.unusedRecoveryCodesCount ?? null);
  const [codesBusy, setCodesBusy] = useState(false);
  const [codesError, setCodesError] = useState('');
  const [customCodeInput, setCustomCodeInput] = useState('');
  const [customCodeStatus, setCustomCodeStatus] = useState('');
  const [showAllCodes, setShowAllCodes] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [monitorBusy, setMonitorBusy] = useState(false);
  const [monitorNotice, setMonitorNotice] = useState('');
  const [showPowerOffGuide, setShowPowerOffGuide] = useState(false);
  const [smsDeviceId, setSmsDeviceId] = useState(() => initialCache?.devices?.[0]?.deviceId || '');
  const [smsTrustedPhone, setSmsTrustedPhone] = useState(
    () => initialCache?.devices?.[0]?.offlineSmsContactPhone || ''
  );
  const [smsKeyword, setSmsKeyword] = useState(
    () => initialCache?.devices?.[0]?.offlineSmsKeyword || 'LOCATE'
  );
  const [smsSaving, setSmsSaving] = useState(false);
  const [smsFeedback, setSmsFeedback] = useState({ type: '', text: '' });
  const [smsDiag, setSmsDiag] = useState(null);

  const refreshSmsDiagnostics = useCallback(() => {
    try {
      if (typeof window !== 'undefined' && window.UmrnAndroidBridge?.getSmsDiagnosticsJson) {
        const parsed = JSON.parse(window.UmrnAndroidBridge.getSmsDiagnosticsJson() || '{}');
        if (parsed && typeof parsed === 'object') {
          setSmsDiag(parsed);
          return parsed;
        }
      }
    } catch {
      // Ignore outside Android APK
    }
    setSmsDiag(null);
    return null;
  }, []);

  const loadDashboard = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading((prev) => (devices.length === 0 ? true : prev));
    }
    setError('');
    try {
      const [deviceList, securityEvents] = await Promise.all([
        getDeviceRepository().listDevices(),
        getSecurityRepository().getSecurityEvents().catch(() => []),
      ]);
      setDevices(deviceList);
      setEvents(securityEvents);
      writeDashboardCache(cacheKey, deviceList, securityEvents);
      if (deviceList.length > 0) {
        let androidId = '';
        try {
          androidId =
            typeof window !== 'undefined' && window.UmrnAndroidBridge?.getEnrolledDeviceId
              ? window.UmrnAndroidBridge.getEnrolledDeviceId()
              : '';
        } catch {
          androidId = '';
        }
        const localIdsList = getLocallyEnrolledDeviceIds();
        const preferred =
          (androidId ? deviceList.find((d) => d.deviceId === androidId) : null) ||
          deviceList.find((d) => localIdsList.includes(d.deviceId)) ||
          deviceList.find((d) => d.offlineSmsContactPhone) ||
          deviceList[0];
        setSmsDeviceId((prev) => {
          const target = deviceList.find((d) => d.deviceId === prev) || preferred;
          setSmsTrustedPhone(target.offlineSmsContactPhone || '');
          setSmsKeyword(target.offlineSmsKeyword || 'LOCATE');
          return target.deviceId;
        });
      }
      refreshSmsDiagnostics();
    } catch (err) {
      if (devices.length === 0) {
        setError(err?.message || 'Could not load your protection summary.');
      }
    } finally {
      setLoading(false);
    }
  }, [cacheKey, devices.length]);

  useEffect(() => {
    loadDashboard({ silent: Boolean(initialCache) });
    const onFocus = () => refreshSmsDiagnostics();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey]);

  useEffect(() => {
    if (recoveryCodes.length > 0) {
      setUnusedCodesCount(recoveryCodes.length);
      return;
    }
    let active = true;
    const isTestEnv = typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test';
    const timer = window.setTimeout(() => {
      getAuthRepository()
        .getRecoveryCodesStatus()
        .then(async (statusRes) => {
          if (!active) return;
          const count = Number(statusRes?.unused_count ?? 0);
          setUnusedCodesCount(count);
          if (count === 0) {
            setCodesBusy(true);
            try {
              const issued = await getAuthRepository().issueRecoveryCodes();
              if (active && issued?.codes?.length) {
                setRecoveryCodes(issued.codes);
                setUnusedCodesCount(issued.codes.length);
              }
            } catch (err) {
              if (active) setCodesError(err?.message || 'Unable to generate recovery code.');
            } finally {
              if (active) setCodesBusy(false);
            }
          }
        })
        .catch(() => {});
    }, isTestEnv ? 0 : 400);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [recoveryCodes.length, setRecoveryCodes]);

  const handleCopyCode = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleIssueCodes = async () => {
    setCodesError('');
    setCustomCodeStatus('');
    setCodesBusy(true);
    try {
      const res = await getAuthRepository().issueRecoveryCodes();
      const next = res?.codes || [];
      setRecoveryCodes(next);
      setUnusedCodesCount(next.length);
    } catch (err) {
      setCodesError(err?.message || 'Unable to generate recovery codes.');
    } finally {
      setCodesBusy(false);
    }
  };

  const handleSetCustomCode = async (e) => {
    e.preventDefault();
    const cleaned = customCodeInput.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (cleaned.replace(/-/g, '').length < 4) {
      setCodesError('Enter at least 4 numbers or letters (e.g. 2580 or RAVI24).');
      return;
    }
    setCodesError('');
    setCustomCodeStatus('');
    setCodesBusy(true);
    try {
      const res = await getAuthRepository().setCustomRecoveryCode(cleaned);
      const next = res?.codes?.length ? res.codes : [cleaned];
      setRecoveryCodes(next);
      setUnusedCodesCount(next.length);
      setCustomCodeInput('');
      setCustomCodeStatus(`Custom recovery code "${next[0]}" saved! Use it with your mobile number on any other phone.`);
    } catch (err) {
      setCodesError(err?.message || 'Unable to set custom recovery code.');
    } finally {
      setCodesBusy(false);
    }
  };

  const handleAutoProtectThisPhone = async () => {
    setMonitorBusy(true);
    setMonitorNotice('');
    try {
      const res = await requestLocationPermissionExplicit();
      if (res.state !== PERMISSION_STATE.GRANTED) {
        setMonitorNotice(res.message || 'Allow Location to start automatic 24/7 monitoring on this phone.');
        return;
      }
      const { device } = await getDeviceRepository().autoMonitorCurrentDevice({ locationRes: res });
      setMonitorNotice(`Live tracking active for ${device.deviceName}.`);
      await loadDashboard();
    } catch (err) {
      setMonitorNotice(err?.message || 'Could not start automatic phone monitoring.');
    } finally {
      setMonitorBusy(false);
    }
  };

  const handleSaveSmsLocate = async (e, clearOverride = false) => {
    if (e) e.preventDefault();
    const targetId = smsDeviceId || devices[0]?.deviceId;
    if (!targetId) return;
    setSmsSaving(true);
    setSmsFeedback({ type: '', text: '' });
    try {
      const updated = await getDeviceRepository().updateSmsLocateConfig(targetId, {
        trustedPhone: clearOverride ? '' : smsTrustedPhone,
        keyword: smsKeyword || 'LOCATE',
      });
      setDevices((prev) => prev.map((d) => (d.deviceId === updated.deviceId ? updated : d)));
      setSmsTrustedPhone(updated.offlineSmsContactPhone || '');
      setSmsKeyword(updated.offlineSmsKeyword || 'LOCATE');

      if (!clearOverride && updated.offlineSmsContactPhone) {
        const diag = refreshSmsDiagnostics();
        if (diag && (!diag.receiveSmsGranted || !diag.sendSmsGranted || !diag.locationGranted)) {
          try {
            window.UmrnAndroidBridge?.requestSmsPermissions?.();
          } catch {
            // Ignore
          }
          setSmsFeedback({
            type: 'warning',
            text: `Saved ${updated.offlineSmsContactPhone}! Now tap "Allow" on Android SMS & Location permission prompts (or open App Settings if greyed out).`,
          });
        } else {
          setSmsFeedback({
            type: 'success',
            text: `Offline SMS Locate active! Send normal SMS "${updated.offlineSmsKeyword}" (not RCS) from ${updated.offlineSmsContactPhone} to this phone's SIM.`,
          });
        }
      } else {
        refreshSmsDiagnostics();
        setSmsFeedback({
          type: 'success',
          text: updated.offlineSmsContactPhone
            ? `Offline SMS Locate active! Send "${updated.offlineSmsKeyword}" from ${updated.offlineSmsContactPhone} when Net & Bluetooth are OFF.`
            : 'Trusted Family Number cleared.',
        });
      }
    } catch (err) {
      setSmsFeedback({
        type: 'error',
        text: err?.message || 'Enter a valid 7 to 15 digit Trusted Family phone number.',
      });
    } finally {
      setSmsSaving(false);
    }
  };

  const localIds = getLocallyEnrolledDeviceIds();
  const isCurrentPhoneLinked = devices.some((d) => localIds.includes(d.deviceId));
  const onlineCount = devices.filter((d) => d.online).length;
  const offlineCount = devices.length - onlineCount;
  const lostModeCount = devices.filter((d) => d.lostModeEnabled).length;
  const latestLocationDevice = devices.find((d) => d.lastLocation?.timestamp) || devices[0];
  const primaryActionDevice = devices.find((d) => d.lostModeEnabled) || devices[0];

  const heroTitle =
    lostModeCount > 0
      ? `${lostModeCount} Device in Lost Mode`
      : onlineCount > 0
        ? `${onlineCount} Phone Live & Trackable`
        : devices.length > 0
          ? 'Recovery Radar Ready'
          : 'Protect Your First Phone';

  return (
    <AppShell
      title="Mobile Recovery"
      subtitle="Live Protection & Recovery Command"
      rightAction={
        <SecondaryButton size="sm" icon={Plus} onClick={() => navigate('/enroll')}>
          Add Phone
        </SecondaryButton>
      }
    >
      <div className="umrn-stack-md animate-fade-up">
        {/* Command Center Radar Hero */}
        <section
          className="umrn-dash-hero umrn-3d-card umrn-stack-md"
          aria-label="Protection Command Center"
          onPointerMove={(e) => handleTiltMove(e, 4)}
          onPointerLeave={handleTiltReset}
        >
          <div className="umrn-row-between umrn-wrap" style={{ gap: 12 }}>
            <div className="umrn-stack-sm" style={{ flex: '1 1 min(220px, 100%)', minWidth: 0 }}>
              <div>
                <span className="umrn-dash-hero__badge">
                  <span
                    className={
                      lostModeCount > 0 || onlineCount === 0
                        ? 'umrn-pulse-dot umrn-pulse-dot--warn'
                        : 'umrn-pulse-dot'
                    }
                    aria-hidden="true"
                  />
                  {lostModeCount > 0
                    ? 'Lost Mode Active'
                    : onlineCount > 0
                      ? '24/7 Live Shield Active'
                      : 'Standby Protection'}
                </span>
              </div>
              <h1 style={{ margin: '4px 0 0', fontSize: 'clamp(1.3rem, 3.6vw, 1.65rem)', fontWeight: 800, letterSpacing: '-0.02em' }}>
                {heroTitle}
              </h1>
              <p style={{ margin: 0, fontSize: '0.84rem', color: 'rgba(255,255,255,0.82)' }}>
                {user?.phone ? `Account ${user.phone} • ` : ''}
                {devices.length === 0
                  ? 'Tap below to link this phone with GPS protection.'
                  : `${devices.length} phone${devices.length === 1 ? '' : 's'} linked • ${onlineCount} online right now`}
              </p>
            </div>

            <div className="umrn-dash-radar umrn-radar-3d-stage" aria-hidden="true">
              <span className="umrn-radar-orbit umrn-radar-orbit--a" />
              <span className="umrn-radar-orbit umrn-radar-orbit--b" />
              <Radar size={28} />
            </div>
          </div>

          <div className="umrn-row umrn-wrap" style={{ gap: 10 }}>
            <PrimaryButton
              icon={Crosshair}
              onClick={() =>
                navigate(primaryActionDevice ? `/recover?deviceId=${primaryActionDevice.deviceId}` : '/recover')
              }
              style={{
                background: '#ffffff',
                color: '#0a3376',
                boxShadow: '0 8px 20px rgba(0,0,0,0.22)',
                flex: '1 1 min(170px, 100%)',
                minWidth: 0,
              }}
            >
              Locate My Phone
            </PrimaryButton>

            {!isCurrentPhoneLinked ? (
              <SecondaryButton
                icon={Smartphone}
                loading={monitorBusy}
                onClick={handleAutoProtectThisPhone}
                style={{
                  background: 'rgba(255,255,255,0.18)',
                  color: '#ffffff',
                  borderColor: 'rgba(255,255,255,0.38)',
                  flex: '1 1 min(190px, 100%)',
                  minWidth: 0,
                }}
              >
                Turn On Location & Monitor
              </SecondaryButton>
            ) : (
              <SecondaryButton
                icon={Bot}
                onClick={() => navigate('/assistant')}
                style={{
                  background: 'rgba(255,255,255,0.14)',
                  color: '#ffffff',
                  borderColor: 'rgba(255,255,255,0.28)',
                }}
              >
                AI Recovery Help
              </SecondaryButton>
            )}
          </div>

          {monitorNotice && (
            <div
              role="status"
              style={{
                padding: '8px 12px',
                borderRadius: 'var(--radius-md)',
                background: 'rgba(255,255,255,0.14)',
                fontSize: '0.82rem',
                color: '#ffffff',
              }}
            >
              {monitorNotice}
            </div>
          )}
        </section>

        {loading ? (
          <CardListSkeleton count={3} />
        ) : error ? (
          <ErrorState title="Dashboard unavailable" message={error} onRetry={loadDashboard} />
        ) : (
          <>
            {/* 4-Up Telemetry Bento Grid */}
            <ScrollReveal delayMs={0}>
            <section className="umrn-dash-kpis" aria-label="Device status metrics">
              <div
                className="umrn-dash-kpi umrn-3d-card"
                onPointerMove={(e) => handleTiltMove(e, 6)}
                onPointerLeave={handleTiltReset}
              >
                <div className="umrn-dash-kpi__icon" style={{ background: 'var(--color-primary-soft)', color: 'var(--color-primary)' }}>
                  <Smartphone size={18} />
                </div>
                <div className="umrn-dash-kpi__val">{devices.length}</div>
                <div className="umrn-dash-kpi__label">Enrolled Phones</div>
              </div>

              <div
                className="umrn-dash-kpi umrn-3d-card"
                onPointerMove={(e) => handleTiltMove(e, 6)}
                onPointerLeave={handleTiltReset}
              >
                <div className="umrn-dash-kpi__icon" style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}>
                  <Wifi size={18} />
                </div>
                <div className="umrn-dash-kpi__val" style={{ color: 'var(--status-success)' }}>
                  {onlineCount}
                </div>
                <div className="umrn-dash-kpi__label">Online Now</div>
              </div>

              <div
                className="umrn-dash-kpi umrn-3d-card"
                onPointerMove={(e) => handleTiltMove(e, 6)}
                onPointerLeave={handleTiltReset}
              >
                <div className="umrn-dash-kpi__icon" style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}>
                  <WifiOff size={18} />
                </div>
                <div className="umrn-dash-kpi__val">{offlineCount}</div>
                <div className="umrn-dash-kpi__label">Offline</div>
              </div>

              <div
                className="umrn-dash-kpi umrn-3d-card"
                onPointerMove={(e) => handleTiltMove(e, 6)}
                onPointerLeave={handleTiltReset}
              >
                <div className="umrn-dash-kpi__icon" style={{ background: 'var(--color-accent-soft)', color: 'var(--color-accent)' }}>
                  <Activity size={18} />
                </div>
                <div className="umrn-dash-kpi__val" style={{ fontSize: '1.05rem', paddingTop: 4 }}>
                  {latestLocationDevice?.lastLocation?.timestamp
                    ? formatRelativeTime(latestLocationDevice.lastLocation.timestamp)
                    : 'No signal'}
                </div>
                <div className="umrn-dash-kpi__label">Last GPS Signal</div>
              </div>
            </section>
            </ScrollReveal>

            {/* In-App APK Update Prompt (visible inside Android app when newer APK is published) */}
            <AppUpdateBanner />

            {/* Quick Track Protected Phones */}
            <ScrollReveal delayMs={35}>
            <section className="umrn-stack-sm" aria-label="Your Protected Phones">
              <div className="umrn-section-header" style={{ marginBottom: 0 }}>
                <h2 className="umrn-section-title">Your Protected Phones</h2>
                <SecondaryButton size="sm" onClick={() => navigate('/devices')}>
                  Manage All
                </SecondaryButton>
              </div>

              {devices.length === 0 ? (
                <EmptyState
                  icon={ShieldAlert}
                  title="No smartphones enrolled yet"
                  description="Tap Turn On Location & Monitor above or enroll a device so UMRN can track it anytime."
                  actionLabel="Enroll Smartphone"
                  onAction={() => navigate('/enroll')}
                />
              ) : (
                <div className="umrn-stack-sm">
                  {devices.slice(0, 4).map((device) => (
                    <div
                      key={device.deviceId}
                      className="umrn-dash-device-row"
                      onPointerDown={triggerTouchRipple}
                    >
                      <div className="umrn-row" style={{ gap: 12, flex: '1 1 min(200px, 100%)', minWidth: 0 }}>
                        <div className="umrn-device-card__icon" aria-hidden="true">
                          <Smartphone size={20} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="umrn-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: '0.95rem' }}>{device.deviceName}</strong>
                            <StatusBadge
                              label={device.online ? 'Online' : 'Offline'}
                              tone={device.online ? 'online' : 'offline'}
                            />
                            {device.lostModeEnabled && (
                              <StatusBadge label="Lost Mode" tone="lost_mode" showDot={false} />
                            )}
                          </div>
                          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 2 }}>
                            {device.lastLocation?.addressLabel && (
                              <div style={{ color: 'var(--text-secondary)', fontWeight: 600, marginBottom: 2 }}>
                                📍 {device.lastLocation.addressLabel}
                              </div>
                            )}
                            {device.lastLocation?.timestamp
                              ? `GPS ${formatRelativeTime(device.lastLocation.timestamp)}`
                              : `Last seen ${formatRelativeTime(device.lastSeen)}`}
                            {device.model && device.model.toLowerCase() !== device.deviceName.toLowerCase()
                              ? ` • ${device.model}`
                              : ''}
                          </div>
                        </div>
                      </div>

                      <div className="umrn-row" style={{ gap: 8 }}>
                        <SecondaryButton
                          size="sm"
                          icon={MapPin}
                          onClick={() => navigate(`/recover?deviceId=${device.deviceId}`)}
                        >
                          Track
                        </SecondaryButton>
                        <SecondaryButton
                          size="sm"
                          onClick={() => navigate(`/devices/${device.deviceId}`)}
                        >
                          Details
                        </SecondaryButton>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
            </ScrollReveal>

            {/* Switch-Off & Anti-Theft Shield */}
            <ScrollReveal delayMs={65}>
            <section className="umrn-dash-shield umrn-stack-sm" aria-label="Switch-Off & Anti-Theft Protection">
              <div className="umrn-row-between umrn-wrap">
                <div className="umrn-row" style={{ gap: 8 }}>
                  <Power size={18} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
                  <h2 className="umrn-section-title">Switch-Off & Theft Shield</h2>
                </div>
                <StatusBadge label="APK Guard Ready" tone="success" showDot={false} />
              </div>

              <div className="umrn-grid-2">
                <div className="umrn-shield-chip">
                  <BatteryCharging size={16} style={{ color: 'var(--status-warning)', flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <div style={{ fontWeight: 700 }}>Low-Battery & Shutdown Ping</div>
                    <div style={{ color: 'var(--text-secondary)', fontSize: '0.75rem' }}>
                      Captures emergency last GPS at &lt;10% battery &amp; during power-off.
                    </div>
                  </div>
                </div>

                <div className="umrn-shield-chip">
                  <Wifi size={16} style={{ color: 'var(--status-success)', flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <div style={{ fontWeight: 700 }}>Auto-Upload on Power On</div>
                    <div style={{ color: 'var(--text-secondary)', fontSize: '0.75rem' }}>
                      Restarts tracking automatically on reboot or whenever network/SIM reconnects.
                    </div>
                  </div>
                </div>

                <div className="umrn-shield-chip" style={{ gridColumn: '1 / -1' }}>
                  <Bluetooth size={16} style={{ color: 'var(--color-primary)', flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <div style={{ fontWeight: 700 }}>Bluetooth Crowd Discovery (Net Off Backup)</div>
                    <div style={{ color: 'var(--text-secondary)', fontSize: '0.75rem' }}>
                      Broadcasts an encrypted 12-byte BLE beacon when Bluetooth is ON so nearby Mobile Recovery phones can spot and report your offline phone.
                    </div>
                  </div>
                </div>
              </div>

              <div className="umrn-row-between umrn-wrap" style={{ gap: 8, paddingTop: 2 }}>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Stop thieves from turning off your locked phone without your PIN.
                </span>
                <SecondaryButton
                  size="sm"
                  icon={Lock}
                  onClick={() => setShowPowerOffGuide((v) => !v)}
                >
                  {showPowerOffGuide ? 'Hide Phone Setting Tip' : 'Block Power-Off When Locked'}
                </SecondaryButton>
              </div>

              {showPowerOffGuide && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--status-info-bg)',
                    border: '1px solid var(--status-info-border)',
                    color: 'var(--text-primary)',
                    fontSize: '0.8rem',
                  }}
                >
                  <strong>Recommended Phone Settings (Android):</strong>
                  <div style={{ marginTop: 4, color: 'var(--text-secondary)' }}>
                    1. Open <strong>Settings → Password &amp; Security (or Security) → Require password to power off</strong> (turn ON).
                    <br />
                    2. Enable Google <strong>Find My Device → Find your offline devices</strong> so powered-off Bluetooth network helps too.
                  </div>
                </div>
              )}
            </section>
            </ScrollReveal>

            {/* Offline SMS Locate Card (Works when Data, Wi-Fi & Bluetooth are OFF) */}
            {devices.length > 0 && (
              <ScrollReveal delayMs={90}>
              <section className="umrn-card umrn-stack-sm" aria-label="Offline SMS Locate Setup">
                <div className="umrn-row-between umrn-wrap" style={{ gap: 8 }}>
                  <div className="umrn-row" style={{ gap: 8 }}>
                    <MessageSquare size={18} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
                    <div>
                        <h2 className="umrn-section-title" style={{ margin: 0 }}>
                          SMS &amp; RCS Locate (Sim Active / Net Off Backup)
                        </h2>
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                          Send <strong>LOCATE</strong> (any locate message, plain SMS or RCS) from your Trusted Family Number to receive your exact Google Maps location link automatically.
                        </div>
                    </div>
                  </div>
                  {(() => {
                    const selectedSmsDev = devices.find((d) => d.deviceId === smsDeviceId) || devices[0];
                    const activePhone = selectedSmsDev?.offlineSmsContactPhone;
                    return (
                      <StatusBadge
                        label={activePhone ? `SMS Ready (***${activePhone.slice(-4)})` : 'Setup Needed'}
                        tone={activePhone ? 'success' : 'warning'}
                        showDot={false}
                      />
                    );
                  })()}
                </div>

                <form onSubmit={handleSaveSmsLocate} className="umrn-stack-sm">
                  <div className="umrn-grid-2">
                    {devices.length > 1 && (
                      <div className="umrn-field" style={{ gridColumn: '1 / -1' }}>
                        <label htmlFor="sms-locate-device" className="umrn-field__label">
                          Protected Phone
                        </label>
                        <select
                          id="sms-locate-device"
                          aria-label="Protected Phone for Offline SMS Locate"
                          className="umrn-field__control"
                          style={{ width: '100%' }}
                          value={smsDeviceId || devices[0]?.deviceId || ''}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            setSmsDeviceId(nextId);
                            const nextDev = devices.find((d) => d.deviceId === nextId);
                            setSmsTrustedPhone(nextDev?.offlineSmsContactPhone || '');
                            setSmsKeyword(nextDev?.offlineSmsKeyword || 'LOCATE');
                            setSmsFeedback({ type: '', text: '' });
                          }}
                        >
                          {devices.map((d) => (
                            <option key={d.deviceId} value={d.deviceId}>
                              {d.deviceName}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <TextInput
                      label="Trusted Family Phone Number"
                      type="tel"
                      inputMode="tel"
                      placeholder="+919876543210"
                      value={smsTrustedPhone}
                      onChange={(e) => setSmsTrustedPhone(e.target.value)}
                    />

                    <TextInput
                      label="Secret Locate Keyword"
                      type="text"
                      placeholder="LOCATE"
                      value={smsKeyword}
                      onChange={(e) => setSmsKeyword(e.target.value.toUpperCase())}
                    />
                  </div>

                  <div className="umrn-row umrn-wrap" style={{ gap: 8 }}>
                    <PrimaryButton type="submit" size="sm" loading={smsSaving}>
                      Save Trusted Number
                    </PrimaryButton>
                    {smsTrustedPhone && (
                      <SecondaryButton
                        size="sm"
                        disabled={smsSaving}
                        onClick={() => handleSaveSmsLocate(null, true)}
                      >
                        Disable SMS Reply
                      </SecondaryButton>
                    )}
                    {smsDiag && (!smsDiag.receiveSmsGranted || !smsDiag.sendSmsGranted || !smsDiag.locationGranted) && (
                      <>
                        <SecondaryButton
                          type="button"
                          size="sm"
                          onClick={() => {
                            try {
                              window.UmrnAndroidBridge?.requestSmsPermissions?.();
                              setTimeout(refreshSmsDiagnostics, 1200);
                            } catch {
                              // Ignore
                            }
                          }}
                        >
                          Allow SMS &amp; GPS Permission
                        </SecondaryButton>
                        <SecondaryButton
                          type="button"
                          size="sm"
                          onClick={() => {
                            try {
                              window.UmrnAndroidBridge?.openAppSettings?.();
                            } catch {
                              // Ignore
                            }
                          }}
                        >
                          Open App Settings
                        </SecondaryButton>
                      </>
                    )}
                    {smsDiag && !smsDiag.rcsListenerGranted && (
                      <SecondaryButton
                        type="button"
                        size="sm"
                        onClick={() => {
                          try {
                            window.UmrnAndroidBridge?.openRcsNotificationSettings?.();
                          } catch {
                            // Ignore
                          }
                        }}
                      >
                        Enable RCS Msg Access
                      </SecondaryButton>
                    )}
                    {smsDiag && smsDiag.trustedPhone && smsDiag.sendSmsGranted && (
                      <SecondaryButton
                        type="button"
                        size="sm"
                        onClick={() => {
                          try {
                            const statusMsg = window.UmrnAndroidBridge?.testOfflineSmsNow?.();
                            if (statusMsg) {
                              setSmsFeedback({ type: 'success', text: statusMsg });
                            }
                            setTimeout(refreshSmsDiagnostics, 1500);
                            setTimeout(refreshSmsDiagnostics, 5000);
                            setTimeout(refreshSmsDiagnostics, 10000);
                          } catch {
                            // Ignore
                          }
                        }}
                      >
                        Test SMS Reply Now
                      </SecondaryButton>
                    )}
                  </div>

                  {smsDiag && (
                    <div
                      style={{
                        fontSize: '0.76rem',
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-surface-subtle)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-secondary)',
                        display: 'grid',
                        gap: 4,
                      }}
                    >
                      <div className="umrn-row umrn-wrap" style={{ gap: 6 }}>
                        <StatusBadge
                          label={smsDiag.receiveSmsGranted && smsDiag.sendSmsGranted ? 'SMS: Ready' : 'SMS Permission Needed'}
                          tone={smsDiag.receiveSmsGranted && smsDiag.sendSmsGranted ? 'success' : 'danger'}
                          showDot={false}
                        />
                        <StatusBadge
                          label={smsDiag.locationGranted ? 'Location: Ready' : 'Location Permission Needed'}
                          tone={smsDiag.locationGranted ? 'success' : 'danger'}
                          showDot={false}
                        />
                        <StatusBadge
                          label={smsDiag.rcsListenerGranted ? 'RCS Chat: Ready' : 'RCS Chat: Optional'}
                          tone={smsDiag.rcsListenerGranted ? 'success' : 'neutral'}
                          showDot={false}
                        />
                        <StatusBadge
                          label={smsDiag.trustedPhone ? `Synced: ${smsDiag.trustedPhone}` : 'Tap Save to Sync'}
                          tone={smsDiag.trustedPhone ? 'info' : 'warning'}
                          showDot={false}
                        />
                      </div>
                      {(!smsDiag.receiveSmsGranted || !smsDiag.sendSmsGranted) && (
                        <div style={{ color: 'var(--status-warning)', fontWeight: 500 }}>
                          Android 13/14/15 tip: If SMS permission is blocked/greyed out, tap <strong>Open App Settings → ⋮ (top right) → Allow restricted settings</strong>, then allow <strong>SMS</strong> &amp; <strong>Location (All the time)</strong>.
                        </div>
                      )}
                      {smsDiag.lastStatus && (
                        <div>
                          <strong>Last SMS Activity:</strong> {smsDiag.lastStatus}
                        </div>
                      )}
                    </div>
                  )}

                  {smsFeedback.text && (
                    <div
                      role={smsFeedback.type === 'error' ? 'alert' : 'status'}
                      style={{
                        fontSize: '0.8rem',
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        background:
                          smsFeedback.type === 'error'
                            ? 'var(--status-danger-bg)'
                            : smsFeedback.type === 'warning'
                              ? 'var(--status-warning-bg)'
                              : 'var(--status-success-bg)',
                        color:
                          smsFeedback.type === 'error'
                            ? 'var(--status-danger)'
                            : smsFeedback.type === 'warning'
                              ? 'var(--status-warning)'
                              : 'var(--status-success)',
                      }}
                    >
                      {smsFeedback.text}
                    </div>
                  )}
                </form>
              </section>
              </ScrollReveal>
            )}

            {/* Compact Emergency UMRN Recovery Code Vault */}
            <ScrollReveal delayMs={110}>
            <section className="umrn-dash-vault umrn-stack-sm" aria-label="Emergency Recovery Code">
              <div className="umrn-row-between umrn-wrap" style={{ gap: 8 }}>
                <div className="umrn-row" style={{ gap: 8 }}>
                  <KeyRound size={18} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
                  <div>
                    <h2 className="umrn-section-title" style={{ margin: 0 }}>
                      Lost Phone Recovery Code (UMRN)
                    </h2>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                      Set an easy number or code you can remember to sign in on any other mobile
                    </div>
                  </div>
                </div>
                <StatusBadge
                  label={
                    recoveryCodes.length > 0
                      ? 'Code Ready'
                      : unusedCodesCount > 0
                        ? `${unusedCodesCount} Active`
                        : 'Setup Required'
                  }
                  tone={recoveryCodes.length > 0 || unusedCodesCount > 0 ? 'success' : 'info'}
                  showDot={false}
                />
              </div>

              {recoveryCodes.length > 0 ? (
                <>
                  <div
                    className="umrn-row-between umrn-wrap"
                    style={{
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--color-primary)', textTransform: 'uppercase' }}>
                        Active Recovery Code
                      </div>
                      <div className="mono" style={{ fontSize: '1.22rem', fontWeight: 800, letterSpacing: '0.06em' }}>
                        {recoveryCodes[0]}
                      </div>
                    </div>
                    <div className="umrn-row" style={{ gap: 8 }}>
                      <SecondaryButton
                        size="sm"
                        icon={copiedKey === 'home-primary' ? Check : Copy}
                        onClick={() => handleCopyCode(recoveryCodes[0], 'home-primary')}
                      >
                        {copiedKey === 'home-primary' ? 'Copied' : 'Copy'}
                      </SecondaryButton>
                      <SecondaryButton size="sm" icon={RefreshCw} loading={codesBusy} onClick={handleIssueCodes}>
                        Auto Generate
                      </SecondaryButton>
                    </div>
                  </div>

                  {recoveryCodes.length > 1 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowAllCodes((v) => !v)}
                        style={{
                          background: 'none',
                          border: 'none',
                          padding: 0,
                          color: 'var(--color-primary)',
                          fontSize: '0.8rem',
                          fontWeight: 600,
                        }}
                      >
                        {showAllCodes ? 'Hide backup codes' : `View all ${recoveryCodes.length} codes`}
                      </button>
                      {showAllCodes && (
                        <div className="umrn-grid-2" style={{ marginTop: 8 }}>
                          {recoveryCodes.map((code) => (
                            <code
                              key={code}
                              className="mono"
                              style={{
                                padding: '6px 8px',
                                borderRadius: 'var(--radius-sm)',
                                background: 'var(--bg-surface)',
                                border: '1px solid var(--border-subtle)',
                                fontWeight: 700,
                                fontSize: '0.82rem',
                                textAlign: 'center',
                              }}
                            >
                              {code}
                            </code>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="umrn-row-between umrn-wrap" style={{ gap: 10 }}>
                  <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    {codesBusy
                      ? 'Saving your UMRN recovery code...'
                      : unusedCodesCount > 0
                        ? 'Your custom/UMRN recovery code is active. Set an easier number or code below anytime.'
                        : 'Set an easy number/code below (or auto-generate) to sign in from another phone anytime.'}
                  </span>
                  <SecondaryButton size="sm" icon={KeyRound} loading={codesBusy} onClick={handleIssueCodes}>
                    {unusedCodesCount > 0 ? 'Auto Generate' : 'Generate Code'}
                  </SecondaryButton>
                </div>
              )}

              <form onSubmit={handleSetCustomCode} className="umrn-stack-sm" style={{ paddingTop: 4 }}>
                <div className="umrn-row umrn-wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
                  <div style={{ flex: '1 1 min(200px, 100%)' }}>
                    <TextInput
                      id="custom-recovery-code"
                      label="Set Your Own Easy Code / Number"
                      placeholder="e.g. 2580 or RAVI24"
                      value={customCodeInput}
                      maxLength={16}
                      onChange={(e) =>
                        setCustomCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))
                      }
                    />
                  </div>
                  <PrimaryButton
                    type="submit"
                    size="sm"
                    loading={codesBusy}
                    disabled={customCodeInput.trim().replace(/-/g, '').length < 4}
                  >
                    Set Code
                  </PrimaryButton>
                </div>
              </form>

              {customCodeStatus && (
                <div
                  role="status"
                  style={{
                    fontSize: '0.8rem',
                    fontWeight: 600,
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--status-success-bg)',
                    color: 'var(--status-success)',
                  }}
                >
                  {customCodeStatus}
                </div>
              )}

              {codesError && (
                <div role="alert" style={{ fontSize: '0.82rem', color: 'var(--status-danger)' }}>
                  {codesError}
                </div>
              )}
            </section>
            </ScrollReveal>

            {/* AI Assistant Shortcut */}
            <ScrollReveal delayMs={130}>
            <section
              className="umrn-card umrn-touch-card umrn-row-between"
              style={{ cursor: 'pointer', padding: '14px 18px' }}
              onPointerDown={triggerTouchRipple}
              onClick={() => navigate('/assistant')}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && navigate('/assistant')}
            >
              <div className="umrn-row" style={{ gap: 12 }}>
                <div
                  style={{
                    width: 42,
                    height: 42,
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--color-accent-soft)',
                    color: 'var(--color-accent)',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Bot size={21} />
                </div>
                <div>
                  <strong style={{ display: 'block', fontSize: '0.94rem' }}>AI Recovery Assistant</strong>
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                    Step-by-step guidance if your phone is offline or SIM is removed
                  </span>
                </div>
              </div>
              <ChevronRight size={18} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            </section>
            </ScrollReveal>

            {/* Security Alerts & Recent Activity */}
            <ScrollReveal delayMs={150}>
            <section>
              <div className="umrn-section-header">
                <h2 className="umrn-section-title">Security Alerts &amp; Activity</h2>
                <SecondaryButton size="sm" onClick={() => navigate('/alerts')}>
                  View All
                </SecondaryButton>
              </div>

              {events.length === 0 ? (
                <EmptyState
                  icon={ShieldCheck}
                  title="No security alerts"
                  description="Device online/offline updates, low-battery warnings, and Lost Mode actions appear here."
                />
              ) : (
                <div className="umrn-stack-sm">
                  {events.slice(0, 3).map((evt) => (
                    <NotificationCard key={evt.id} event={evt} />
                  ))}
                </div>
              )}
            </section>
            </ScrollReveal>
          </>
        )}
      </div>
    </AppShell>
  );
}
