// OpenStreetMap access: Nominatim (area -> coordinates) and Overpass (nearby restaurants).
// Both are free public services with usage policies, so requests are cached, spaced out,
// time-limited, and Overpass falls back to mirror servers when the main one is busy.

export class HttpError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

const USER_AGENT = 'TableTogether/1.1 (group restaurant discovery; student project)';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const overpassEndpoints = () =>
  (process.env.OVERPASS_URLS ||
    'https://overpass-api.de/api/interpreter,https://overpass.kumi.systems/api/interpreter,https://overpass.private.coffee/api/interpreter,https://overpass.openstreetmap.fr/api/interpreter')
    .split(',').map(s => s.trim()).filter(Boolean);

// ---------- Nominatim ----------
const geocodeCache = new Map();
let nominatimQueue = Promise.resolve();
let lastNominatimAt = 0;

export function geocodeArea(area) {
  const key = String(area || '').trim().toLowerCase();
  if (!key) return Promise.resolve(null);
  if (geocodeCache.has(key)) return Promise.resolve(geocodeCache.get(key));

  const task = nominatimQueue.then(async () => {
    if (geocodeCache.has(key)) return geocodeCache.get(key);
    // Nominatim policy: at most one request per second.
    const delay = 1100 - (Date.now() - lastNominatimAt);
    if (lastNominatimAt && delay > 0) await wait(delay);

    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('q', area);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '1');
    if (process.env.GEOCODE_COUNTRYCODES?.trim()) url.searchParams.set('countrycodes', process.env.GEOCODE_COUNTRYCODES.trim());

    let response;
    try {
      response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(12000)
      });
    } catch (e) {
      throw new HttpError('Could not reach the OpenStreetMap area search. Check your internet connection or use "Detect my location".');
    } finally {
      lastNominatimAt = Date.now();
    }
    if (!response.ok) throw new HttpError(`Area search failed (HTTP ${response.status}). Try again or use "Detect my location".`);
    const rows = await response.json();
    const result = rows?.[0]
      ? { latitude: Number(rows[0].lat), longitude: Number(rows[0].lon), displayName: rows[0].display_name }
      : null;
    if (result) geocodeCache.set(key, result);
    return result;
  });
  nominatimQueue = task.catch(() => null); // a failure must not block the queue
  return task;
}

// ---------- Overpass ----------
const AMENITY_FILTER = '["amenity"~"^(restaurant|cafe|fast_food|food_court)$"]["name"]';

export function buildOverpassQuery(centers, radiusM) {
  const clauses = centers
    .map(c => `nwr${AMENITY_FILTER}(around:${Math.round(radiusM)},${c.latitude},${c.longitude});`)
    .join('');
  const limit = Math.min(600, 200 * centers.length);
  return `[out:json][timeout:20];(${clauses});out center tags qt ${limit};`;
}

async function queryOverpass(query) {
  let lastReason = 'no server responded';
  const delay = Number(process.env.OVERPASS_RETRY_DELAY_MS ?? 2500);
  for (let round = 0; round < 2; round++) {
   if (round > 0) await wait(delay); // second pass after a short pause: busy servers often recover quickly
   for (const endpoint of overpassEndpoints()) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          Accept: 'application/json',
          'User-Agent': USER_AGENT
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(22000)
      });
      if (!response.ok) { lastReason = `HTTP ${response.status}`; continue; }
      const data = await response.json();
      const elements = Array.isArray(data.elements) ? data.elements : [];
      // Overpass can answer 200 with a "runtime error" remark and no usable data.
      if (!elements.length && /runtime error|timed out|out of memory/i.test(data.remark || '')) {
        lastReason = data.remark; continue;
      }
      return elements;
    } catch (e) {
      lastReason = e.name === 'TimeoutError' ? 'request timed out' : e.message;
    }
   }
  }
  throw new HttpError(`OpenStreetMap restaurant search is busy right now (${lastReason}). Please try again in a minute.`, 503);
}

// Search progressively wider until enough named venues are found.
const cache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;

export async function findRestaurants(centers, radiiKm = [3, 8, 15], { minResults = 12 } = {}) {
  const key = JSON.stringify([centers.map(c => [c.latitude.toFixed(3), c.longitude.toFixed(3)]), radiiKm]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  let elements = [];
  let usedKm = radiiKm[0];
  for (const km of radiiKm) {
    elements = await queryOverpass(buildOverpassQuery(centers, km * 1000));
    usedKm = km;
    const named = new Set(elements.filter(e => e.tags?.name).map(e => `${e.type}/${e.id}`));
    if (named.size >= minResults) break;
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
