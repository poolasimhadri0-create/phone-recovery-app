import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Bluetooth,
  Crosshair,
  ExternalLink,
  History,
  MapPin,
  MessageSquare,
  Navigation,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import {
  CardListSkeleton,
  EmptyState,
  ErrorState,
  LocationCard,
  MapScreen,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  TextInput,
} from '../../core/components';
import { AppShell } from '../../core/navigation/AppShell';
import {
  getPermissionBlockedHint,
  PERMISSION_STATE,
  requestLocationPermissionExplicit,
} from '../../core/permissions/permissionManager';
import { hasLocalDevicePrivateKey } from '../../core/crypto/deviceCrypto';
import { formatRelativeTime, LOCATION_FRESHNESS } from '../../data/models/umrnModels';
import { getDeviceRepository } from '../../data/repositories';

export function RecoverMapScreen() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedParam = searchParams.get('deviceId');

  const [devices, setDevices] = useState([]);
  const [selectedId, setSelectedId] = useState(selectedParam || '');
  const [location, setLocation] = useState(null);
  const [permissionNotice, setPermissionNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [locating, setLocating] = useState(false);
  const [networkError, setNetworkError] = useState('');
  const [bleCrowdSpot, setBleCrowdSpot] = useState(null);
  const [pinEditorOpen, setPinEditorOpen] = useState(false);
  const [pinPlaceName, setPinPlaceName] = useState('');
  const [pinSaving, setPinSaving] = useState(false);
  const [pinNotice, setPinNotice] = useState('');
  const locateRunRef = useRef(0);
  const mountedRef = useRef(true);

  const fetchLatestBleSpot = useCallback(async (device) => {
    if (!device?.deviceId) return null;
    const repo = getDeviceRepository();
    if (typeof repo.getOfflineDiscoveryReports !== 'function') return null;
    const reports = await repo
      .getOfflineDiscoveryReports(device.deviceId, device.bleBeaconId)
      .catch(() => []);
    const valid = reports.find(
      (r) => typeof r?.approx_latitude === 'number' && typeof r?.approx_longitude === 'number'
    );
    if (!valid) return null;
    return {
      id: `ble-${valid.id || valid.observed_at}`,
      latitude: valid.approx_latitude,
      longitude: valid.approx_longitude,
      accuracyMeters: 25,
      timestamp: valid.observed_at,
      serverReceivedAt: valid.observed_at,
      source: 'Bluetooth Crowd Proximity (Unverified Helper Spot)',
      provenanceTrust: 'unverified_crowd_ble',
      signatureVerified: false,
      freshness: LOCATION_FRESHNESS.RECENT,
      is_live: false,
      is_stale: false,
      isBleCrowdEstimate: true,
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      locateRunRef.current += 1;
    };
  }, []);

  const selectedDevice = devices.find((d) => d.deviceId === selectedId) || devices[0] || null;

  const loadDevicesAndLocation = useCallback(async () => {
    setLoading(true);
    setNetworkError('');
    try {
      const list = await getDeviceRepository().listDevices();
      setDevices(list);

      const target = list.find((d) => d.deviceId === selectedParam) || list[0];
      if (target) {
        setSelectedId(target.deviceId);
        const [lastLoc, bleSpot] = await Promise.all([
          getDeviceRepository()
            .getLastLocation(target.deviceId)
            .catch(() => target.lastLocation || null),
          fetchLatestBleSpot(target),
        ]);
        setBleCrowdSpot(bleSpot);
        setLocation(lastLoc || bleSpot);
      }
    } catch (err) {
      setNetworkError(err?.message || 'Network failure while contacting UMRN location service.');
    } finally {
      setLoading(false);
    }
  }, [selectedParam]);

  useEffect(() => {
    loadDevicesAndLocation();
  }, [loadDevicesAndLocation]);

  const handleSelectDevice = async (deviceId) => {
    setSelectedId(deviceId);
    setSearchParams({ deviceId });
    setNetworkError('');
    setPermissionNotice('');
    setRefreshing(true);
    try {
      const targetDev = devices.find((d) => d.deviceId === deviceId) || { deviceId };
      const [lastLoc, bleSpot] = await Promise.all([
        getDeviceRepository().getLastLocation(deviceId),
        fetchLatestBleSpot(targetDev),
      ]);
      setBleCrowdSpot(bleSpot);
      setLocation(lastLoc || bleSpot);
    } catch (err) {
      setNetworkError(err?.message || 'Unable to fetch location for selected device.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleRefreshLocation = async () => {
    if (!selectedDevice) return;
    setRefreshing(true);
    setNetworkError('');
    try {
      const [fresh, bleSpot] = await Promise.all([
        getDeviceRepository().getLastLocation(selectedDevice.deviceId),
        fetchLatestBleSpot(selectedDevice),
      ]);
      setBleCrowdSpot(bleSpot);
      setLocation(fresh || bleSpot);
    } catch (err) {
      setNetworkError(err?.message || 'Failed to refresh device location.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleReviewPermission = async () => {
    if (!selectedDevice) return;
    setPermissionNotice('');
    setNetworkError('');
    setLocating(true);
    try {
      const res = await requestLocationPermissionExplicit();
      if (res.state !== PERMISSION_STATE.GRANTED) {
        setPermissionNotice(res.message || getPermissionBlockedHint('location'));
        return;
      }

      const repo = getDeviceRepository();
      const updated = await repo.updatePermissions(selectedDevice.deviceId, {
        locationGranted: true,
        notificationsGranted: true,
        batteryPermitted: selectedDevice.batteryPermitted,
      });
      setDevices((prev) => prev.map((d) => (d.deviceId === updated.deviceId ? updated : d)));

      if (res.coords && hasLocalDevicePrivateKey(selectedDevice.deviceId)) {
        const reported = await repo.reportLocation(selectedDevice.deviceId, res.coords);
        setLocation(reported);
      } else if (res.permissionOnly && res.message) {
        setPermissionNotice(res.message);
      }
    } catch (err) {
      setNetworkError(err?.message || 'Could not update device location permissions.');
    } finally {
      setLocating(false);
    }
  };

  const handleLocateMyPhone = async () => {
    if (!selectedDevice) return;
    const runId = ++locateRunRef.current;
    setLocating(true);
    setNetworkError('');
    setPermissionNotice('');
    try {
      const repo = getDeviceRepository();
      const hasLocalKey = hasLocalDevicePrivateKey(selectedDevice.deviceId);
      if (hasLocalKey && !selectedDevice.locationPermitted) {
        await handleReviewPermission();
        return;
      }

      // If this browser holds the enrolled device private key, capture explicit GPS/Wi-Fi & report signed update
      if (hasLocalKey) {
        const permRes = await requestLocationPermissionExplicit();
        if (permRes.state === PERMISSION_STATE.GRANTED) {
          if (permRes.coords) {
            const reported = await repo.reportLocation(selectedDevice.deviceId, permRes.coords);
            setLocation(reported);
            setDevices((prev) =>
              prev.map((d) =>
                d.deviceId === selectedDevice.deviceId
                  ? { ...d, online: true, lastSeen: reported?.timestamp || new Date().toISOString() }
                  : d
              )
            );
            setPermissionNotice(`Live GPS updated for "${selectedDevice.deviceName}".`);
            return;
          }
          setPermissionNotice(
            permRes.message ||
              'Browser permission is granted, though live coordinates could not be resolved right now.'
          );
          const fresh = await repo.getLastLocation(selectedDevice.deviceId);
          setLocation(fresh);
          return;
        }
        setPermissionNotice(
          permRes.state === PERMISSION_STATE.SERVICES_DISABLED
            ? `Location Services unavailable on this device (${permRes.message || 'turn ON OS Location settings'}).`
            : permRes.message || getPermissionBlockedHint('location')
        );
        return;
      }

      const previousTimestamp =
        location?.serverReceivedAt || location?.timestamp || selectedDevice?.lastSeen || null;

      // Cross-device recovery ping (Phone #2 -> Backend -> Phone #1 via live WebSocket / FCM / Heartbeat)
      const pingResult = await repo.requestRemoteLocate(selectedDevice.deviceId);
      const initialLocation =
        pingResult?.lastLocation || (await repo.getLastLocation(selectedDevice.deviceId).catch(() => null));
      if (initialLocation) {
        setLocation(initialLocation);
      }

      const baselineTs =
        initialLocation?.serverReceivedAt || initialLocation?.timestamp || previousTimestamp;

      if (!selectedDevice.locationPermitted) {
        setPermissionNotice(
          `Location permission appears disabled on "${selectedDevice.deviceName}". Sending wake-up check anyway — ensure Location is ON in the Mobile Recovery app on that phone.`
        );
      } else {
        setPermissionNotice(
          pingResult?.note ||
            `Locate signal sent to "${selectedDevice.deviceName}" — waiting for fresh GPS...`
        );
      }

      // Poll up to 12 seconds for Phone #1's live GPS response
      for (let attempt = 0; attempt < 6; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (!mountedRef.current || locateRunRef.current !== runId) return;

        const [updatedLoc, updatedDev] = await Promise.all([
          repo.getLastLocation(selectedDevice.deviceId).catch(() => null),
          repo.getDevice(selectedDevice.deviceId).catch(() => null),
        ]);
        if (!mountedRef.current || locateRunRef.current !== runId) return;

        if (updatedDev) {
          setDevices((prev) =>
            prev.map((d) => (d.deviceId === updatedDev.deviceId ? updatedDev : d))
          );
        }

        if (updatedLoc) {
          const updatedTs = updatedLoc.serverReceivedAt || updatedLoc.timestamp || null;
          const moved =
            initialLocation &&
            (updatedLoc.latitude !== initialLocation.latitude ||
              updatedLoc.longitude !== initialLocation.longitude);
          if (!baselineTs || (updatedTs && updatedTs !== baselineTs) || moved) {
            setLocation(updatedLoc);
            setDevices((prev) =>
              prev.map((d) =>
                d.deviceId === selectedDevice.deviceId
                  ? {
                      ...d,
                      online: true,
                      lastSeen: updatedLoc.timestamp || d.lastSeen,
                    }
                  : d
              )
            );
            setPermissionNotice(`Live GPS location updated for "${selectedDevice.deviceName}".`);
            return;
          }
        }
      }

      if (!mountedRef.current || locateRunRef.current !== runId) return;
      const bleSpot = await fetchLatestBleSpot(selectedDevice);
      if (!mountedRef.current || locateRunRef.current !== runId) return;
      setBleCrowdSpot(bleSpot);
      if (bleSpot && !initialLocation) {
        setLocation(bleSpot);
        setPermissionNotice(
          `Spotted nearby via Bluetooth Crowd Network! Showing approximate proximity from a helper phone.`
        );
      } else if (!initialLocation) {
        setPermissionNotice(
          `No GPS report received from "${selectedDevice.deviceName}" yet. Open Mobile Recovery once on that phone and verify Location ("Allow all the time") and internet are ON.`
        );
      }
    } catch (err) {
      setNetworkError(err?.message || 'Could not reach device location endpoint.');
    } finally {
      if (mountedRef.current && locateRunRef.current === runId) {
        setLocating(false);
      }
    }
  };

  const handleActivateOnThisPhone = async () => {
    if (!selectedDevice) return;
    setLocating(true);
    setNetworkError('');
    setPermissionNotice('');
    try {
      const repo = getDeviceRepository();
      const permRes = await requestLocationPermissionExplicit();
      const granted = permRes.state === PERMISSION_STATE.GRANTED;
      const updated = await repo.bindCurrentDevice(selectedDevice.deviceId, granted);
      setDevices((prev) => prev.map((d) => (d.deviceId === updated.deviceId ? updated : d)));

      if (granted && permRes.coords) {
        const reported = await repo.reportLocation(selectedDevice.deviceId, permRes.coords);
        setLocation(reported);
        setDevices((prev) =>
          prev.map((d) =>
            d.deviceId === selectedDevice.deviceId
              ? { ...d, online: true, lastSeen: reported?.timestamp || new Date().toISOString() }
              : d
          )
        );
        setPermissionNotice(`Live GPS connected for "${selectedDevice.deviceName}".`);
      } else {
        setPermissionNotice(
          permRes.message ||
            `"${selectedDevice.deviceName}" linked to this device. Allow Location to capture GPS coordinates.`
        );
      }
    } catch (err) {
      setNetworkError(err?.message || 'Unable to link this phone for live tracking.');
    } finally {
      setLocating(false);
    }
  };

  const handleSaveExactPlace = async (e) => {
    e.preventDefault();
    if (!hasCoords || !pinPlaceName.trim() || !selectedDevice) return;
    setPinSaving(true);
    setPinNotice('');
    try {
      const repo = getDeviceRepository();
      await repo.saveExactPlace({
        placeName: pinPlaceName.trim(),
        latitude: location.latitude,
        longitude: location.longitude,
        radiusMeters: 90,
      });
      const updatedLoc = await repo.getLastLocation(selectedDevice.deviceId).catch(() => null);
      if (updatedLoc) {
        setLocation(updatedLoc);
      } else {
        setLocation((prev) =>
          prev ? { ...prev, addressLabel: pinPlaceName.trim() } : prev
        );
      }
      setPinNotice(`Saved exact location name "${pinPlaceName.trim()}" for this GPS spot.`);
      setPinEditorOpen(false);
      setPinPlaceName('');
    } catch (err) {
      setPinNotice(err?.message || 'Could not save exact place name.');
    } finally {
      setPinSaving(false);
    }
  };

  const hasCoords =
    location && typeof location.latitude === 'number' && typeof location.longitude === 'number';
  const directionsUrl = hasCoords
    ? `https://www.google.com/maps/dir/?api=1&destination=${location.latitude},${location.longitude}`
    : null;

  return (
    <AppShell title="Recover Device" subtitle="Interactive Satellite & Google Maps Recovery">
      {loading ? (
        <CardListSkeleton count={2} />
      ) : networkError && devices.length === 0 ? (
        <ErrorState title="Recovery screen unavailable" message={networkError} onRetry={loadDevicesAndLocation} />
      ) : devices.length === 0 ? (
        <EmptyState
          icon={Smartphone}
          title="No enrolled devices to locate"
          description="Enroll a smartphone first so UMRN can display its verified live or last-known location."
          actionLabel="Enroll Smartphone"
          onAction={() => navigate('/enroll')}
        />
      ) : (
        <div className="umrn-stack-md animate-fade-up">
          {/* Device Selector */}
          <div className="umrn-card" style={{ padding: 14 }}>
            <div className="umrn-row-between umrn-wrap">
              <div style={{ flex: '1 1 min(200px, 100%)', minWidth: 0 }}>
                <label htmlFor="recover-device-select" className="umrn-field__label" style={{ display: 'block', marginBottom: 6 }}>
                  Target Smartphone
                </label>
                <select
                  id="recover-device-select"
                  value={selectedDevice?.deviceId || ''}
                  onChange={(e) => handleSelectDevice(e.target.value)}
                  className="umrn-field__control"
                  style={{ width: '100%' }}
                >
                  {devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.deviceName} ({d.online ? 'Online' : 'Offline'})
                    </option>
                  ))}
                </select>
              </div>
              {selectedDevice && (
                <div className="umrn-row" style={{ gap: 8 }}>
                  <StatusBadge
                    label={selectedDevice.online ? 'Online' : 'Offline'}
                    tone={selectedDevice.online ? 'online' : 'offline'}
                  />
                  <StatusBadge
                    label={
                      location?.freshness === LOCATION_FRESHNESS.LIVE
                        ? 'Live'
                        : location?.freshness === LOCATION_FRESHNESS.UNAVAILABLE || !location
                          ? 'Unavailable'
                          : 'Last Known'
                    }
                    tone={
                      location?.freshness === LOCATION_FRESHNESS.LIVE
                        ? 'live'
                        : location?.freshness === LOCATION_FRESHNESS.UNAVAILABLE || !location
                          ? 'neutral'
                          : 'stale'
                    }
                  />
                </div>
              )}
            </div>
            {selectedDevice && !hasLocalDevicePrivateKey(selectedDevice.deviceId) && (
              <div
                style={{
                  marginTop: 12,
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-surface-subtle)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', flex: '1 1 200px' }}>
                  Viewing from this phone? Connect this app install to turn <strong>{selectedDevice.deviceName}</strong> Online & send live GPS.
                </span>
                <SecondaryButton size="sm" loading={locating} onClick={handleActivateOnThisPhone}>
                  Activate Live GPS on This Phone
                </SecondaryButton>
              </div>
            )}
          </div>

          {permissionNotice && (
            <div
              role="alert"
              style={{
                padding: '10px 14px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--status-warning-bg)',
                border: '1px solid var(--status-warning-border)',
                color: 'var(--status-warning)',
                fontSize: '0.84rem',
              }}
            >
              {permissionNotice}
            </div>
          )}

          {bleCrowdSpot && (
            <div
              className="umrn-row-between umrn-wrap"
              style={{
                padding: '10px 14px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--status-info-bg)',
                border: '1px solid var(--status-info-border)',
                color: 'var(--text-primary)',
                fontSize: '0.82rem',
                gap: 10,
              }}
            >
              <div className="umrn-row" style={{ gap: 8, flex: '1 1 220px' }}>
                <Bluetooth size={16} style={{ color: 'var(--color-primary)', flexShrink: 0 }} />
                <span>
                  <strong>Bluetooth Crowd Sighting ({formatRelativeTime(bleCrowdSpot.timestamp)}):</strong>{' '}
                  Nearby offline proximity spotted ({bleCrowdSpot.latitude.toFixed(5)},{' '}
                  {bleCrowdSpot.longitude.toFixed(5)}).
                </span>
              </div>
              {location?.id !== bleCrowdSpot.id && (
                <SecondaryButton size="sm" onClick={() => setLocation(bleCrowdSpot)}>
                  Show BLE Spot on Map
                </SecondaryButton>
              )}
            </div>
          )}

          {/* Interactive Recovery Map */}
          <MapScreen
            location={location}
            deviceName={selectedDevice?.deviceName}
            permissionState={
              selectedDevice && !selectedDevice.locationPermitted
                ? PERMISSION_STATE.DENIED
                : PERMISSION_STATE.GRANTED
            }
            networkError={networkError || null}
            onRequestPermission={handleReviewPermission}
            onRetry={handleRefreshLocation}
          />

          {/* Action Controls */}
          <div className="umrn-grid-2">
            <PrimaryButton icon={Crosshair} loading={locating} onClick={handleLocateMyPhone}>
              Locate My Phone
            </PrimaryButton>
            <SecondaryButton icon={RefreshCw} loading={refreshing} onClick={handleRefreshLocation}>
              Refresh Location
            </SecondaryButton>
          </div>

          <div className="umrn-grid-2">
            {directionsUrl ? (
              <a
                href={directionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="umrn-btn umrn-btn--outline"
              >
                <Navigation size={17} aria-hidden="true" />
                <span>Open Directions in Google Maps</span>
                <ExternalLink size={14} aria-hidden="true" />
              </a>
            ) : (
              <SecondaryButton disabled icon={Navigation}>
                Directions Unavailable
              </SecondaryButton>
            )}

            {selectedDevice && (
              <SecondaryButton
                icon={History}
                onClick={() => navigate(`/history/${selectedDevice.deviceId}`)}
              >
                Location History
              </SecondaryButton>
            )}
          </div>

          {selectedDevice && !selectedDevice.online && (
            <a
              href={`sms:?body=${encodeURIComponent(selectedDevice.offlineSmsKeyword || 'LOCATE')}`}
              className="umrn-btn umrn-btn--outline"
              style={{ width: '100%' }}
            >
              <MessageSquare size={17} aria-hidden="true" />
              <span>
                Send Offline SMS ({selectedDevice.offlineSmsKeyword || 'LOCATE'}) from Trusted Phone
              </span>
            </a>
          )}

          {/* Device & Location Telemetry Card */}
          {selectedDevice && (
            <section className="umrn-card umrn-stack-sm">
              <div className="umrn-row-between">
                <strong>{selectedDevice.deviceName}</strong>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Last seen: {formatRelativeTime(selectedDevice.lastSeen)}
                </span>
              </div>
              <LocationCard location={location} />
              {hasCoords && (
                <div
                  style={{
                    marginTop: 6,
                    paddingTop: 10,
                    borderTop: '1px solid var(--border-subtle)',
                  }}
                >
                  {!pinEditorOpen ? (
                    <div className="umrn-row-between umrn-wrap" style={{ gap: 8 }}>
                      <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                        Building/PG name missing on public map? Pin your exact place name here.
                      </span>
                      <SecondaryButton
                        size="sm"
                        icon={MapPin}
                        onClick={() => {
                          setPinNotice('');
                          setPinEditorOpen(true);
                        }}
                      >
                        Pin Exact Place Name
                      </SecondaryButton>
                    </div>
                  ) : (
                    <form onSubmit={handleSaveExactPlace} className="umrn-stack-sm">
                      <TextInput
                        id="exact-place-name"
                        label="Exact Building / PG / Home Name for These Coordinates"
                        placeholder="e.g. Thanish PG for Gents"
                        value={pinPlaceName}
                        onChange={(e) => setPinPlaceName(e.target.value)}
                      />
                      <div className="umrn-row" style={{ gap: 8 }}>
                        <PrimaryButton type="submit" size="sm" loading={pinSaving} disabled={pinPlaceName.trim().length < 2}>
                          Save Exact Place
                        </PrimaryButton>
                        <SecondaryButton type="button" size="sm" onClick={() => setPinEditorOpen(false)}>
                          Cancel
                        </SecondaryButton>
                      </div>
                    </form>
                  )}
                  {pinNotice && (
                    <div style={{ marginTop: 8, fontSize: '0.78rem', fontWeight: 600, color: 'var(--status-success)' }}>
                      {pinNotice}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </AppShell>
  );
}
