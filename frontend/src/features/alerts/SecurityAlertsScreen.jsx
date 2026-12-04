import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, ShieldCheck } from 'lucide-react';
import {
  CardListSkeleton,
  EmptyState,
  ErrorState,
  NotificationCard,
  SecondaryButton,
  StatusBadge,
} from '../../core/components';
import { AppShell } from '../../core/navigation/AppShell';
import { getSecurityRepository } from '../../data/repositories';

const FILTERS = [
  { id: 'ALL', label: 'All Events' },
  { id: 'LOST_MODE_EVENT', label: 'Lost Mode' },
  { id: 'DEVICE_OFFLINE', label: 'Offline' },
  { id: 'DEVICE_ONLINE', label: 'Online' },
  { id: 'LOCATION_UPDATE', label: 'Location' },
  { id: 'ACCOUNT_SECURITY', label: 'Account' },
];

export function SecurityAlertsScreen() {
  const [events, setEvents] = useState([]);
  const [filter, setFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notifEnabled, setNotifEnabled] = useState(() => {
    try {
      return localStorage.getItem('umrn_notifications_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [notifSaving, setNotifSaving] = useState(false);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const repo = getSecurityRepository();
      const [data, pref] = await Promise.all([
        repo.getSecurityEvents(),
        typeof repo.getNotificationSettings === 'function'
          ? repo.getNotificationSettings().catch(() => null)
          : Promise.resolve(null),
      ]);
      setEvents(data);
      if (pref && typeof pref.notificationsEnabled === 'boolean') {
        setNotifEnabled(pref.notificationsEnabled);
        try {
          localStorage.setItem('umrn_notifications_enabled', String(pref.notificationsEnabled));
        } catch {
          // Ignore storage error
        }
      }
    } catch (err) {
      setError(err?.message || 'Unable to load security alerts.');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleToggleNotifications = async () => {
    const next = !notifEnabled;
    setNotifSaving(true);
    try {
      const repo = getSecurityRepository();
      if (typeof repo.updateNotificationSettings === 'function') {
        await repo.updateNotificationSettings(next);
      }
      setNotifEnabled(next);
      try {
        localStorage.setItem('umrn_notifications_enabled', String(next));
      } catch {
        // Ignore storage error
      }
    } finally {
      setNotifSaving(false);
    }
  };

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  const filtered = filter === 'ALL' ? events : events.filter((e) => e.type === filter);

  return (
    <AppShell title="Security Alerts" subtitle="Real-time protection & activity feed" showBack>
      <div className="umrn-stack-md animate-fade-up">
        <div className="umrn-card umrn-row-between umrn-wrap" style={{ padding: '12px 16px' }}>
          <div className="umrn-row" style={{ gap: 10 }}>
            {notifEnabled ? (
              <Bell size={18} style={{ color: 'var(--color-primary)' }} />
            ) : (
              <BellOff size={18} style={{ color: 'var(--text-muted)' }} />
            )}
            <div>
              <div className="umrn-row" style={{ gap: 8 }}>
                <strong style={{ fontSize: '0.9rem' }}>Notification Messages</strong>
                <StatusBadge
                  label={notifEnabled ? 'ON' : 'OFF (Muted)'}
                  tone={notifEnabled ? 'success' : 'neutral'}
                  showDot={false}
                />
              </div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                {notifEnabled
                  ? 'Turn OFF if frequent alert messages feel distracting.'
                  : 'Notifications muted — live tracking & Lost Mode keep working silently.'}
              </div>
            </div>
          </div>
          <SecondaryButton
            size="sm"
            role="switch"
            aria-checked={notifEnabled}
            loading={notifSaving}
            outline={notifEnabled}
            onClick={handleToggleNotifications}
          >
            {notifEnabled ? 'Turn OFF' : 'Turn ON'}
          </SecondaryButton>
        </div>

        <div className="umrn-row umrn-wrap" style={{ gap: 8 }}>
          {FILTERS.map((f) => (
            <SecondaryButton
              key={f.id}
              size="sm"
              outline={filter === f.id}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </SecondaryButton>
          ))}
        </div>

        {loading ? (
          <CardListSkeleton count={3} />
        ) : error ? (
          <ErrorState title="Security feed unavailable" message={error} onRetry={loadEvents} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={events.length === 0 ? ShieldCheck : Bell}
            title={events.length === 0 ? 'All clear' : 'No matching alerts'}
            description="No security or device activity events match the selected filter."
          />
        ) : (
          <div className="umrn-stack-sm">
            {filtered.map((evt) => (
              <NotificationCard key={evt.id} event={evt} />
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
