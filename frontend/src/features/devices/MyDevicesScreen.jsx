import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Smartphone } from 'lucide-react';
import {
  CardListSkeleton,
  DeviceCard,
  EmptyState,
  ErrorState,
  PrimaryButton,
} from '../../core/components';
import { AppShell } from '../../core/navigation/AppShell';
import { getDeviceRepository } from '../../data/repositories';

export function MyDevicesScreen() {
  const navigate = useNavigate();
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDevices = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await getDeviceRepository().listDevices();
      setDevices(list);
    } catch (err) {
      setError(err?.message || 'Unable to load your enrolled devices.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDevices();
  }, [loadDevices]);

  return (
    <AppShell
      title="My Devices"
      subtitle={`${devices.length} enrolled smartphone${devices.length === 1 ? '' : 's'}`}
      rightAction={
        <PrimaryButton size="sm" icon={Plus} onClick={() => navigate('/enroll')}>
          Add Device
        </PrimaryButton>
      }
    >
      <div className="umrn-stack-md animate-fade-up">
        {loading ? (
          <CardListSkeleton count={3} />
        ) : error ? (
          <ErrorState title="Failed to load devices" message={error} onRetry={loadDevices} />
        ) : devices.length === 0 ? (
          <EmptyState
            icon={Smartphone}
            title="No enrolled devices"
            description="Add your primary or family smartphones to monitor protection status and enable recovery."
            actionLabel="Add Device"
            onAction={() => navigate('/enroll')}
          />
        ) : (
          <div className="umrn-grid-auto">
            {devices.map((device) => (
              <DeviceCard
                key={device.deviceId}
                device={device}
                onViewDetails={(id) => navigate(`/devices/${id}`)}
                onLocate={(id) => navigate(`/recover?deviceId=${id}`)}
              />
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
