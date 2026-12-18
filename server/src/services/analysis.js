// Orchestrates "Analyze group": resolve member locations -> search OSM -> score -> (optional) Gemini.

import { HttpError, geocodeArea, findRestaurants } from './osm.js';
import { scorePlace, toPlain } from './scoring.js';
import { explainWithGemini, suggestWithSearch } from './gemini.js';

const hasCoords = loc => loc && loc.latitude != null && loc.longitude != null &&
  Number.isFinite(Number(loc.latitude)) && Number.isFinite(Number(loc.longitude));

export async function resolveMemberLocations(members) {
  const points = [];
  const skipped = [];
  for (let i = 0; i < members.length; i++) {
    const m = toPlain(members[i]);
    const name = m.name || 'Member';
    const loc = m.location || {};
    if (hasCoords(loc)) {
      points.push({ memberIndex: i, name, latitude: Number(loc.latitude), longitude: Number(loc.longitude), label: loc.area || 'Detected location' });
    } else if (loc.area?.trim()) {
      try {
        const found = await geocodeArea(loc.area.trim());
        if (found) points.push({ memberIndex: i, name, latitude: found.latitude, longitude: found.longitude, label: loc.area.trim() });
        else skipped.push({ name, reason: `couldn't find "${loc.area.trim()}" on the map` });
      } catch (e) {
        skipped.push({ name, reason: e.message });
      }
    } else {
      skipped.push({ name, reason: 'no location saved' });
    }
  }
  return { points, skipped };
}

// Distinct search centres (members within ~500 m share one), capped to keep Overpass load small.
function searchCenters(points, max = 5) {
  const centers = [];
  for (const p of points) {
    if (!centers.some(c => Math.abs(c.latitude - p.latitude) < 0.005 && Math.abs(c.longitude - p.longitude) < 0.005)) centers.push(p);
    if (centers.length >= max) break;
  }
  return centers;
}

async function aiFallback(group, members, centers, skipped) {
  const { restaurants, sources } = await suggestWithSearch(members, centers);
  const recommendations = restaurants.map((r, i) => {
    const name = String(r.name).slice(0, 100), address = String(r.address || '').slice(0, 200);
    const cuisine = (Array.isArray(r.cuisine) ? r.cuisine : []).map(x => String(x).slice(0, 40)).slice(0, 4);
    return {
      placeId: `ai/${i}`, name, address, types: cuisine, cuisine, score: null, memberFit: [],
      rating: null, userRatingCount: null, priceLevel: null,
      mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${address}`)}`,
      reasons: r.whyItFits ? [String(r.whyItFits).slice(0, 200)] : [], warnings: [], unverifiedMustHaves: []
    };
  });
  return {
    members: members.length, totalMembers: group.members.length, recommendations, excludedCount: 0,
    unverifiedMustHaves: [], aiInsight: null, aiError: null, provider: 'Gemini + Google Search', fallback: true, sources,
    notice: 'OpenStreetMap was busy, so these suggestions were found by AI using Google Search. They are not verified map data: please check the address and opening hours before going.',
    search: { radiusKm: null, locations: centers.map(c => c.label), skippedMembers: skipped },
    message: 'Restaurant suggestions found with AI web search.'
  };
}

export async function analyzeGroup(group, { radiusKm } = {}) {
  const members = group.members.filter(m => m.preferencesSubmitted === true);
  if (!members.length) {
    return { members: 0, totalMembers: group.members.length, recommendations: [], message: 'No preferences submitted yet. Each member must save their own preferences.' };
  }

  const { points, skipped } = await resolveMemberLocations(members);
  if (!points.length) {
    const why = skipped.map(s => `${s.name}: ${s.reason}`).join('; ');
    throw new HttpError(`No usable location found (${why}). Ask members to re-save preferences with "Detect my location" or a more specific area.`, 400);
  }

  const centers = searchCenters(points);
  const radii = radiusKm ? [radiusKm] : [3, 8, 15];
  let found;
  try {
    found = await findRestaurants(centers, radii);
  } catch (e) {
    // OpenStreetMap is down/busy: fall back to Gemini + Google Search if a key is configured.
    if (e.status === 503 && process.env.GEMINI_API_KEY?.trim()) {
      try { return await aiFallback(group, members, centers, skipped); }
      catch (e2) { console.warn('Gemini fallback failed:', e2.message); throw new HttpError(`${e.message} The AI fallback also failed (${e2.message}).`, 503); }
    }
    throw e;
  }
  const { elements, radiusKm: usedRadius } = found;

  const seen = new Set();
  const scored = [];
  for (const el of elements) {
    const id = `${el.type}/${el.id}`;
    if (seen.has(id) || !el.tags?.name) continue;
    seen.add(id);
    const s = scorePlace(el, members, points);
    if (s) scored.push(s);
  }
  scored.sort((a, b) => b.score - a.score || a.distanceKm - b.distanceKm);
  let top = scored.slice(0, 20);

  let aiInsight = null, aiError = null;
  if (process.env.GEMINI_API_KEY?.trim() && top.length) {
    try {
      aiInsight = await explainWithGemini(members, top);
      if (aiInsight?.rankedPlaceIds.length) {
        const rank = new Map(aiInsight.rankedPlaceIds.map((id, i) => [id, i]));
        top = [...top].sort((a, b) => (rank.get(a.placeId) ?? 999) - (rank.get(b.placeId) ?? 999));
      }
    } catch (e) {
      aiError = e.message;
      console.warn('Gemini explanation unavailable:', e.message);
    }
  }

  const unverifiedMustHaves = [...new Set(top.flatMap(x => x.unverifiedMustHaves))];
  return {
    members: members.length,
    totalMembers: group.members.length,
    recommendations: top,
    excludedCount: scored.length - top.length,
    unverifiedMustHaves,
    aiInsight,
    aiError,
    provider: 'OpenStreetMap',
    search: { radiusKm: usedRadius, locations: centers.map(c => c.label), skippedMembers: skipped },
    message: top.length
      ? 'Nearby restaurant listings retrieved from OpenStreetMap. Ratings and prices are not supplied by this data source.'
      : `No named restaurants were found within ${usedRadius} km of the submitted locations. Try a nearby locality or a detected location.`
  };
}
