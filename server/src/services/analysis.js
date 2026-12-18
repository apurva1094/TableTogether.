// Orchestrates "Analyze group": resolve member locations -> search restaurants -> score -> (optional) Gemini summary.

import { HttpError, geocodeArea, findRestaurants } from './osm.js';
import { scorePlace, toPlain } from './scoring.js';
import { explainWithGemini } from './gemini.js';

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

// Distinct search centres (members within ~500 m share one).
function searchCenters(points, max = 5) {
  const centers = [];
  for (const p of points) {
    if (!centers.some(c => Math.abs(c.latitude - p.latitude) < 0.005 && Math.abs(c.longitude - p.longitude) < 0.005)) centers.push(p);
    if (centers.length >= max) break;
  }
  return centers;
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
  const { elements, radiusKm: usedRadius } = await findRestaurants(centers, radii);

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
  let top = scored.slice(0, 12);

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

  top = top.slice(0, 4);
  const unverifiedMustHaves = [...new Set(top.flatMap(x => x.unverifiedMustHaves))];
  return {
    members: members.length,
    totalMembers: group.members.length,
    recommendations: top,
    excludedCount: scored.length - top.length,
    unverifiedMustHaves,
    aiInsight,
    aiError,
    provider: 'Geoapify (OpenStreetMap data)',
    search: { radiusKm: usedRadius, locations: centers.map(c => c.label), skippedMembers: skipped },
    message: top.length
      ? 'Nearby restaurant listings from Geoapify (OpenStreetMap data). Ratings and prices are not supplied by this data source.'
      : `No named restaurants were found within ${usedRadius} km of the submitted locations. Try a nearby locality or a detected location.`
  };
}