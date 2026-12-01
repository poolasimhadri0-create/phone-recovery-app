import { useCallback, useEffect, useState } from 'react';
import { Bell, ShieldCheck } from 'lucide-react';
import {
  CardListSkeleton,
  EmptyState,
  ErrorState,
  NotificationCard,
  SecondaryButton,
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

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await getSecurityRepository().getSecurityEvents();
      setEvents(data);
    } catch (err) {
      setError(err?.message || 'Unable to load security alerts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  const filtered = filter === 'ALL' ? events : events.filter((e) => e.type === filter);

  return (
    <AppShell title="Security Alerts" subtitle="Real-time protection & activity feed" showBack>
      <div className="umrn-stack-md animate-fade-up">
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
