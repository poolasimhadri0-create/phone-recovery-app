import asyncio
import math
import os
from typing import Optional

import httpx

_GEOCODE_CACHE: dict[tuple[float, float], str] = {}


def _haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def get_cached_address(lat: float, lng: float) -> Optional[str]:
    key = (round(lat, 5), round(lng, 5))
    return _GEOCODE_CACHE.get(key)


def _format_address_parts(parts: list[Optional[str]]) -> Optional[str]:
    seen: list[str] = []
    lowered: set[str] = set()
    for p in parts:
        if not p:
            continue
        cleaned = " ".join(str(p).strip().split())
        if not cleaned:
            continue
        low = cleaned.lower()
        if low in lowered:
            continue
        # Skip duplicate substrings already contained in an existing part
        if any(low in existing for existing in lowered):
            continue
        lowered.add(low)
        seen.append(cleaned)
    return ", ".join(seen)[:240] if seen else None


async def _fetch_nominatim(client: httpx.AsyncClient, lat: float, lng: float) -> dict:
    try:
        resp = await client.get(
            "https://nominatim.openstreetmap.org/reverse",
            params={
                "format": "jsonv2",
                "lat": f"{lat:.6f}",
                "lon": f"{lng:.6f}",
                "zoom": 18,
                "addressdetails": 1,
                "namedetails": 1,
            },
            headers={"User-Agent": "MobileRecoveryUMRN/1.0"},
        )
        if resp.status_code == 200:
            return resp.json() or {}
    except Exception:
        pass
    return {}


async def _fetch_photon(client: httpx.AsyncClient, lat: float, lng: float) -> dict:
    try:
        resp = await client.get(
            "https://photon.komoot.io/reverse",
            params={"lat": f"{lat:.6f}", "lon": f"{lng:.6f}", "limit": 3},
            headers={"User-Agent": "MobileRecoveryUMRN/1.0"},
        )
        if resp.status_code == 200:
            features = (resp.json() or {}).get("features") or []
            for feat in features:
                props = feat.get("properties") or {}
                if props.get("name"):
                    return props
            if features:
                return (features[0] or {}).get("properties") or {}
    except Exception:
        pass
    return {}


async def _fetch_nearest_osm_poi(client: httpx.AsyncClient, lat: float, lng: float) -> Optional[str]:
    """Query Overpass within 40m for exact building/PG/hostel/shop/apartment names."""
    query = (
        f"[out:json][timeout:3];("
        f'node(around:40,{lat:.6f},{lng:.6f})["name"];'
        f'way(around:40,{lat:.6f},{lng:.6f})["name"];'
        f");out center 8;"
    )
    try:
        resp = await client.post(
            "https://overpass-api.de/api/interpreter",
            data={"data": query},
            headers={"User-Agent": "MobileRecoveryUMRN/1.0", "Accept": "application/json"},
        )
        if resp.status_code != 200:
            return None
        elements = (resp.json() or {}).get("elements") or []
        best_name = None
        best_dist = 9999.0
        for el in elements:
            tags = el.get("tags") or {}
            name = (tags.get("name:en") or tags.get("name") or "").strip()
            if not name:
                continue
            # Prefer real POIs / buildings / hostels / PGs / apartments over bare highway names
            if tags.get("highway") and not any(
                k in tags for k in ("amenity", "building", "tourism", "shop", "office", "residential")
            ):
                continue
            elat = el.get("lat") or (el.get("center") or {}).get("lat")
            elng = el.get("lon") or (el.get("center") or {}).get("lon")
            if elat is None or elng is None:
                continue
            dist = _haversine_meters(lat, lng, float(elat), float(elng))
            if dist < best_dist and dist <= 40.0:
                best_dist = dist
                best_name = name
        return best_name
    except Exception:
        return None


def match_saved_place_name(saved_places: list, lat: float, lng: float) -> Optional[str]:
    """Return the closest user-pinned exact place name within its geofence radius."""
    best_name: Optional[str] = None
    best_dist = 1e9
    for place in saved_places or []:
        radius = max(20.0, float(getattr(place, "radius_meters", 90.0) or 90.0))
        dist = _haversine_meters(lat, lng, float(place.latitude), float(place.longitude))
        if dist <= radius and dist < best_dist:
            best_dist = dist
            best_name = str(place.place_name).strip()
    return best_name


async def reverse_geocode_address(lat: float, lng: float) -> Optional[str]:
    """Resolve exact building/PG/landmark + street + area + city from coordinates."""
    key = (round(lat, 5), round(lng, 5))
    if key in _GEOCODE_CACHE:
        return _GEOCODE_CACHE[key]
    if os.getenv("PYTEST_CURRENT_TEST"):
        return None

    try:
        async with httpx.AsyncClient(timeout=2.8) as client:
            nom, phot = await asyncio.gather(
                _fetch_nominatim(client, lat, lng),
                _fetch_photon(client, lat, lng),
            )
            addr = nom.get("address") or {}
            road = addr.get("road") or phot.get("street") or addr.get("pedestrian")
            house = addr.get("house_number") or phot.get("housenumber")
            street_with_num = f"{house} {road}".strip() if house and road else road

            nom_name = (nom.get("name") or "").strip()
            phot_name = (phot.get("name") or "").strip()
            poi_name = (
                addr.get("house_name")
                or addr.get("amenity")
                or addr.get("tourism")
                or addr.get("building")
                or (nom_name if nom_name and nom_name.lower() != (road or "").lower() else None)
                or (phot_name if phot_name and phot_name.lower() != (road or "").lower() else None)
            )
            if not poi_name:
                poi_name = await _fetch_nearest_osm_poi(client, lat, lng)

            area = (
                addr.get("quarter")
                or addr.get("suburb")
                or phot.get("district")
                or addr.get("neighbourhood")
                or phot.get("locality")
            )
            city = addr.get("city") or addr.get("town") or phot.get("city") or addr.get("state_district") or addr.get("state")

            label = _format_address_parts([poi_name, street_with_num, area, city]) or nom.get("display_name")
            if label:
                label = label[:240]
                if len(_GEOCODE_CACHE) > 512:
                    _GEOCODE_CACHE.clear()
                _GEOCODE_CACHE[key] = label
            return label
    except Exception:
        return None


async def resolve_address_from_places(
    saved_places: list,
    lat: float,
    lng: float,
    base_resolver=None,
) -> Optional[str]:
    """Combine user-pinned exact place name (when within radius) with street/area reverse geocode."""
    pinned = match_saved_place_name(saved_places, lat, lng)
    resolver = base_resolver or reverse_geocode_address
    base_label = await resolver(lat, lng)
    if pinned and base_label:
        return _format_address_parts([pinned, base_label])
    return pinned or base_label


async def resolve_address_for_user(
    db,
    owner_id: str,
    lat: float,
    lng: float,
    base_resolver=None,
) -> Optional[str]:
    """Resolve user-pinned exact place + reverse-geocoded street/area for an owner."""
    from sqlalchemy import select
    from app.models.location import SavedPlace

    places = list(
        db.execute(select(SavedPlace).where(SavedPlace.user_id == owner_id)).scalars().all()
    )
    return await resolve_address_from_places(places, lat, lng, base_resolver=base_resolver)
