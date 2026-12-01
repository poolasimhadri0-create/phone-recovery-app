import { Bell, Lock, MapPin, ShieldAlert, ShieldCheck, Smartphone } from 'lucide-react';
import { formatRelativeTime } from '../../data/models/umrnModels';
import { StatusBadge } from './StatusBadge';
import './components.css';

const EVENT_ICON_MAP = {
  LOST_MODE_EVENT: Lock,
  LOST_MODE_ENABLED: Lock,
  DEVICE_OFFLINE: Smartphone,
  DEVICE_ONLINE: ShieldCheck,
  LOCATION_UPDATE: MapPin,
  ACCOUNT_SECURITY: ShieldAlert,
};

const SEVERITY_COLORS = {
  critical: { bg: 'var(--status-danger-bg)', color: 'var(--status-danger)', badge: 'danger' },
  warning: { bg: 'var(--status-warning-bg)', color: 'var(--status-warning)', badge: 'warning' },
  success: { bg: 'var(--status-success-bg)', color: 'var(--status-success)', badge: 'success' },
  info: { bg: 'var(--status-info-bg)', color: 'var(--status-info)', badge: 'info' },
};

export function NotificationCard({ event }) {
  const Icon = EVENT_ICON_MAP[event.type] || Bell;
  const palette = SEVERITY_COLORS[event.severity] || SEVERITY_COLORS.info;

  return (
    <article className="umrn-notif-card">
      <div
        className="umrn-notif-card__icon"
        style={{ background: palette.bg, color: palette.color }}
        aria-hidden="true"
      >
        <Icon size={18} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="umrn-row-between umrn-wrap" style={{ marginBottom: 4 }}>
          <strong style={{ fontSize: '0.9375rem' }}>{event.title}</strong>
          <StatusBadge label={(event.severity || 'info').toUpperCase()} tone={palette.badge} showDot={false} />
        </div>
        {event.description && (
          <p style={{ margin: '0 0 6px', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            {event.description}
          </p>
        )}
        <div className="umrn-row" style={{ gap: 10, fontSize: '0.75rem', color: 'var(--text-muted)' }}>
          <span>{formatRelativeTime(event.timestamp)}</span>
        </div>
      </div>
    </article>
  );
}
