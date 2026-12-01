import { Battery, Eye, MapPin, ShieldAlert, ShieldCheck, Smartphone } from 'lucide-react';
import { formatRelativeTime, LOCATION_FRESHNESS } from '../../data/models/umrnModels';
import { PrimaryButton } from './PrimaryButton';
import { SecondaryButton } from './SecondaryButton';
import { StatusBadge } from './StatusBadge';
import './components.css';

export function DeviceCard({ device, onViewDetails, onLocate }) {
  const isOnline = device.online;
  const isLostMode = device.lostModeEnabled;
  const freshness = device.lastLocation?.freshness || LOCATION_FRESHNESS.UNAVAILABLE;

  const protectionLabel = isLostMode
    ? 'Lost Mode Active'
    : device.protectionStatus === 'protected'
      ? 'Protected'
      : 'Check Permissions';

  const protectionTone = isLostMode
    ? 'lost_mode'
    : device.protectionStatus === 'protected'
      ? 'protected'
      : 'warning';

  return (
    <article className="umrn-device-card" aria-label={`Device ${device.deviceName}`}>
      <div className="umrn-row-between">
        <div className="umrn-row" style={{ minWidth: 0 }}>
          <div className="umrn-device-card__icon" aria-hidden="true">
            <Smartphone size={22} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {device.deviceName}
            </h3>
            <div className="mono" style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              {device.deviceId}
            </div>
          </div>
        </div>
        <StatusBadge label={isOnline ? 'Online' : 'Offline'} tone={isOnline ? 'online' : 'offline'} />
      </div>

      <div className="umrn-row umrn-wrap" style={{ gap: '8px' }}>
        <StatusBadge label={protectionLabel} tone={protectionTone} showDot={false} />
        {freshness === LOCATION_FRESHNESS.LIVE ? (
          <StatusBadge label="Live Location" tone="live" />
        ) : freshness !== LOCATION_FRESHNESS.UNAVAILABLE ? (
          <StatusBadge label="Last Known Location" tone="stale" />
        ) : (
          <StatusBadge label="No Location Yet" tone="neutral" showDot={false} />
        )}
      </div>

      <div className="umrn-device-card__meta">
        <div>
          <span className="umrn-meta-item__label">Last Seen</span>
          <span className="umrn-meta-item__value">{formatRelativeTime(device.lastSeen)}</span>
        </div>
        <div>
          <span className="umrn-meta-item__label">Location Update</span>
          <span className="umrn-meta-item__value">
            {device.lastLocation?.timestamp ? formatRelativeTime(device.lastLocation.timestamp) : 'Unavailable'}
          </span>
        </div>
        <div>
          <span className="umrn-meta-item__label">Platform</span>
          <span className="umrn-meta-item__value">{device.model || device.platform}</span>
        </div>
        {device.batteryPermitted && typeof device.batteryLevel === 'number' ? (
          <div>
            <span className="umrn-meta-item__label">Battery</span>
            <span className="umrn-meta-item__value" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Battery size={14} aria-hidden="true" />
              {device.batteryLevel}%
            </span>
          </div>
        ) : (
          <div>
            <span className="umrn-meta-item__label">Protection</span>
            <span className="umrn-meta-item__value" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {isLostMode ? <ShieldAlert size={14} /> : <ShieldCheck size={14} />}
              {isLostMode ? 'Locked' : 'Active'}
            </span>
          </div>
        )}
      </div>

      <div className="umrn-row" style={{ gap: '10px' }}>
        <SecondaryButton
          size="sm"
          icon={Eye}
          onClick={() => onViewDetails(device.deviceId)}
          style={{ flex: 1 }}
        >
          View Details
        </SecondaryButton>
        <PrimaryButton
          size="sm"
          icon={MapPin}
          onClick={() => onLocate(device.deviceId)}
          style={{ flex: 1 }}
        >
          Locate
        </PrimaryButton>
      </div>
    </article>
  );
}
