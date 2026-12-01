import { AlertTriangle, Clock, Crosshair, MapPin, Radio } from 'lucide-react';
import { formatDateTime, formatRelativeTime, LOCATION_FRESHNESS } from '../../data/models/umrnModels';
import { StatusBadge } from './StatusBadge';
import './components.css';

export function LocationCard({ location, title, isLiveOverride }) {
  if (!location || typeof location.latitude !== 'number' || typeof location.longitude !== 'number') {
    return (
      <div className="umrn-location-card">
        <div className="umrn-row-between">
          <div className="umrn-row">
            <MapPin size={18} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
            <strong>{title || 'Location Signal'}</strong>
          </div>
          <StatusBadge label="Unavailable" tone="neutral" />
        </div>
        <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
          No verified coordinates have been reported by this device yet.
        </p>
      </div>
    );
  }

  const isLive = isLiveOverride ?? location.freshness === LOCATION_FRESHNESS.LIVE;
  const isStale = location.freshness === LOCATION_FRESHNESS.STALE;

  return (
    <div className="umrn-location-card">
      <div className="umrn-row-between umrn-wrap">
        <div className="umrn-row">
          {isLive ? (
            <Radio size={18} style={{ color: 'var(--status-success)' }} aria-hidden="true" />
          ) : (
            <MapPin size={18} style={{ color: 'var(--status-warning)' }} aria-hidden="true" />
          )}
          <strong>{title || (isLive ? 'Live Location' : 'Last-Known Location')}</strong>
        </div>
        <div className="umrn-row" style={{ gap: 6 }}>
          <StatusBadge
            label={isLive ? 'LIVE SIGNAL' : isStale ? 'STALE • LAST KNOWN' : 'RECENT • LAST KNOWN'}
            tone={isLive ? 'live' : isStale ? 'stale' : 'recent'}
          />
        </div>
      </div>

      {location.addressLabel && (
        <div style={{ fontSize: '0.9375rem', fontWeight: 600, color: 'var(--text-primary)' }}>
          {location.addressLabel}
        </div>
      )}

      <div className="umrn-device-card__meta">
        <div>
          <span className="umrn-meta-item__label">Coordinates</span>
          <span className="umrn-meta-item__value mono" style={{ fontSize: '0.78rem' }}>
            {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}
          </span>
        </div>
        <div>
          <span className="umrn-meta-item__label">Timestamp</span>
          <span className="umrn-meta-item__value">
            <Clock size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} aria-hidden="true" />
            {formatRelativeTime(location.timestamp)}
          </span>
        </div>
        <div>
          <span className="umrn-meta-item__label">Accuracy</span>
          <span className="umrn-meta-item__value">
            <Crosshair size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} aria-hidden="true" />
            {typeof location.accuracyMeters === 'number' ? `±${Math.round(location.accuracyMeters)} m` : 'Unknown'}
          </span>
        </div>
        <div>
          <span className="umrn-meta-item__label">Source</span>
          <span className="umrn-meta-item__value">{location.source || 'GPS / Network'}</span>
        </div>
      </div>

      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
        Recorded: {formatDateTime(location.timestamp)}
      </div>

      {!isLive && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 10px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--status-warning-bg)',
            color: 'var(--status-warning)',
            fontSize: '0.78rem',
            fontWeight: 500,
          }}
        >
          <AlertTriangle size={15} style={{ flexShrink: 0 }} aria-hidden="true" />
          <span>
            This is a <strong>last-known location</strong>, not a real-time live stream. Refresh or enable Lost Mode to capture the next check-in.
          </span>
        </div>
      )}
    </div>
  );
}
