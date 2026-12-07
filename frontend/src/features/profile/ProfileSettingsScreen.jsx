import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  BellOff,
  Fingerprint,
  HelpCircle,
  KeyRound,
  LogOut,
  MapPin,
  Moon,
  Shield,
  Sun,
  Trash2,
} from 'lucide-react';
import {
  AppUpdateBanner,
  ConfirmationDialog,
  ProfileCard,
  SecondaryButton,
  StatusBadge,
} from '../../core/components';
import { AppShell } from '../../core/navigation/AppShell';
import {
  describePermissionBadge,
  getPermissionBlockedHint,
  isPasskeySupported,
  PERMISSION_STATE,
  queryLocationPermissionState,
  queryNotificationPermissionState,
  requestLocationPermissionExplicit,
  requestNotificationPermissionExplicit,
} from '../../core/permissions/permissionManager';
import { getLocallyEnrolledDeviceIds } from '../../core/crypto/deviceCrypto';
import { useTheme } from '../../core/theme/ThemeContext';
import { apiClient } from '../../core/api/apiClient';
import { tokenManager } from '../../core/api/tokenManager';
import { getAuthRepository, getDeviceRepository, getSecurityRepository } from '../../data/repositories';
import { useAuth } from '../auth/AuthContext';

export function ProfileSettingsScreen() {
  const navigate = useNavigate();
  const { user, recoveryCodes: sessionRecoveryCodes, setRecoveryCodes: setSessionRecoveryCodes, logout } = useAuth();
  const { theme, setTheme } = useTheme();

  const [deviceCount, setDeviceCount] = useState(0);
  const [ownedDeviceIds, setOwnedDeviceIds] = useState([]);
  const [locPerm, setLocPerm] = useState(PERMISSION_STATE.NOT_REQUESTED);
  const [notifPerm, setNotifPerm] = useState(PERMISSION_STATE.NOT_REQUESTED);
  const [locPermLoading, setLocPermLoading] = useState(false);
  const [notifPermLoading, setNotifPermLoading] = useState(false);
  const [notifMutedSaving, setNotifMutedSaving] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => {
    try {
      return localStorage.getItem('umrn_notifications_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [permFeedback, setPermFeedback] = useState('');
  const [showRecoveryCodes, setShowRecoveryCodes] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState(() => sessionRecoveryCodes || []);
  const [codesLoading, setCodesLoading] = useState(false);
  const [codesError, setCodesError] = useState('');
  const [dialog, setDialog] = useState(null); // 'logout' | 'delete'
  const [busy, setBusy] = useState(false);

  const passkeySupported = isPasskeySupported();

  useEffect(() => {
    getDeviceRepository()
      .listDevices()
      .then((list) => {
        setDeviceCount(list.length);
        setOwnedDeviceIds(list.map((d) => d.deviceId));
      })
      .catch(() => {});
    const syncPerms = () => {
      queryLocationPermissionState().then(setLocPerm);
      queryNotificationPermissionState().then(setNotifPerm);
    };
    syncPerms();
    const secRepo = getSecurityRepository();
    if (typeof secRepo?.getNotificationSettings === 'function') {
      secRepo
        .getNotificationSettings()
        .then((res) => {
          if (typeof res?.notificationsEnabled === 'boolean') {
            setNotificationsEnabled(res.notificationsEnabled);
            try {
              localStorage.setItem('umrn_notifications_enabled', String(res.notificationsEnabled));
              if (!res.notificationsEnabled) {
                window.UmrnAndroidBridge?.setLiveNotificationEnabled?.(false);
              }
            } catch {
              // Ignore
            }
          }
        })
        .catch(() => {});
    }
    window.addEventListener('focus', syncPerms);
    return () => window.removeEventListener('focus', syncPerms);
  }, []);

  const handleLogout = async () => {
    setBusy(true);
    await logout();
    setBusy(false);
    setDialog(null);
    navigate('/login', { replace: true });
  };

  const handleDeleteAccount = async () => {
    setBusy(true);
    try {
      await apiClient.delete('/api/v1/privacy/account');
    } finally {
      tokenManager.clearSession();
      setBusy(false);
      setDialog(null);
      navigate('/onboarding', { replace: true });
    }
  };

  return (
    <AppShell title="Profile & Settings" subtitle="Account security, permissions & theme">
      <div className="umrn-stack-md animate-fade-up">
        <ProfileCard user={user} deviceCount={deviceCount} />

        {/* Theme Selection */}
        <section className="umrn-card umrn-stack-sm">
          <div className="umrn-row" style={{ gap: 8 }}>
            <Sun size={18} style={{ color: 'var(--color-primary)' }} />
            <h2 className="umrn-section-title">Appearance & Theme</h2>
          </div>
          <div className="umrn-row umrn-wrap" style={{ gap: 8 }}>
            {[
              { id: 'light', label: 'Light', icon: Sun },
              { id: 'dark', label: 'Dark', icon: Moon },
              { id: 'system', label: 'System Default' },
            ].map((opt) => (
              <SecondaryButton
                key={opt.id}
                size="sm"
                outline={theme === opt.id}
                icon={opt.icon}
                onClick={() => setTheme(opt.id)}
              >
                {opt.label}
              </SecondaryButton>
            ))}
          </div>
        </section>

        {/* Account Security */}
        <section className="umrn-card umrn-stack-sm">
          <div className="umrn-row" style={{ gap: 8 }}>
            <Shield size={18} style={{ color: 'var(--color-primary)' }} />
            <h2 className="umrn-section-title">Account Security</h2>
          </div>

          <div className="umrn-row-between umrn-wrap" style={{ padding: '8px 0', borderBottom: '1px solid var(--border-subtle)' }}>
            <div className="umrn-row" style={{ gap: 10 }}>
              <Fingerprint size={18} />
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>Passkey Authentication</div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  {passkeySupported
                    ? 'Supported on this browser/device via WebAuthn'
                    : 'Not supported on this platform'}
                </div>
              </div>
            </div>
            <StatusBadge
              label={passkeySupported ? 'Supported' : 'Unavailable'}
              tone={passkeySupported ? 'success' : 'neutral'}
              showDot={false}
            />
          </div>

          <div className="umrn-row-between umrn-wrap" style={{ padding: '8px 0' }}>
            <div className="umrn-row" style={{ gap: 10 }}>
              <KeyRound size={18} />
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>Recovery Codes</div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Backup codes for signing in if your primary phone is lost
                </div>
              </div>
            </div>
            <SecondaryButton size="sm" onClick={() => setShowRecoveryCodes((v) => !v)}>
              {showRecoveryCodes ? 'Hide Info' : 'Manage'}
            </SecondaryButton>
          </div>

          {showRecoveryCodes && (
            <div
              className="umrn-stack-sm"
              style={{
                padding: 12,
                borderRadius: 'var(--radius-md)',
                background: 'var(--bg-surface-subtle)',
                fontSize: '0.82rem',
                color: 'var(--text-secondary)',
              }}
            >
              <div>
                Set an easy custom number/code on your Home screen or generate a backup UMRN code anytime to sign in from another phone if yours is lost.
              </div>
              <div>
                <SecondaryButton
                  size="sm"
                  loading={codesLoading}
                  onClick={async () => {
                    setCodesError('');
                    setCodesLoading(true);
                    try {
                      const res = await getAuthRepository().issueRecoveryCodes();
                      const issued = res?.codes || [];
                      setRecoveryCodes(issued);
                      setSessionRecoveryCodes(issued);
                    } catch (err) {
                      setCodesError(err?.message || 'Unable to generate recovery codes.');
                    } finally {
                      setCodesLoading(false);
                    }
                  }}
                >
                  Generate New UMRN Code
                </SecondaryButton>
              </div>
              {codesError && (
                <div role="alert" style={{ color: 'var(--status-danger)' }}>
                  {codesError}
                </div>
              )}
              {recoveryCodes.length > 0 && (
                <div className="umrn-grid-2">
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
                      }}
                    >
                      {code}
                    </code>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Privacy & Permissions */}
        <section className="umrn-card umrn-stack-sm">
          <div className="umrn-row" style={{ gap: 8 }}>
            <MapPin size={18} style={{ color: 'var(--color-primary)' }} />
            <h2 className="umrn-section-title">Privacy & Permissions</h2>
          </div>

          <div className="umrn-row-between umrn-wrap" style={{ padding: '6px 0' }}>
            <div>
              <div className="umrn-row" style={{ gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>Notification Messages (ON / OFF)</span>
                <StatusBadge
                  label={notificationsEnabled ? 'ON' : 'OFF'}
                  tone={notificationsEnabled ? 'success' : 'neutral'}
                  showDot={false}
                />
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                Mute repeated notification alerts without pausing background GPS protection.
              </div>
            </div>
            <SecondaryButton
              size="sm"
              role="switch"
              aria-checked={notificationsEnabled}
              icon={notificationsEnabled ? Bell : BellOff}
              loading={notifMutedSaving}
              outline={notificationsEnabled}
              onClick={async () => {
                const next = !notificationsEnabled;
                setNotifMutedSaving(true);
                setPermFeedback('');
                try {
                  const secRepo = getSecurityRepository();
                  if (typeof secRepo?.updateNotificationSettings === 'function') {
                    await secRepo.updateNotificationSettings(next);
                  }
                  setNotificationsEnabled(next);
                  try {
                    localStorage.setItem('umrn_notifications_enabled', String(next));
                    if (!next) {
                      window.UmrnAndroidBridge?.setLiveNotificationEnabled?.(false);
                    }
                  } catch {
                    // Ignore
                  }
                  setPermFeedback(
                    next
                      ? 'Notifications turned ON.'
                      : 'Notifications turned OFF (muted). Background GPS stays active.'
                  );
                } finally {
                  setNotifMutedSaving(false);
                }
              }}
            >
              {notificationsEnabled ? 'Turn OFF' : 'Turn ON'}
            </SecondaryButton>
          </div>

          <div className="umrn-row-between umrn-wrap" style={{ padding: '6px 0' }}>
            <div>
              <div className="umrn-row" style={{ gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>Location Permission</span>
                <StatusBadge
                  label={describePermissionBadge('location', locPerm).text}
                  tone={describePermissionBadge('location', locPerm).tone}
                />
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                Used strictly when locating this device or triggering Lost Mode.
              </div>
            </div>
            <SecondaryButton
              size="sm"
              loading={locPermLoading}
              onClick={async () => {
                setLocPermLoading(true);
                setPermFeedback('');
                try {
                  const res = await requestLocationPermissionExplicit();
                  setLocPerm(res.state);
                  setPermFeedback(
                    res.message ||
                      (res.state === PERMISSION_STATE.GRANTED
                        ? 'Location permission granted.'
                        : getPermissionBlockedHint('location'))
                  );
                  if (res.state === PERMISSION_STATE.GRANTED) {
                    const repo = getDeviceRepository();
                    const ownedSet = new Set(ownedDeviceIds);
                    const localIds = getLocallyEnrolledDeviceIds().filter((id) => ownedSet.has(id));
                    if (localIds.length === 0) {
                      const { device } = await repo
                        .autoMonitorCurrentDevice({
                          locationRes: res,
                          notificationsGranted: notifPerm === PERMISSION_STATE.GRANTED,
                        })
                        .catch(() => ({ device: null }));
                      if (device) {
                        setDeviceCount((c) => Math.max(c, 1));
                        setOwnedDeviceIds((prev) =>
                          prev.includes(device.deviceId) ? prev : [...prev, device.deviceId]
                        );
                        setPermFeedback(`Monitoring started for ${device.deviceName}.`);
                      }
                    } else {
                      await Promise.all(
                        localIds.map(async (id) => {
                          await repo
                            .updatePermissions(id, {
                              locationGranted: true,
                              notificationsGranted: notifPerm === PERMISSION_STATE.GRANTED,
                            })
                            .catch(() => {});
                          if (res.coords) {
                            await repo.reportLocation(id, res.coords).catch(() => {});
                          }
                        })
                      );
                    }
                  }
                } finally {
                  setLocPermLoading(false);
                }
              }}
            >
              Check / Request
            </SecondaryButton>
          </div>

          <div className="umrn-row-between umrn-wrap" style={{ padding: '6px 0' }}>
            <div>
              <div className="umrn-row" style={{ gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>Notification Alerts</span>
                <StatusBadge
                  label={describePermissionBadge('notifications', notifPerm).text}
                  tone={describePermissionBadge('notifications', notifPerm).tone}
                />
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                Instant alerts for Lost Mode and device activity.
              </div>
            </div>
            <SecondaryButton
              size="sm"
              icon={Bell}
              loading={notifPermLoading}
              onClick={async () => {
                setNotifPermLoading(true);
                setPermFeedback('');
                try {
                  const res = await requestNotificationPermissionExplicit();
                  setNotifPerm(res);
                  if (res === PERMISSION_STATE.GRANTED) {
                    setPermFeedback('Notification alerts enabled.');
                    const ownedSet = new Set(ownedDeviceIds);
                    const localIds = getLocallyEnrolledDeviceIds().filter((id) => ownedSet.has(id));
                    await Promise.all(
                      localIds.map((id) =>
                        getDeviceRepository()
                          .updatePermissions(id, {
                            locationGranted: locPerm === PERMISSION_STATE.GRANTED,
                            notificationsGranted: true,
                          })
                          .catch(() => {})
                      )
                    );
                  } else if (res === PERMISSION_STATE.SERVICES_DISABLED) {
                    setPermFeedback('Notifications are not supported in this browser.');
                  } else {
                    setPermFeedback(getPermissionBlockedHint('notifications'));
                  }
                } finally {
                  setNotifPermLoading(false);
                }
              }}
            >
              Enable
            </SecondaryButton>
          </div>

          {permFeedback && (
            <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
              {permFeedback}
            </p>
          )}
        </section>

        {/* App Version & 1-Tap Updater */}
        <AppUpdateBanner showStatusWhenCurrent />

        {/* Help & Account Actions */}
        <section className="umrn-card umrn-stack-sm">
          <div className="umrn-row" style={{ gap: 8 }}>
            <HelpCircle size={18} style={{ color: 'var(--color-primary)' }} />
            <h2 className="umrn-section-title">Help & Account</h2>
          </div>

          <SecondaryButton fullWidth onClick={() => navigate('/assistant')}>
            Contact Recovery Support via AI Assistant
          </SecondaryButton>

          <div className="umrn-grid-2">
            <SecondaryButton icon={LogOut} onClick={() => setDialog('logout')}>
              Logout
            </SecondaryButton>
            <SecondaryButton icon={Trash2} onClick={() => setDialog('delete')}>
              Delete Account
            </SecondaryButton>
          </div>
        </section>
      </div>

      <ConfirmationDialog
        open={dialog === 'logout'}
        title="Sign Out of UMRN?"
        message="You will need to verify via OTP or a recovery code to sign back into your protection dashboard."
        confirmLabel="Logout"
        loading={busy}
        onConfirm={handleLogout}
        onCancel={() => setDialog(null)}
      />

      <ConfirmationDialog
        open={dialog === 'delete'}
        title="Delete UMRN Account?"
        message="Account deletion permanently unregisters all enrolled devices and clears local session tokens."
        confirmLabel="Delete Account"
        destructive
        loading={busy}
        onConfirm={handleDeleteAccount}
        onCancel={() => setDialog(null)}
      />
    </AppShell>
  );
}
