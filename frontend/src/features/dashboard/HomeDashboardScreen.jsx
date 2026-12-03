import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Bot,
  Check,
  ChevronRight,
  Copy,
  KeyRound,
  MapPin,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  CardListSkeleton,
  EmptyState,
  ErrorState,
  NotificationCard,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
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

export function HomeDashboardScreen() {
  const navigate = useNavigate();
  const { user, recoveryCodes, setRecoveryCodes } = useAuth();

  const [devices, setDevices] = useState([]);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [unusedCodesCount, setUnusedCodesCount] = useState(() => user?.unusedRecoveryCodesCount ?? null);
  const [codesBusy, setCodesBusy] = useState(false);
  const [codesError, setCodesError] = useState('');
  const [showAllCodes, setShowAllCodes] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [monitorBusy, setMonitorBusy] = useState(false);
  const [monitorNotice, setMonitorNotice] = useState('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [deviceList, securityEvents] = await Promise.all([
        getDeviceRepository().listDevices(),
        getSecurityRepository().getSecurityEvents().catch(() => []),
      ]);
      setDevices(deviceList);
      setEvents(securityEvents);
    } catch (err) {
      setError(err?.message || 'Could not load your protection summary.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (recoveryCodes.length > 0) {
      setUnusedCodesCount(recoveryCodes.length);
      return;
    }
    let active = true;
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
    return () => {
      active = false;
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

  const onlineCount = devices.filter((d) => d.online).length;
  const offlineCount = devices.length - onlineCount;
  const lostModeCount = devices.filter((d) => d.lostModeEnabled).length;
  const latestLocationDevice = devices.find((d) => d.lastLocation?.timestamp) || devices[0];

  const primaryActionDevice = devices.find((d) => d.lostModeEnabled) || devices[0];

  return (
    <AppShell
      title="Mobile Recovery"
      subtitle="Global Smartphone Protection"
      rightAction={
        <SecondaryButton size="sm" icon={Plus} onClick={() => navigate('/enroll')}>
          Enroll
        </SecondaryButton>
      }
    >
      <div className="umrn-stack-lg animate-fade-up">
        {/* Emergency Recovery Code (Starting Card right after login) */}
        <section
          className="umrn-card umrn-stack-sm"
          aria-label="Emergency Recovery Code"
          style={{
            border: '1px solid var(--color-primary)',
            background: 'var(--bg-surface)',
          }}
        >
          <div className="umrn-row-between umrn-wrap" style={{ gap: 8 }}>
            <div className="umrn-row" style={{ gap: 8 }}>
              <KeyRound size={18} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
              <h2 className="umrn-section-title" style={{ margin: 0 }}>
                Lost Phone Recovery Code
              </h2>
            </div>
            <StatusBadge
              label={
                recoveryCodes.length > 0
                  ? 'Save This ID'
                  : unusedCodesCount > 0
                    ? `${unusedCodesCount} Active`
                    : 'Setup Required'
              }
              tone={recoveryCodes.length > 0 ? 'warning' : unusedCodesCount > 0 ? 'success' : 'info'}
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
                  background: 'var(--color-primary-soft)',
                }}
              >
                <div>
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--color-primary)', textTransform: 'uppercase' }}>
                    Permanent UMRN Code (Letters Only)
                  </div>
                  <div className="mono" style={{ fontSize: '1.25rem', fontWeight: 800, letterSpacing: '0.05em' }}>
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
                    New Code
                  </SecondaryButton>
                </div>
              </div>

              <div className="umrn-row-between umrn-wrap" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                <span>Remember this letters-only UMRN code. You can reuse it anytime on another mobile to find your lost phone.</span>
                {recoveryCodes.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setShowAllCodes((v) => !v)}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      color: 'var(--color-primary)',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {showAllCodes ? 'Hide backup codes' : `View all ${recoveryCodes.length} codes`}
                  </button>
                )}
              </div>

              {showAllCodes && (
                <div className="umrn-grid-2">
                  {recoveryCodes.map((code) => (
                    <code
                      key={code}
                      className="mono"
                      style={{
                        padding: '6px 8px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-surface-subtle)',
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
            </>
          ) : (
            <div className="umrn-row-between umrn-wrap" style={{ gap: 10 }}>
              <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                {codesBusy
                  ? 'Generating your UMRN recovery code...'
                  : unusedCodesCount > 0
                    ? 'Your permanent 4-letter UMRN code is active. Generate a new one anytime if needed.'
                    : 'Generate a 4-letter UMRN recovery code so you can sign in from another phone anytime.'}
              </span>
              <SecondaryButton size="sm" icon={KeyRound} loading={codesBusy} onClick={handleIssueCodes}>
                {unusedCodesCount > 0 ? 'Generate New Code' : 'Generate Recovery Code'}
              </SecondaryButton>
            </div>
          )}

          {codesError && (
            <div role="alert" style={{ fontSize: '0.82rem', color: 'var(--status-danger)' }}>
              {codesError}
            </div>
          )}
        </section>

        {/* Welcome & Protection Hero */}
        <section
          className="umrn-card"
          style={{
            background: 'linear-gradient(135deg, var(--color-primary) 0%, #0b3c8d 100%)',
            color: '#ffffff',
            border: 'none',
          }}
        >
          <div className="umrn-row-between umrn-wrap" style={{ marginBottom: 14 }}>
            <div>
              <div style={{ fontSize: '0.8rem', opacity: 0.85 }}>
                Welcome back{user?.name ? `, ${user.name}` : ''}
              </div>
              <h1 style={{ margin: '4px 0 0', fontSize: '1.35rem', fontWeight: 800 }}>
                {lostModeCount > 0
                  ? `${lostModeCount} Device in Lost Mode`
                  : devices.length > 0
                    ? 'Account Protection Active'
                    : 'Ready to Protect Your Devices'}
              </h1>
            </div>
            <StatusBadge
              label={lostModeCount > 0 ? 'Recovery Alert' : 'Protected'}
              tone={lostModeCount > 0 ? 'warning' : 'success'}
            />
          </div>

          <div className="umrn-row umrn-wrap" style={{ gap: 10 }}>
            <PrimaryButton
              icon={MapPin}
              onClick={() =>
                navigate(primaryActionDevice ? `/recover?deviceId=${primaryActionDevice.deviceId}` : '/recover')
              }
              style={{ background: '#ffffff', color: '#0f52ba' }}
            >
              Locate My Phone
            </PrimaryButton>
            {!devices.some((d) => getLocallyEnrolledDeviceIds().includes(d.deviceId)) && (
              <SecondaryButton
                icon={Smartphone}
                loading={monitorBusy}
                onClick={async () => {
                  setMonitorBusy(true);
                  setMonitorNotice('');
                  try {
                    const res = await requestLocationPermissionExplicit();
                    if (res.state !== PERMISSION_STATE.GRANTED) {
                      setMonitorNotice(res.message || 'Allow Location to start automatic monitoring on this phone.');
                      return;
                    }
                    const { device } = await getDeviceRepository().autoMonitorCurrentDevice({ locationRes: res });
                    setMonitorNotice(`Monitoring active for ${device.deviceName} (Online & live GPS synced).`);
                    await loadDashboard();
                  } catch (err) {
                    setMonitorNotice(err?.message || 'Could not start automatic phone monitoring.');
                  } finally {
                    setMonitorBusy(false);
                  }
                }}
                style={{ background: 'rgba(255,255,255,0.2)', color: '#ffffff', borderColor: 'rgba(255,255,255,0.45)' }}
              >
                Turn On Location & Monitor
              </SecondaryButton>
            )}
            <SecondaryButton
              icon={Bot}
              onClick={() => navigate('/assistant')}
              style={{ background: 'rgba(255,255,255,0.16)', color: '#ffffff', borderColor: 'rgba(255,255,255,0.28)' }}
            >
              Ask AI Assistant
            </SecondaryButton>
          </div>
          {monitorNotice && (
            <div style={{ marginTop: 10, fontSize: '0.82rem', color: '#ffffff', opacity: 0.95 }}>
              {monitorNotice}
            </div>
          )}
        </section>

        {loading ? (
          <CardListSkeleton count={2} />
        ) : error ? (
          <ErrorState title="Dashboard unavailable" message={error} onRetry={loadDashboard} />
        ) : (
          <>
            {/* Key Metrics Grid */}
            <section className="umrn-grid-2" aria-label="Device status metrics">
              <div className="umrn-card" style={{ padding: 16 }}>
                <div className="umrn-row" style={{ color: 'var(--color-primary)', marginBottom: 6 }}>
                  <Smartphone size={18} />
                  <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>Registered Devices</span>
                </div>
                <div style={{ fontSize: '1.6rem', fontWeight: 800 }}>{devices.length}</div>
              </div>

              <div className="umrn-card" style={{ padding: 16 }}>
                <div className="umrn-row" style={{ color: 'var(--status-success)', marginBottom: 6 }}>
                  <Wifi size={18} />
                  <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>Online Devices</span>
                </div>
                <div style={{ fontSize: '1.6rem', fontWeight: 800 }}>{onlineCount}</div>
              </div>

              <div className="umrn-card" style={{ padding: 16 }}>
                <div className="umrn-row" style={{ color: 'var(--text-muted)', marginBottom: 6 }}>
                  <WifiOff size={18} />
                  <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>Offline Devices</span>
                </div>
                <div style={{ fontSize: '1.6rem', fontWeight: 800 }}>{offlineCount}</div>
              </div>

              <div className="umrn-card" style={{ padding: 16 }}>
                <div className="umrn-row" style={{ color: 'var(--status-info)', marginBottom: 6 }}>
                  <Activity size={18} />
                  <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>Last Location Update</span>
                </div>
                <div style={{ fontSize: '1rem', fontWeight: 700 }}>
                  {latestLocationDevice?.lastLocation?.timestamp
                    ? formatRelativeTime(latestLocationDevice.lastLocation.timestamp)
                    : 'No signal yet'}
                </div>
              </div>
            </section>

            {/* AI Assistant Shortcut */}
            <section
              className="umrn-card umrn-row-between"
              style={{ cursor: 'pointer' }}
              onClick={() => navigate('/assistant')}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && navigate('/assistant')}
            >
              <div className="umrn-row" style={{ gap: 12 }}>
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--color-accent-soft)',
                    color: 'var(--color-accent)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Bot size={22} />
                </div>
                <div>
                  <strong style={{ display: 'block', fontSize: '0.95rem' }}>AI Recovery Assistant</strong>
                  <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    Get guided recovery steps if your phone is offline or SIM is removed
                  </span>
                </div>
              </div>
              <ChevronRight size={18} style={{ color: 'var(--text-muted)' }} />
            </section>

            {/* Security Alerts & Recent Activity */}
            <section>
              <div className="umrn-section-header">
                <h2 className="umrn-section-title">Security Alerts & Recent Activity</h2>
                <SecondaryButton size="sm" onClick={() => navigate('/alerts')}>
                  View All
                </SecondaryButton>
              </div>

              {events.length === 0 ? (
                <EmptyState
                  icon={ShieldCheck}
                  title="No security alerts"
                  description="Recent device online/offline transitions, location syncs, and Lost Mode actions will appear here."
                />
              ) : (
                <div className="umrn-stack-sm">
                  {events.slice(0, 3).map((evt) => (
                    <NotificationCard key={evt.id} event={evt} />
                  ))}
                </div>
              )}
            </section>

            {devices.length === 0 && (
              <EmptyState
                icon={ShieldAlert}
                title="No smartphones enrolled yet"
                description="Enroll your smartphone now so UMRN can help locate and lock it if it goes missing."
                actionLabel="Enroll Smartphone"
                onAction={() => navigate('/enroll')}
              />
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
