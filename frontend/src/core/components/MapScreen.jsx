import { useEffect, useRef, useState } from 'react';
import { APIProvider, Map, Marker, InfoWindow, useMap } from '@vis.gl/react-google-maps';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AlertTriangle, Layers, MapPinOff, ShieldAlert, WifiOff } from 'lucide-react';
import { envConfig } from '../config/env';
import { formatDateTime, LOCATION_FRESHNESS } from '../../data/models/umrnModels';
import { ErrorState } from './ErrorState';
import { EmptyState } from './EmptyState';
import './components.css';

function CameraController({ position }) {
  const map = useMap();

  useEffect(() => {
    if (!map || !position) return;
    map.panTo(position);
    if ((map.getZoom() || 0) < 15) {
      map.setZoom(16);
    }
  }, [map, position?.lat, position?.lng]);

  return null;
}

function SatelliteStreetLeafletView({ mapTilerApiKey, location, deviceName }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const tileLayersRef = useRef([]);
  const markerRef = useRef(null);
  const circleRef = useRef(null);
  // Default to Google Maps embed when no custom MapTiler key is active so exact local POIs/buildings render cleanly
  const [layerMode, setLayerMode] = useState(mapTilerApiKey ? 'satellite' : 'google'); // 'google' | 'satellite' | 'streets'
  const [mapTilerFailed, setMapTilerFailed] = useState(false);

  const isLive = location.freshness === LOCATION_FRESHNESS.LIVE;

  useEffect(() => {
    if (layerMode === 'google') {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        tileLayersRef.current = [];
        markerRef.current = null;
        circleRef.current = null;
      }
      return undefined;
    }

    if (!containerRef.current || mapRef.current) return undefined;

    const map = L.map(containerRef.current, {
      center: [location.latitude, location.longitude],
      zoom: 17,
      zoomControl: true,
    });
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      tileLayersRef.current = [];
      markerRef.current = null;
      circleRef.current = null;
    };
  }, [layerMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || layerMode === 'google') return;

    tileLayersRef.current.forEach((layer) => layer.remove());
    tileLayersRef.current = [];

    const useMapTiler = Boolean(mapTilerApiKey) && !mapTilerFailed;

    if (useMapTiler) {
      const tileUrl =
        layerMode === 'satellite'
          ? `https://api.maptiler.com/maps/hybrid/{z}/{x}/{y}.jpg?key=${encodeURIComponent(mapTilerApiKey)}`
          : `https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key=${encodeURIComponent(mapTilerApiKey)}`;

      const primary = L.tileLayer(tileUrl, {
        maxZoom: 20,
        tileSize: 512,
        zoomOffset: -1,
        attribution: '&copy; MapTiler &copy; OpenStreetMap contributors',
      });
      primary.on('tileerror', () => {
        setMapTilerFailed(true);
      });
      primary.addTo(map);
      tileLayersRef.current.push(primary);
      return;
    }

    if (layerMode === 'satellite') {
      const esriSat = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 19,
          attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics',
        }
      ).addTo(map);

      const esriLabels = L.tileLayer(
        'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 19 }
      ).addTo(map);

      tileLayersRef.current.push(esriSat, esriLabels);
    } else {
      const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map);
      tileLayersRef.current.push(osm);
    }
  }, [mapTilerApiKey, mapTilerFailed, layerMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || layerMode === 'google') return;

    const latLng = [location.latitude, location.longitude];
    map.flyTo(latLng, Math.max(map.getZoom() || 17, 17), { duration: 0.7 });

    if (markerRef.current) markerRef.current.remove();
    if (circleRef.current) circleRef.current.remove();

    const pinColor = isLive ? '#10b981' : '#f59e0b';
    const icon = L.divIcon({
      className: 'umrn-custom-pin',
      html: `<div style="width:18px;height:18px;border-radius:50%;background:${pinColor};border:3px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.45);"></div>`,
      iconSize: [18, 18],
      iconAnchor: [9, 9],
    });

    const popupHtml = `
      <div style="font-family:Inter,sans-serif;min-width:170px;color:#0f172a;font-size:12px;">
        <div style="font-weight:700;margin-bottom:4px;">${deviceName}</div>
        <div style="font-weight:600;color:${isLive ? '#059669' : '#d97706'};">
          ${isLive ? 'Live Location' : 'Last-Known Location'}
        </div>
        <div style="margin-top:4px;">${formatDateTime(location.timestamp)}</div>
        ${
          typeof location.accuracyMeters === 'number'
            ? `<div>Accuracy: ±${Math.round(location.accuracyMeters)} m</div>`
            : ''
        }
      </div>
    `;

    markerRef.current = L.marker(latLng, { icon }).addTo(map).bindPopup(popupHtml).openPopup();

    if (typeof location.accuracyMeters === 'number' && location.accuracyMeters > 0) {
      circleRef.current = L.circle(latLng, {
        radius: location.accuracyMeters,
        color: pinColor,
        fillColor: pinColor,
        fillOpacity: 0.16,
        weight: 1.5,
      }).addTo(map);
    }
  }, [layerMode, location.latitude, location.longitude, location.timestamp, location.accuracyMeters, deviceName, isLive]);

  const googleEmbedUrl = `https://www.google.com/maps/embed?origin=mfe&pb=!1m3!2m1!1s${Number(
    location.latitude
  )},${Number(location.longitude)}!6i19`;

  return (
    <>
      {layerMode === 'google' ? (
        <iframe
          title={`Google Maps live view for ${deviceName}`}
          src={googleEmbedUrl}
          style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          allowFullScreen
        />
      ) : (
        <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      )}

      {mapTilerApiKey ? (
        <button
          type="button"
          onClick={() => setLayerMode((m) => (m === 'satellite' ? 'streets' : 'satellite'))}
          aria-label={`Switch to ${layerMode === 'satellite' ? 'Street' : 'Satellite'} map view`}
          style={{
            position: 'absolute',
            top: isLive ? 12 : 56,
            right: 12,
            zIndex: 500,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '8px 12px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-strong)',
            background: 'var(--bg-surface)',
            color: 'var(--text-primary)',
            fontSize: '0.8rem',
            fontWeight: 700,
            boxShadow: 'var(--shadow-sm)',
          }}
        >
          <Layers size={15} aria-hidden="true" />
          <span>{layerMode === 'satellite' ? 'Satellite' : 'Streets'}</span>
        </button>
      ) : (
        <div
          role="group"
          aria-label="Map layer mode"
          style={{
            position: 'absolute',
            top: isLive ? 12 : 56,
            right: 12,
            zIndex: 500,
            display: 'inline-flex',
            gap: 4,
            padding: 4,
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-strong)',
            background: 'rgba(15, 23, 42, 0.84)',
            backdropFilter: 'blur(8px)',
            boxShadow: 'var(--shadow-sm)',
          }}
        >
          {[
            { id: 'google', label: 'Google Map' },
            { id: 'satellite', label: 'Satellite' },
            { id: 'streets', label: 'Streets' },
          ].map((tab) => {
            const active = layerMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setLayerMode(tab.id)}
                style={{
                  border: 0,
                  borderRadius: 8,
                  padding: '6px 10px',
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: active ? 'var(--color-primary)' : 'transparent',
                  color: active ? '#ffffff' : '#cbd5e1',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

/**
 * Interactive recovery map supporting:
 * 1. Google Maps SDK (when VITE_GOOGLE_MAPS_API_KEY is configured)
 * 2. MapTiler Satellite/Streets (when VITE_MAPTILER_API_KEY is valid)
 * 3. Free Esri World Imagery Satellite + OpenStreetMap Streets (automatic fallback, zero API key needed)
 * Never invents coordinates.
 */
export function MapScreen({
  location,
  deviceName = 'Selected Device',
  permissionState = 'granted',
  networkError = null,
  onRequestPermission,
  onRetry,
}) {
  const [infoOpen, setInfoOpen] = useState(true);
  const [sdkLoadFailed, setSdkLoadFailed] = useState(false);

  const googleMapsApiKey = envConfig.googleMapsApiKey;
  const mapTilerApiKey = envConfig.mapTilerApiKey;
  const hasValidCoordinates =
    location &&
    typeof location.latitude === 'number' &&
    typeof location.longitude === 'number';

  if (networkError) {
    return (
      <div className="umrn-map-container" style={{ padding: 16, display: 'grid', placeItems: 'center' }}>
        <ErrorState
          title="Network error fetching location"
          message={networkError}
          onRetry={onRetry}
        />
      </div>
    );
  }

  if (permissionState === 'denied' || permissionState === 'permanently_denied') {
    return (
      <div className="umrn-map-container" style={{ padding: 16, display: 'grid', placeItems: 'center' }}>
        <EmptyState
          icon={ShieldAlert}
          title="Location permission denied"
          description="UMRN cannot display or refresh device coordinates without location authorization."
          actionLabel={onRequestPermission ? 'Review Permissions' : undefined}
          onAction={onRequestPermission}
        />
      </div>
    );
  }

  if (!hasValidCoordinates) {
    return (
      <div className="umrn-map-container" style={{ padding: 16, display: 'grid', placeItems: 'center' }}>
        <EmptyState
          icon={MapPinOff}
          title="Location unavailable"
          description={`No verified GPS or network coordinates have been reported for ${deviceName} yet.`}
          actionLabel={onRetry ? 'Refresh Location' : undefined}
          onAction={onRetry}
        />
      </div>
    );
  }

  if (googleMapsApiKey && sdkLoadFailed) {
    return (
      <div className="umrn-map-container" style={{ padding: 16, display: 'grid', placeItems: 'center' }}>
        <ErrorState
          title="Google Maps failed to load"
          message="Verify your VITE_GOOGLE_MAPS_API_KEY and network access to maps.googleapis.com."
          onRetry={() => {
            setSdkLoadFailed(false);
            onRetry?.();
          }}
        />
      </div>
    );
  }

  const position = { lat: location.latitude, lng: location.longitude };
  const isLive = location.freshness === LOCATION_FRESHNESS.LIVE;

  return (
    <div className="umrn-map-container" aria-label={`Interactive map showing ${deviceName}`}>
      {googleMapsApiKey ? (
        <APIProvider
          apiKey={googleMapsApiKey}
          onError={() => setSdkLoadFailed(true)}
        >
          <Map
            defaultCenter={position}
            defaultZoom={16}
            mapId={envConfig.googleMapsMapId || undefined}
            gestureHandling="greedy"
            disableDefaultUI={false}
            style={{ width: '100%', height: '100%' }}
          >
            <CameraController position={position} />
            <Marker
              position={position}
              title={`${deviceName} (${isLive ? 'Live' : 'Last Known'})`}
              onClick={() => setInfoOpen((prev) => !prev)}
            />
            {infoOpen && (
              <InfoWindow position={position} onCloseClick={() => setInfoOpen(false)}>
                <div style={{ color: '#0f172a', minWidth: 180, fontSize: '0.82rem' }}>
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>{deviceName}</div>
                  <div style={{ fontWeight: 600, color: isLive ? '#059669' : '#d97706' }}>
                    {isLive ? 'Live Location' : 'Last-Known Location'}
                  </div>
                  <div style={{ marginTop: 4 }}>{formatDateTime(location.timestamp)}</div>
                  {typeof location.accuracyMeters === 'number' && (
                    <div>Accuracy: ±{Math.round(location.accuracyMeters)} m</div>
                  )}
                </div>
              </InfoWindow>
            )}
          </Map>
        </APIProvider>
      ) : (
        <SatelliteStreetLeafletView
          mapTilerApiKey={mapTilerApiKey}
          location={location}
          deviceName={deviceName}
        />
      )}

      {!isLive && (
        <div
          style={{
            position: 'absolute',
            top: 12,
            left: 12,
            right: 12,
            zIndex: 550,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 12px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--status-warning-bg)',
            border: '1px solid var(--status-warning-border)',
            color: 'var(--status-warning)',
            fontSize: '0.78rem',
            fontWeight: 600,
            boxShadow: 'var(--shadow-sm)',
          }}
        >
          <AlertTriangle size={15} style={{ flexShrink: 0 }} aria-hidden="true" />
          <span>Last-Known Location shown — live tracking resumes when device connects.</span>
        </div>
      )}

      {!navigator.onLine && (
        <div
          style={{
            position: 'absolute',
            bottom: 12,
            right: 12,
            zIndex: 550,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '6px 10px',
            borderRadius: 'var(--radius-full)',
            background: 'var(--status-danger-bg)',
            color: 'var(--status-danger)',
            fontSize: '0.75rem',
            fontWeight: 600,
          }}
        >
          <WifiOff size={13} /> Offline
        </div>
      )}
    </div>
  );
}
