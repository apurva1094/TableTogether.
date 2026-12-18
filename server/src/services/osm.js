// Restaurant + area search using Geoapify (OpenStreetMap-based data, stable servers, free key).
// Exports keep the same names as before so the rest of the app works unchanged.

export class HttpError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

const USER_AGENT = 'TableTogether/1.2 (group restaurant discovery; student project)';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const apiKey = () => process.env.GEOAPIFY_API_KEY?.trim();

function requireKey() {
  if (!apiKey()) throw new HttpError('GEOAPIFY_API_KEY is missing in server/.env. Get a free key at geoapify.com and add it.', 500);
}

async function geoFetch(url, what) {
  let lastReason = 'no response';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(20000) });
      if (res.status === 401 || res.status === 403) throw new HttpError('Geoapify rejected the API key. Check GEOAPIFY_API_KEY in server/.env.', 500);
      if (res.status === 429 || res.status >= 500) { lastReason = `HTTP ${res.status}`; await wait(1500 * (attempt + 1)); continue; }
      if (!res.ok) throw new HttpError(`${what} failed (HTTP ${res.status}).`);
      return await res.json();
    } catch (e) {
      if (e instanceof HttpError) throw e;
      lastReason = e.name === 'TimeoutError' ? 'request timed out' : e.message;
      await wait(1000);
    }
  }
  throw new HttpError(`${what} is not responding (${lastReason}). Please try again in a minute.`, 503);
}

// ---------- Area -> coordinates ----------
const geocodeCache = new Map();

export async function geocodeArea(area) {
  const key = String(area || '').trim().toLowerCase();
  if (!key) return null;
  if (geocodeCache.has(key)) return geocodeCache.get(key);
  requireKey();

  const url = new URL('https://api.geoapify.com/v1/geocode/search');
  url.searchParams.set('text', area);
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', '1');
  url.searchParams.set('apiKey', apiKey());
  const codes = process.env.GEOCODE_COUNTRYCODES?.trim();
  if (codes) url.searchParams.set('filter', `countrycode:${codes.toLowerCase()}`);

  const data = await geoFetch(url, 'Area search');
  const r = data?.results?.[0];
  const result = r && Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lon))
    ? { latitude: Number(r.lat), longitude: Number(r.lon), displayName: r.formatted }
    : null;
  if (result) geocodeCache.set(key, result);
  return result;
}

// ---------- Restaurants ----------
const OSM_TYPES = { n: 'node', w: 'way', r: 'relation' };

function categoryToAmenity(categories = []) {
  const c = categories.join(',');
  if (c.includes('catering.cafe')) return 'cafe';
  if (c.includes('catering.fast_food')) return 'fast_food';
  if (c.includes('catering.food_court')) return 'food_court';
  return 'restaurant';
}

// Convert a Geoapify feature into the OSM-like element the scoring code expects.
function toElement(feature) {
  const p = feature?.properties || {};
  const raw = p.datasource?.raw || {};
  const name = p.name || raw.name;
  const lat = Number(p.lat ?? feature?.geometry?.coordinates?.[1]);
  const lon = Number(p.lon ?? feature?.geometry?.coordinates?.[0]);
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const cuisineRaw = raw.cuisine || p.catering?.cuisine || '';
  const cuisine = String(cuisineRaw).split(/[;,]/).map(s => s.trim()).filter(Boolean).join(';');
  const tags = {
    ...raw,
    name,
    amenity: ['restaurant', 'cafe', 'fast_food', 'food_court'].includes(raw.amenity) ? raw.amenity : categoryToAmenity(p.categories),
    ...(cuisine ? { cuisine } : {}),
    ...(p.website && !raw.website ? { website: p.website } : {}),
    ...(p.contact?.phone && !raw.phone ? { phone: p.contact.phone } : {}),
    ...(p.opening_hours && !raw.opening_hours ? { opening_hours: p.opening_hours } : {}),
    ...(!raw['addr:full'] && p.formatted ? { 'addr:full': p.formatted } : {})
  };
  const osmType = OSM_TYPES[raw.osm_type];
  return osmType && raw.osm_id
    ? { type: osmType, id: raw.osm_id, lat, lon, tags }
    : { type: 'place', id: p.place_id || `${lat},${lon}`, lat, lon, tags };
}

async function searchCenter(center, radiusM) {
  const url = new URL('https://api.geoapify.com/v2/places');
  url.searchParams.set('categories', 'catering.restaurant,catering.cafe,catering.fast_food,catering.food_court');
  url.searchParams.set('filter', `circle:${center.longitude},${center.latitude},${Math.round(radiusM)}`);
  url.searchParams.set('bias', `proximity:${center.longitude},${center.latitude}`);
  url.searchParams.set('limit', '100');
  url.searchParams.set('apiKey', apiKey());
  const data = await geoFetch(url, 'Restaurant search');
  return Array.isArray(data?.features) ? data.features : [];
}

const cache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;

export async function findRestaurants(centers, radiiKm = [3, 8, 15], { minResults = 12 } = {}) {
  requireKey();
  const key = JSON.stringify([centers.map(c => [c.latitude.toFixed(3), c.longitude.toFixed(3)]), radiiKm]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  let elements = [];
  let usedKm = radiiKm[0];
  for (const km of radiiKm) {
    const byId = new Map();
    for (const c of centers) {
      const features = await searchCenter(c, km * 1000);
      for (const f of features) {
        const el = toElement(f);
        if (el) byId.set(`${el.type}/${el.id}`, el);
      }
      await wait(250); // stay well under the free plan's 5 requests/second
    }
    elements = [...byId.values()];
    usedKm = km;
    if (elements.length >= minResults) break;
  }
  const value = { elements, radiusKm: usedKm };
  if (cache.size > 50) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), value });
  return value;
}

export function osmAddress(tags = {}) {
  return tags['addr:full'] || [
    tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb'],
    tags['addr:city'], tags['addr:state'], tags['addr:postcode']
  ].filter(Boolean).join(', ');
}

export function haversineKm(aLat, aLon, bLat, bLon) {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad, dLon = (bLon - aLon) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}