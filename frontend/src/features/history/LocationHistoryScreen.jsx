import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Clock, Crosshair, MapPin, Radio } from 'lucide-react';
import {
  CardListSkeleton,
  EmptyState,
  ErrorState,
  MapScreen,
  StatusBadge,
} from '../../core/components';
import { AppShell } from '../../core/navigation/AppShell';
import { formatDateTime, LOCATION_FRESHNESS } from '../../data/models/umrnModels';
import { getDeviceRepository } from '../../data/repositories';

export function LocationHistoryScreen() {
  const { deviceId } = useParams();
  const [history, setHistory] = useState([]);
  const [selectedLoc, setSelectedLoc] = useState(null);
  const [device, setDevice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const repo = getDeviceRepository();
      const [dev, items] = await Promise.all([
        repo.getDevice(deviceId),
        repo.getLocationHistory(deviceId),
      ]);
      setDevice(dev);
      setHistory(items);
      setSelectedLoc(items[0] || null);
    } catch (err) {
      setError(err?.message || 'Unable to load location history.');
    } finally {
      setLoading(false);
    }
  }, [deviceId]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  return (
    <AppShell
      title="Location History"
      subtitle={device ? device.deviceName : 'Authorized Backend Timeline'}
      showBack
    >
      {loading ? (
        <CardListSkeleton count={3} />
      ) : error ? (
        <ErrorState title="History unavailable" message={error} onRetry={loadHistory} />
      ) : history.length === 0 ? (
        <EmptyState
          icon={MapPin}
          title="No location history recorded"
          description="Only authorized coordinates returned by the UMRN backend API are displayed here."
        />
      ) : (
        <div className="umrn-stack-md animate-fade-up">
          {/* Interactive Map Preview of Selected Timeline Entry */}
          <MapScreen
            location={selectedLoc}
            deviceName={device?.deviceName || 'Device'}
            onRetry={loadHistory}
          />

          <section className="umrn-stack-sm" aria-label="Location Timeline">
            <h2 className="umrn-section-title">Location Timeline ({history.length})</h2>
            {history.map((entry, idx) => {
              const isSelected = selectedLoc?.id === entry.id;
              const isLive = entry.freshness === LOCATION_FRESHNESS.LIVE;
              return (
                <button
                  key={entry.id || idx}
                  type="button"
                  onClick={() => setSelectedLoc(entry)}
                  className="umrn-card"
                  style={{
                    textAlign: 'left',
                    borderColor: isSelected ? 'var(--color-primary)' : 'var(--border-subtle)',
                    boxShadow: isSelected ? '0 0 0 2px var(--color-primary-soft)' : 'var(--shadow-xs)',
                  }}
                >
                  <div className="umrn-row-between umrn-wrap" style={{ marginBottom: 8 }}>
                    <div className="umrn-row" style={{ gap: 8 }}>
                      {isLive ? (
                        <Radio size={16} style={{ color: 'var(--status-success)' }} />
                      ) : (
                        <MapPin size={16} style={{ color: 'var(--status-warning)' }} />
                      )}
                      <strong>{entry.addressLabel || 'Recorded Coordinate'}</strong>
                    </div>
                    <div className="umrn-row" style={{ gap: 6 }}>
                      <StatusBadge
                        label={isLive ? 'LIVE' : entry.freshness}
                        tone={isLive ? 'live' : entry.freshness === LOCATION_FRESHNESS.RECENT ? 'recent' : 'stale'}
                      />
                    </div>
                  </div>

                  <div className="umrn-row umrn-wrap" style={{ gap: 16, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    <span className="umrn-row" style={{ gap: 5 }}>
                      <Clock size={14} /> {formatDateTime(entry.timestamp)}
                    </span>
                    <span className="umrn-row" style={{ gap: 5 }}>
                      <Crosshair size={14} />{' '}
                      {typeof entry.accuracyMeters === 'number' ? `±${Math.round(entry.accuracyMeters)} m` : 'Unknown accuracy'}
                    </span>
                    <span>Source: {entry.source}</span>
                  </div>
                </button>
              );
            })}
          </section>
        </div>
      )}
    </AppShell>
  );
}
