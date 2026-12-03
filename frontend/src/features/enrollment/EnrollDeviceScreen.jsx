import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCircle2, MapPin, ShieldCheck, Smartphone } from 'lucide-react';
import {
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  TextInput,
} from '../../core/components';
import { AppShell } from '../../core/navigation/AppShell';
import { detectCurrentDeviceProfile } from '../../core/crypto/deviceCrypto';
import {
  describePermissionBadge,
  getPermissionBlockedHint,
  PERMISSION_STATE,
  queryLocationPermissionState,
  queryNotificationPermissionState,
  requestLocationPermissionExplicit,
  requestNotificationPermissionExplicit,
} from '../../core/permissions/permissionManager';
import { getDeviceRepository } from '../../data/repositories';

export function EnrollDeviceScreen() {
  const navigate = useNavigate();
  const [detectedProfile] = useState(() => detectCurrentDeviceProfile());

  const [deviceName, setDeviceName] = useState(() => detectedProfile.deviceName);
  const [model, setModel] = useState(() => detectedProfile.model);
  const [platform, setPlatform] = useState(() => detectedProfile.platform);
  const [osVersion, setOsVersion] = useState(() => detectedProfile.osVersion);

  const [locationState, setLocationState] = useState(PERMISSION_STATE.NOT_REQUESTED);
  const [locLoading, setLocLoading] = useState(false);
  const [locMessage, setLocMessage] = useState('');
  const [capturedCoords, setCapturedCoords] = useState(null);
  const [notificationState, setNotificationState] = useState(PERMISSION_STATE.NOT_REQUESTED);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifMessage, setNotifMessage] = useState('');
  const [backgroundConsent, setBackgroundConsent] = useState(true);

  const [stepProgress, setStepProgress] = useState(0); // 0=idle, 1=registering, 2=securing, 3=done
  const [enrolledDevice, setEnrolledDevice] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const syncPermissions = () => {
      queryLocationPermissionState().then(setLocationState);
      queryNotificationPermissionState().then(setNotificationState);
    };
    syncPermissions();
    window.addEventListener('focus', syncPermissions);
    return () => window.removeEventListener('focus', syncPermissions);
  }, []);

  const handleRequestLocation = async () => {
    setLocLoading(true);
    setLocMessage('');
    setError('');
    try {
      const res = await requestLocationPermissionExplicit();
      setLocationState(res.state);
      if (res.coords) {
        setCapturedCoords(res.coords);
      }
      if (res.state === PERMISSION_STATE.GRANTED) {
        setStepProgress(1);
        const profile = {
          deviceName: deviceName.trim() || detectedProfile.deviceName,
          platform: platform || detectedProfile.platform,
          model: model.trim() || detectedProfile.model,
          osVersion: osVersion.trim() || detectedProfile.osVersion,
        };
        setDeviceName(profile.deviceName);
        setStepProgress(2);
        const { device } = await getDeviceRepository().autoMonitorCurrentDevice({
          locationRes: res,
          deviceProfile: profile,
          notificationsGranted: notificationState === PERMISSION_STATE.GRANTED,
          batteryPermitted: backgroundConsent,
        });
        setEnrolledDevice(device);
        setStepProgress(3);
      } else if (res.message) {
        setLocMessage(res.message);
      } else if (res.state === PERMISSION_STATE.PERMANENTLY_DENIED || res.state === PERMISSION_STATE.DENIED) {
        setLocMessage(getPermissionBlockedHint('location'));
      }
    } catch (err) {
      setStepProgress(0);
      setLocMessage(err?.message || 'Unable to enable monitoring automatically. Try Complete Enrollment below.');
    } finally {
      setLocLoading(false);
    }
  };

  const handleRequestNotifications = async () => {
    setNotifLoading(true);
    setNotifMessage('');
    try {
      const state = await requestNotificationPermissionExplicit();
      setNotificationState(state);
      if (state === PERMISSION_STATE.GRANTED) {
        setNotifMessage('Push and alert notifications enabled for this browser.');
      } else if (state === PERMISSION_STATE.PERMANENTLY_DENIED || state === PERMISSION_STATE.DENIED) {
        setNotifMessage(getPermissionBlockedHint('notifications'));
      } else if (state === PERMISSION_STATE.SERVICES_DISABLED) {
        setNotifMessage('Browser notifications are not supported in this context.');
      }
    } finally {
      setNotifLoading(false);
    }
  };

  const handleEnroll = async (e) => {
    e.preventDefault();
    setError('');
    const effectiveName = deviceName.trim() || detectedProfile.deviceName;
    if (!effectiveName) {
      setError('Please enter a recognizable name for this smartphone.');
      return;
    }

    setStepProgress(1);
    try {
      setStepProgress(2);
      const repo = getDeviceRepository();
      const { device } = await repo.autoMonitorCurrentDevice({
        locationRes:
          locationState === PERMISSION_STATE.GRANTED
            ? { state: PERMISSION_STATE.GRANTED, coords: capturedCoords }
            : null,
        deviceProfile: {
          deviceName: effectiveName,
          platform,
          model: model.trim() || detectedProfile.model,
          osVersion: osVersion.trim() || detectedProfile.osVersion,
        },
        notificationsGranted: notificationState === PERMISSION_STATE.GRANTED,
        batteryPermitted: backgroundConsent,
      });
      setEnrolledDevice(device);
      setStepProgress(3);
    } catch (err) {
      setStepProgress(0);
      setError(err?.message || 'Device enrollment failed. Please retry.');
    }
  };

  const locBadge = describePermissionBadge('location', locationState);
  const notifBadge = describePermissionBadge('notifications', notificationState);

  if (stepProgress === 3 && enrolledDevice) {
    return (
      <AppShell title="Enrollment Complete" showBack>
        <div className="umrn-card umrn-stack-md animate-fade-up" style={{ textAlign: 'center', padding: 28 }}>
          <CheckCircle2 size={52} style={{ color: 'var(--status-success)', margin: '0 auto' }} />
          <div>
            <h1 style={{ margin: '0 0 6px', fontSize: '1.35rem', fontWeight: 800 }}>
              {enrolledDevice.deviceName} is Protected
            </h1>
            <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
              Cryptographic Device ID: <span className="mono">{enrolledDevice.deviceId}</span>
            </p>
          </div>

          <div
            style={{
              padding: 12,
              borderRadius: 'var(--radius-md)',
              background: 'var(--bg-surface-subtle)',
              fontSize: '0.84rem',
              color: 'var(--text-secondary)',
            }}
          >
            Zero-IMEI privacy enrollment verified. You can locate, lock, or review history for this device anytime.
          </div>

          <div className="umrn-row" style={{ gap: 10 }}>
            <SecondaryButton onClick={() => navigate(`/devices/${enrolledDevice.deviceId}`)} style={{ flex: 1 }}>
              View Device
            </SecondaryButton>
            <PrimaryButton onClick={() => navigate('/home')} style={{ flex: 1 }}>
              Go to Dashboard
            </PrimaryButton>
          </div>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell title="Enroll Smartphone" subtitle="No IMEI required • Privacy-first identity" showBack>
      <form onSubmit={handleEnroll} className="umrn-stack-md animate-fade-up" noValidate>
        <section className="umrn-card umrn-stack-md">
          <div className="umrn-row" style={{ gap: 10 }}>
            <Smartphone size={20} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
            <h2 className="umrn-section-title">Device Information</h2>
          </div>

          <TextInput
            label="Device Name"
            name="deviceName"
            required
            placeholder="e.g., My Pixel 9 Pro"
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            hint="Shown on your recovery dashboard and Lost Mode alerts."
          />

          <div className="umrn-grid-2">
            <div className="umrn-field">
              <label htmlFor="enroll-platform" className="umrn-field__label">
                Platform
              </label>
              <select
                id="enroll-platform"
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
                className="umrn-field__control"
              >
                <option value="Android">Android</option>
                <option value="iOS">iOS</option>
                <option value="Web">Web Browser</option>
                <option value="Other">Other Mobile</option>
              </select>
            </div>
            <TextInput
              label="Model"
              name="model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="Galaxy S24 / Pixel 9"
            />
          </div>

          <TextInput
            label="OS Version"
            name="osVersion"
            value={osVersion}
            onChange={(e) => setOsVersion(e.target.value)}
            placeholder="Android 15"
            hint="UMRN assigns a secure account-scoped Device ID and never asks for your IMEI."
          />
        </section>

        <section className="umrn-card umrn-stack-md">
          <div className="umrn-row" style={{ gap: 10 }}>
            <ShieldCheck size={20} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
            <h2 className="umrn-section-title">Transparent Permission Setup</h2>
          </div>

          <div className="umrn-card" style={{ padding: 14, background: 'var(--bg-surface-subtle)' }}>
            <div className="umrn-row-between umrn-wrap" style={{ marginBottom: 8 }}>
              <div className="umrn-row" style={{ gap: 8 }}>
                <MapPin size={18} style={{ color: 'var(--color-primary)' }} />
                <strong>Location Permission</strong>
              </div>
              <StatusBadge label={locBadge.text} tone={locBadge.tone} />
            </div>
            <p style={{ margin: '0 0 10px', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              Required only to capture coordinates when you locate your device or trigger Lost Mode. UMRN never collects location silently.
            </p>
            <SecondaryButton size="sm" loading={locLoading} onClick={handleRequestLocation}>
              {locationState === PERMISSION_STATE.GRANTED ? 'Re-verify Location Access' : 'Allow Location Access'}
            </SecondaryButton>

            {locMessage && (
              <p
                style={{
                  margin: '8px 0 0',
                  fontSize: '0.78rem',
                  color:
                    locationState === PERMISSION_STATE.GRANTED
                      ? 'var(--status-success)'
                      : locationState === PERMISSION_STATE.DENIED
                        ? 'var(--status-warning)'
                        : 'var(--status-danger)',
                }}
              >
                {locMessage}
              </p>
            )}
            {!locMessage && locationState === PERMISSION_STATE.PERMANENTLY_DENIED && (
              <p style={{ margin: '8px 0 0', fontSize: '0.78rem', color: 'var(--status-danger)' }}>
                {getPermissionBlockedHint('location')}
              </p>
            )}
          </div>

          <div className="umrn-card" style={{ padding: 14, background: 'var(--bg-surface-subtle)' }}>
            <div className="umrn-row-between umrn-wrap" style={{ marginBottom: 8 }}>
              <div className="umrn-row" style={{ gap: 8 }}>
                <Bell size={18} style={{ color: 'var(--color-primary)' }} />
                <strong>Notification Permission</strong>
              </div>
              <StatusBadge label={notifBadge.text} tone={notifBadge.tone} />
            </div>
            <p style={{ margin: '0 0 10px', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              Alerts you immediately when a device goes offline, returns online, or enters Lost Mode.
            </p>
            <SecondaryButton size="sm" loading={notifLoading} onClick={handleRequestNotifications}>
              {notificationState === PERMISSION_STATE.GRANTED ? 'Notifications Enabled' : 'Enable Notifications'}
            </SecondaryButton>
            {notifMessage && (
              <p
                style={{
                  margin: '8px 0 0',
                  fontSize: '0.78rem',
                  color:
                    notificationState === PERMISSION_STATE.GRANTED
                      ? 'var(--status-success)'
                      : 'var(--status-danger)',
                }}
              >
                {notifMessage}
              </p>
            )}
            {!notifMessage && notificationState === PERMISSION_STATE.PERMANENTLY_DENIED && (
              <p style={{ margin: '8px 0 0', fontSize: '0.78rem', color: 'var(--status-danger)' }}>
                {getPermissionBlockedHint('notifications')}
              </p>
            )}
          </div>

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={backgroundConsent}
              onChange={(e) => setBackgroundConsent(e.target.checked)}
              style={{ marginTop: 3, width: 16, height: 16 }}
            />
            <span>
              Allow periodic recovery heartbeats in background when Lost Mode is enabled (where supported by platform).
            </span>
          </label>
        </section>

        {stepProgress > 0 && stepProgress < 3 && (
          <div className="umrn-card" role="status" style={{ fontSize: '0.875rem' }}>
            <strong>Enrollment Progress:</strong>{' '}
            {stepProgress === 1 ? 'Generating secure device identity...' : 'Registering protection policy with UMRN...'}
          </div>
        )}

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

        <PrimaryButton type="submit" fullWidth loading={stepProgress > 0 && stepProgress < 3}>
          Complete Device Enrollment
        </PrimaryButton>
      </form>
    </AppShell>
  );
}
