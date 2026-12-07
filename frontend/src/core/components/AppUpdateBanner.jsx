import { useEffect, useState } from 'react';
import { CheckCircle2, Download, RefreshCw, Smartphone } from 'lucide-react';
import { apiClient } from '../api/apiClient';
import { API_ENDPOINTS } from '../config/env';
import { PrimaryButton } from './PrimaryButton';
import { SecondaryButton } from './SecondaryButton';
import { StatusBadge } from './StatusBadge';

function readInstalledAndroidVersion() {
  if (typeof window === 'undefined' || !window.UmrnAndroidBridge) {
    return null;
  }
  try {
    if (typeof window.UmrnAndroidBridge.getAppVersionJson === 'function') {
      const raw = window.UmrnAndroidBridge.getAppVersionJson();
      const parsed = JSON.parse(raw || '{}');
      if (parsed && typeof parsed.versionCode === 'number') {
        return {
          versionCode: parsed.versionCode,
          versionName: String(parsed.versionName || `1.0.${parsed.versionCode}`),
          hasNativeUpdater: typeof window.UmrnAndroidBridge.downloadAndInstallUpdate === 'function',
        };
      }
    }
  } catch {
    // Fall back to legacy APK marker below
  }
  return {
    versionCode: 1,
    versionName: '1.0.x',
    hasNativeUpdater: false,
  };
}

export function AppUpdateBanner({ showStatusWhenCurrent = false }) {
  const [installed] = useState(() => readInstalledAndroidVersion());
  const [remote, setRemote] = useState(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    apiClient
      .get(API_ENDPOINTS.APP_VERSION, { auth: false, retries: 0 })
      .then((data) => {
        if (active && data && typeof data.latest_version_code === 'number') {
          setRemote(data);
        }
      })
      .catch(() => {});

    const prevCallback = typeof window !== 'undefined' ? window.__umrnUpdateStatus : null;
    if (typeof window !== 'undefined') {
      window.__umrnUpdateStatus = (payload) => {
        if (!active) return;
        const msg = payload?.message || '';
        if (msg) setStatusMsg(msg);
        if (payload?.status === 'downloading') {
          setBusy(true);
        } else {
          setBusy(false);
        }
        if (typeof prevCallback === 'function') {
          prevCallback(payload);
        }
      };
    }
    return () => {
      active = false;
      if (typeof window !== 'undefined' && window.__umrnUpdateStatus && !prevCallback) {
        delete window.__umrnUpdateStatus;
      }
    };
  }, []);

  if (!installed && !showStatusWhenCurrent) {
    return null;
  }

  const updateAvailable =
    Boolean(installed && remote) && Number(installed.versionCode) < Number(remote.latest_version_code);

  const handleTriggerUpdate = () => {
    const fallbackUrl =
      remote?.direct_release_apk_url ||
      remote?.apk_url ||
      'https://mobile-recovery.13.236.98.100.sslip.io/apk';

    if (installed?.hasNativeUpdater && typeof window.UmrnAndroidBridge?.downloadAndInstallUpdate === 'function') {
      setBusy(true);
      try {
        const msg = window.UmrnAndroidBridge.downloadAndInstallUpdate(remote?.apk_url || fallbackUrl);
        if (msg) setStatusMsg(msg);
        if (msg && msg.toLowerCase().includes('allow')) {
          setBusy(false);
        }
      } catch {
        setBusy(false);
        window.open(fallbackUrl, '_blank', 'noopener,noreferrer');
      }
      return;
    }

    // Legacy APK (<1.0.4) opens external browser via non-appHost release URL
    setStatusMsg('Opening APK download in your browser. If old signature conflicts, uninstall old app once & install.');
    window.open(fallbackUrl, '_blank', 'noopener,noreferrer');
  };

  if (installed && !updateAvailable && !showStatusWhenCurrent) {
    return null;
  }

  if (!installed && showStatusWhenCurrent) {
    return (
      <section className="umrn-card umrn-stack-sm" aria-label="Android App Download">
        <div className="umrn-row-between umrn-wrap" style={{ gap: 8 }}>
          <div className="umrn-row" style={{ gap: 8 }}>
            <Smartphone size={18} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
            <div>
              <h2 className="umrn-section-title" style={{ margin: 0 }}>
                Mobile Recovery Android App
              </h2>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                {remote ? `Latest version: v${remote.latest_version_name}` : 'Offline SMS & background GPS recovery APK'}
              </div>
            </div>
          </div>
          <SecondaryButton
            size="sm"
            icon={Download}
            onClick={() => window.open(remote?.apk_url || 'https://mobile-recovery.13.236.98.100.sslip.io/apk', '_blank', 'noopener,noreferrer')}
          >
            Download APK
          </SecondaryButton>
        </div>
      </section>
    );
  }

  return (
    <section
      className="umrn-card umrn-stack-sm"
      aria-label="App Update Status"
      style={
        updateAvailable
          ? {
              borderColor: 'var(--color-primary)',
              background: 'var(--bg-surface)',
            }
          : undefined
      }
    >
      <div className="umrn-row-between umrn-wrap" style={{ gap: 8 }}>
        <div className="umrn-row" style={{ gap: 8 }}>
          {updateAvailable ? (
            <RefreshCw size={18} style={{ color: 'var(--color-primary)' }} aria-hidden="true" />
          ) : (
            <CheckCircle2 size={18} style={{ color: 'var(--status-success)' }} aria-hidden="true" />
          )}
          <div>
            <h2 className="umrn-section-title" style={{ margin: 0 }}>
              {updateAvailable
                ? `App Update Available (v${remote.latest_version_name})`
                : `Mobile Recovery App (v${installed?.versionName || '1.0'})`}
            </h2>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
              {updateAvailable
                ? remote.release_notes || 'Tap Update App Now to install the latest fixes directly.'
                : 'Installed APK is up to date. UI screens refresh automatically on reopen.'}
            </div>
          </div>
        </div>
        <StatusBadge
          label={updateAvailable ? `Current: v${installed.versionName}` : 'Up to date'}
          tone={updateAvailable ? 'warning' : 'success'}
          showDot={false}
        />
      </div>

      {updateAvailable && (
        <div className="umrn-row umrn-wrap" style={{ gap: 8 }}>
          <PrimaryButton type="button" size="sm" icon={Download} loading={busy} onClick={handleTriggerUpdate}>
            Update App Now (v{remote.latest_version_name})
          </PrimaryButton>
          {!installed?.hasNativeUpdater && (
            <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
              One-time upgrade: if Android blocks overwrite, uninstall old app once &amp; install downloaded APK.
            </span>
          )}
        </div>
      )}

      {statusMsg && (
        <div
          role="status"
          style={{
            fontSize: '0.78rem',
            padding: '8px 10px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--status-info-bg)',
            color: 'var(--text-primary)',
          }}
        >
          {statusMsg}
        </div>
      )}
    </section>
  );
}
