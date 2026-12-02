import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  History,
  Lock,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Unlock,
} from 'lucide-react';
import {
  CardListSkeleton,
  ConfirmationDialog,
  ErrorState,
  LocationCard,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
} from '../../core/components';
import { AppShell } from '../../core/navigation/AppShell';
import { hasLocalDevicePrivateKey } from '../../core/crypto/deviceCrypto';
import {
  PERMISSION_STATE,
  requestLocationPermissionExplicit,
} from '../../core/permissions/permissionManager';
import { formatDateTime } from '../../data/models/umrnModels';
import { getDeviceRepository } from '../../data/repositories';

export function DeviceDetailsScreen() {
  const { deviceId } = useParams();
  const navigate = useNavigate();

  const [device, setDevice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [permBusy, setPermBusy] = useState(false);
  const [permMessage, setPermMessage] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [dialog, setDialog] = useState(null); // 'enable_lost' | 'cancel_lost' | 'remove'

  const loadDevice = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await getDeviceRepository().getDevice(deviceId);
      setDevice(data);
    } catch (err) {
      setError(err?.message || 'Unable to load device details.');
    } finally {
      setLoading(false);
    }
  }, [deviceId]);

  useEffect(() => {
    loadDevice();
  }, [loadDevice]);

  const handleToggleLocationPermission = async () => {
    if (!device) return;
    setPermBusy(true);
    setPermMessage('');
    setError('');
    try {
      const nextGranted = !device.locationPermitted;
      if (nextGranted) {
        const res = await requestLocationPermissionExplicit();
        if (res.state !== PERMISSION_STATE.GRANTED) {
          setPermMessage(res.message || 'Please allow Location permission in your browser first.');
          return;
        }
        if (res.message) setPermMessage(res.message);
      }
      const updated = await getDeviceRepository().updatePermissions(device.deviceId, {
        locationGranted: nextGranted,
        notificationsGranted: true,
        batteryPermitted: Boolean(device.batteryPermitted),
      });
      setDevice(updated);
    } catch (err) {
      setError(err?.message || 'Unable to update device permissions.');
    } finally {
      setPermBusy(false);
    }
  };

  const handleToggleBatteryPermission = async () => {
    if (!device) return;
    setPermBusy(true);
    setError('');
    try {
      const updated = await getDeviceRepository().updatePermissions(device.deviceId, {
        locationGranted: Boolean(device.locationPermitted),
        notificationsGranted: true,
        batteryPermitted: !device.batteryPermitted,
      });
      setDevice(updated);
    } catch (err) {
      setError(err?.message || 'Unable to update battery telemetry permission.');
    } finally {
      setPermBusy(false);
    }
  };

  const handleActivateLiveOnThisPhone = async () => {
    if (!device) return;
    setPermBusy(true);
    setPermMessage('');
    setError('');
    try {
      const permRes = await requestLocationPermissionExplicit();
      const granted = permRes.state === PERMISSION_STATE.GRANTED;
      const repo = getDeviceRepository();
      let updated = await repo.bindCurrentDevice(device.deviceId, granted);
      if (granted && permRes.coords) {
        await repo.reportLocation(device.deviceId, permRes.coords).catch(() => {});
        updated = await repo.getDevice(device.deviceId);
        setPermMessage('This phone is now Online and live GPS location is synced.');
      } else {
        setPermMessage(permRes.message || 'Linked to this app install. Device is now Online.');
      }
      setDevice(updated);
    } catch (err) {
      setError(err?.message || 'Unable to activate live tracking on this phone.');
    } finally {
      setPermBusy(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!device) return;
    setActionLoading(true);
    try {
      const repo = getDeviceRepository();
      if (dialog === 'enable_lost') {
        const updated = await repo.enableLostMode(device.deviceId, {
          message: 'This smartphone is protected by UMRN Lost Mode.',
        });
        setDevice(updated);
      } else if (dialog === 'cancel_lost') {
        const updated = await repo.cancelLostMode(device.deviceId);
        setDevice(updated);
      } else if (dialog === 'remove') {
        await repo.removeDevice(device.deviceId);
        navigate('/devices', { replace: true });
        return;
      }
      setDialog(null);
    } catch (err) {
      setError(err?.message || 'Action failed. Please try again.');
      setDialog(null);
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <AppShell title={device?.deviceName || 'Device Details'} subtitle="Device Identity & Recovery Controls" showBack>
      {loading ? (
        <CardListSkeleton count={2} />
      ) : error && !device ? (
        <ErrorState title="Device unavailable" message={error} onRetry={loadDevice} />
      ) : device ? (
        <div className="umrn-stack-md animate-fade-up">
          {error && (
            <div
              role="alert"
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--status-danger-bg)',
                color: 'var(--status-danger)',
                fontSize: '0.84rem',
              }}
            >
              {error}
            </div>
          )}

          {/* Device Identity */}
          <section className="umrn-card umrn-stack-md">
            <div className="umrn-row-between umrn-wrap">
              <div className="umrn-row" style={{ gap: 12 }}>
                <div className="umrn-device-card__icon" aria-hidden="true">
                  <Smartphone size={22} />
                </div>
                <div>
                  <h1 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 800 }}>{device.deviceName}</h1>
                  <div className="mono" style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    ID: {device.deviceId}
                  </div>
                </div>
              </div>
              <div className="umrn-row" style={{ gap: 6 }}>
                <StatusBadge label={device.online ? 'Online' : 'Offline'} tone={device.online ? 'online' : 'offline'} />
                <StatusBadge
                  label={device.lostModeEnabled ? 'Lost Mode ON' : 'Lost Mode OFF'}
                  tone={device.lostModeEnabled ? 'lost_mode' : 'protected'}
                  showDot={false}
                />
              </div>
            </div>

            <div className="umrn-device-card__meta">
              <div>
                <span className="umrn-meta-item__label">Model & OS</span>
                <span className="umrn-meta-item__value">
                  {device.model} {device.osVersion ? `• ${device.osVersion}` : ''}
                </span>
              </div>
              <div>
                <span className="umrn-meta-item__label">Enrollment Date</span>
                <span className="umrn-meta-item__value">{formatDateTime(device.enrolledAt)}</span>
              </div>
              <div>
                <span className="umrn-meta-item__label">Location Permission</span>
                <span className="umrn-meta-item__value">
                  {device.locationPermitted ? 'Authorized' : 'Restricted'}
                </span>
              </div>
              <div>
                <span className="umrn-meta-item__label">Protection Status</span>
                <span className="umrn-meta-item__value" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {device.lostModeEnabled ? <ShieldAlert size={14} /> : <ShieldCheck size={14} />}
                  {device.lostModeEnabled ? 'Locked for Recovery' : 'Active'}
                </span>
              </div>
            </div>
          </section>

          {/* Last Known / Live Location Summary */}
          <LocationCard location={device.lastLocation} title="Device Location Status" />

          {/* Transparent Permissions */}
          <section className="umrn-card umrn-stack-sm">
            <h2 className="umrn-section-title">Transparent Permissions</h2>
            {!hasLocalDevicePrivateKey(device.deviceId) && (
              <div
                className="umrn-row-between umrn-wrap"
                style={{
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--color-primary-soft)',
                  marginBottom: 4,
                }}
              >
                <div style={{ flex: '1 1 200px' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>This Phone Not Linked Here Yet</div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                    Connect this app install to turn {device.deviceName} Online & enable live/background GPS.
                  </div>
                </div>
                <PrimaryButton size="sm" loading={permBusy} onClick={handleActivateLiveOnThisPhone}>
                  Activate Live Tracking
                </PrimaryButton>
              </div>
            )}
            <div className="umrn-row-between umrn-wrap">
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>Location Access</div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  {device.locationPermitted ? 'Authorized for live tracking & Lost Mode' : 'Restricted by user'}
                </div>
              </div>
              <SecondaryButton size="sm" loading={permBusy} onClick={handleToggleLocationPermission}>
                {device.locationPermitted ? 'Restrict Location' : 'Allow Location'}
              </SecondaryButton>
            </div>
            <div className="umrn-row-between umrn-wrap">
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>Background / Battery Telemetry</div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  {device.batteryPermitted ? 'Enabled for recovery alerts' : 'Disabled'}
                </div>
              </div>
              <SecondaryButton size="sm" loading={permBusy} onClick={handleToggleBatteryPermission}>
                {device.batteryPermitted ? 'Disable' : 'Enable'}
              </SecondaryButton>
            </div>
            {permMessage && (
              <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                {permMessage}
              </p>
            )}
          </section>

          {/* Actions */}
          <section className="umrn-card umrn-stack-sm">
            <h2 className="umrn-section-title">Recovery Actions</h2>
            <div className="umrn-grid-2">
              <PrimaryButton icon={MapPin} onClick={() => navigate(`/recover?deviceId=${device.deviceId}`)}>
                Locate Device
              </PrimaryButton>
              <SecondaryButton icon={History} onClick={() => navigate(`/history/${device.deviceId}`)}>
                View Location History
              </SecondaryButton>

              {device.lostModeEnabled ? (
                <SecondaryButton icon={Unlock} onClick={() => setDialog('cancel_lost')}>
                  Cancel Lost Mode
                </SecondaryButton>
              ) : (
                <PrimaryButton variant="danger" icon={Lock} onClick={() => setDialog('enable_lost')}>
                  Enable Lost Mode
                </PrimaryButton>
              )}

              <SecondaryButton icon={Trash2} onClick={() => setDialog('remove')}>
                Remove Device
              </SecondaryButton>
            </div>
          </section>

          {/* Device Security History */}
          <section className="umrn-card umrn-stack-sm">
            <h2 className="umrn-section-title">Security History</h2>
            {device.securityHistory.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-muted)' }}>
                No security events recorded for this device yet.
              </p>
            ) : (
              <div className="umrn-stack-sm">
                {device.securityHistory.map((item) => (
                  <div
                    key={item.id}
                    className="umrn-row-between umrn-wrap"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--bg-surface-subtle)',
                      fontSize: '0.84rem',
                    }}
                  >
                    <div>
                      <strong>{item.title}</strong>
                      {item.detail && <div style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>{item.detail}</div>}
                    </div>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      {formatDateTime(item.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}

      <ConfirmationDialog
        open={dialog === 'enable_lost'}
        title="Enable Lost Mode?"
        message={`This will lock ${device?.deviceName || 'this device'}, display a recovery banner, and prioritize location updates when online.`}
        confirmLabel="Enable Lost Mode"
        destructive
        loading={actionLoading}
        onConfirm={handleConfirmAction}
        onCancel={() => setDialog(null)}
      />

      <ConfirmationDialog
        open={dialog === 'cancel_lost'}
        title="Cancel Lost Mode?"
        message="Confirm that you have recovered your smartphone and want to lift the Lost Mode lock."
        confirmLabel="Cancel Lost Mode"
        loading={actionLoading}
        onConfirm={handleConfirmAction}
        onCancel={() => setDialog(null)}
      />

      <ConfirmationDialog
        open={dialog === 'remove'}
        title="Remove Device from UMRN?"
        message={`Removing ${device?.deviceName || 'this device'} revokes remote recovery and location history access for it.`}
        confirmLabel="Remove Device"
        destructive
        loading={actionLoading}
        onConfirm={handleConfirmAction}
        onCancel={() => setDialog(null)}
      />
    </AppShell>
  );
}
