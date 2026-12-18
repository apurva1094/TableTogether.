// Scores a restaurant against every member's preferences using ONLY what OpenStreetMap tags say.
// Each preference ends up as one of:
//   match    - a tag confirms it
//   mismatch - a tag contradicts it (e.g. outdoor_seating=no, or a different cuisine is mapped)
//   unknown  - OSM has no data (shown to users as "unverified", never guessed)

import { haversineKm } from './osm.js';

export const norm = s => String(s ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');

const PRIORITY_WEIGHT = { 'Must-have': 3, Preferred: 2, Flexible: 1 };
const VALUE = { match: 1, unknown: 0.4, mismatch: 0 };

// "exact" tags count as a full match, "broad" tags as a 60% match.
const CUISINES = {
  indian: { exact: ['indian', 'north_indian', 'south_indian', 'punjabi', 'mughlai', 'biryani', 'tandoori', 'gujarati', 'rajasthani', 'maharashtrian', 'bengali', 'kerala', 'hyderabadi', 'goan', 'chettinad', 'udupi', 'dosa', 'curry'] },
  north_indian: { exact: ['north_indian', 'punjabi', 'mughlai', 'tandoori'], broad: ['indian'] },
  south_indian: { exact: ['south_indian', 'dosa', 'udupi', 'idli', 'kerala', 'chettinad'], broad: ['indian'] },
  punjabi: { exact: ['punjabi', 'dhaba'], broad: ['north_indian', 'indian', 'mughlai', 'tandoori'] },
  chinese: { exact: ['chinese', 'indo_chinese', 'sichuan', 'cantonese', 'noodle'], broad: ['asian'] },
  italian: { exact: ['italian', 'pizza', 'pasta'], broad: ['mediterranean', 'european'] },
  mexican: { exact: ['mexican', 'tex_mex', 'taco', 'burrito'] },
  japanese: { exact: ['japanese', 'sushi', 'ramen', 'izakaya', 'teppanyaki'], broad: ['asian'] },
  thai: { exact: ['thai'], broad: ['asian'] },
  continental: { exact: ['continental', 'european', 'international', 'french', 'steak_house', 'american'] },
  fast_food: { exact: ['fast_food', 'burger', 'pizza', 'sandwich', 'fried_chicken', 'chicken', 'sub', 'hot_dog'] },
  mediterranean: { exact: ['mediterranean', 'greek', 'lebanese', 'turkish', 'middle_eastern'], broad: ['arab', 'italian'] }
};

const isYes = v => ['yes', 'only', 'designated'].includes(String(v || '').toLowerCase());
const isNo = v => String(v || '').toLowerCase() === 'no';
const tagState = v => (isYes(v) ? 'match' : isNo(v) ? 'mismatch' : 'unknown');

export function placeFacts(el) {
  const tags = el.tags || {};
  const amenity = tags.amenity || 'restaurant';
  const cuisines = String(tags.cuisine || '').split(';').map(norm).filter(Boolean);
  return { tags, amenity, cuisines, name: tags.name || '' };
}

function matchCuisine(wants, place) {
  const values = [...place.cuisines];
  if (place.amenity === 'fast_food') values.push('fast_food');
  if (!values.length) return { status: 'unknown', value: VALUE.unknown, evidence: null };
  let best = 0, evidence = null;
  for (const want of wants) {
    const spec = CUISINES[norm(want)] || { exact: [norm(want)] };
    for (const v of values) {
      const score = spec.exact?.includes(v) ? 1 : spec.broad?.includes(v) ? 0.6 : 0;
      if (score > best) { best = score; evidence = v.replaceAll('_', ' '); }
    }
  }
  return best > 0
    ? { status: 'match', value: best, evidence }
    : { status: 'mismatch', value: 0, evidence: values.join(', ').replaceAll('_', ' ') };
}

function matchType(want, p) {
  const { tags, amenity, name, cuisines } = p;
  switch (norm(want)) {
    case 'cafe': return amenity === 'cafe' ? 'match' : 'mismatch';
    case 'fast_food': return amenity === 'fast_food' ? 'match' : 'mismatch';
    case 'food_court': return amenity === 'food_court' ? 'match' : 'mismatch';
    case 'outdoor_dining': return tagState(tags.outdoor_seating);
    case 'rooftop': return /roof\s?top|terrace|sky\s?bar/i.test(name) ? 'match' : 'unknown';
    case 'buffet': return /buffet/i.test(name) || cuisines.includes('buffet') ? 'match' : 'unknown';
    default: return 'unknown'; // fine dining, casual dining, family restaurant: not mapped in OSM
  }
}

function matchSingle(item, p) {
  const { tags, cuisines } = p;
  switch (norm(item)) {
    // dietary
    case 'vegetarian': return cuisines.includes('vegetarian') ? 'match' : tagState(tags['diet:vegetarian']);
    case 'vegan': return cuisines.includes('vegan') ? 'match' : tagState(tags['diet:vegan']);
    case 'gluten_free': return tagState(tags['diet:gluten_free']);
    case 'non_vegetarian': return String(tags['diet:vegetarian']).toLowerCase() === 'only' ? 'mismatch' : 'unknown';
    // extras
    case 'outdoor_seating': return tagState(tags.outdoor_seating);
    case 'indoor_seating': return tagState(tags.indoor_seating);
    case 'accessible': return ['yes', 'designated', 'limited'].includes(String(tags.wheelchair)) ? 'match' : tagState(tags.wheelchair);
    case 'live_music': return tagState(tags.live_music);
    case 'smoking_free': return isNo(tags.smoking) ? 'match' : ['yes', 'dedicated', 'separated', 'isolated'].includes(String(tags.smoking)) ? 'mismatch' : 'unknown';
    default: return 'unknown'; // parking, ambience, offers, jain, healthy...: not reliably mapped
  }
}

export const toPlain = m => (typeof m?.toObject === 'function' ? m.toObject({ flattenMaps: true }) : m || {});

// One member's fit against one place.
export function evaluateMember(memberDoc, place) {
  const member = toPlain(memberDoc);
  const priorities = member.priorities || {};
  const prio = item => priorities[item] || 'Preferred';
  const weightOf = items => Math.max(...items.map(i => PRIORITY_WEIGHT[prio(i)] || 2));
  const mustOf = items => items.some(i => prio(i) === 'Must-have');

  const components = [];
  const cuisines = member.cuisines || [];
  if (cuisines.length) {
    const r = matchCuisine(cuisines, place);
    components.push({ label: cuisines.join(' / '), items: cuisines, weight: weightOf(cuisines), must: mustOf(cuisines), status: r.status, value: r.value, evidence: r.evidence });
  }
  const types = member.restaurantTypes || [];
  if (types.length) {
    const states = types.map(t => matchType(t, place));
    const status = states.includes('match') ? 'match' : states.includes('unknown') ? 'unknown' : 'mismatch';
    components.push({ label: types.join(' / '), items: types, weight: weightOf(types), must: mustOf(types), status, value: VALUE[status] });
  }
  for (const item of [...(member.dietary || []), ...(member.extras || [])]) {
    const status = matchSingle(item, place);
    components.push({ label: item, items: [item], weight: weightOf([item]), must: prio(item) === 'Must-have', status, value: VALUE[status] });
  }

  const totalWeight = components.reduce((s, c) => s + c.weight, 0);
  const fit = totalWeight ? components.reduce((s, c) => s + c.weight * c.value, 0) / totalWeight : 0.5;
  return {
    name: member.name || 'Member',
    fit,
    matched: components.filter(c => c.status === 'match').map(c => c.label),
    unverified: components.filter(c => c.status === 'unknown').map(c => c.label),
    conflicts: components.filter(c => c.status === 'mismatch').map(c => c.label),
    unverifiedMust: components.filter(c => c.status === 'unknown' && c.must).flatMap(c => c.items),
    hardConflict: components.some(c => c.status === 'mismatch' && c.must),
    components
  };
}

// Whole-group score for one place. `points` are member locations: [{memberIndex, latitude, longitude}].
export function scorePlace(el, members, points) {
  const place = placeFacts(el);
  const center = el.center || el;
  const latitude = Number(center.lat), longitude = Number(center.lon);
  if (!place.name || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

  const evaluated = members.map(m => evaluateMember(m, place));
  const distByMember = new Map(points.map(p => [p.memberIndex, haversineKm(p.latitude, p.longitude, latitude, longitude)]));
  const dists = [...distByMember.values()];
  const avgDist = dists.length ? dists.reduce((a, b) => a + b, 0) / dists.length : 0;
  const maxDist = dists.length ? Math.max(...dists) : 0;

  const fits = evaluated.map(e => e.fit);
  const avgFit = fits.reduce((a, b) => a + b, 0) / fits.length;
  const minFit = Math.min(...fits);
  const hardConflicts = evaluated.filter(e => e.hardConflict).length;

  let score = 100 * (0.55 * avgFit + 0.15 * minFit + 0.2 / (1 + avgDist / 4) + 0.1 / (1 + maxDist / 6));
  score *= 0.5 ** Math.min(hardConflicts, 2); // contradicts someone's must-have

  const memberFit = evaluated.map((e, i) => ({
    name: e.name,
    fitPercent: Math.round(e.fit * 100),
    matched: e.matched,
    unverified: e.unverified,
    conflicts: e.conflicts,
    distanceKm: distByMember.has(i) ? Number(distByMember.get(i).toFixed(1)) : null
  }));

  const satisfied = evaluated.filter(e => e.matched.length && !e.conflicts.length).length;
  const reasons = [`OpenStreetMap category: ${place.amenity.replaceAll('_', ' ')}`];
  if (place.cuisines.length) reasons.push(`Mapped cuisine: ${place.cuisines.join(', ').replaceAll('_', ' ')}`);
  if (members.length > 1) reasons.push(`${satisfied} of ${members.length} members have at least one confirmed match`);
  if (dists.length) reasons.push(dists.length > 1 ? `${avgDist.toFixed(1)} km on average from members (farthest ${maxDist.toFixed(1)} km)` : `${avgDist.toFixed(1)} km from the member location`);
  const warnings = evaluated.filter(e => e.conflicts.length).map(e => `${e.name}: not a match for ${e.conflicts.join(', ')}`);

  return {
    placeId: `${el.type}/${el.id}`,
    name: place.name,
    address: osmAddressSafe(place.tags),
    rating: null, userRatingCount: null, priceLevel: null,
    priceLevelLabel: 'Not provided by OpenStreetMap',
    types: [place.amenity, ...place.cuisines],
    primaryType: place.amenity,
    cuisine: place.cuisines,
    websiteUri: place.tags.website || place.tags['contact:website'] || null,
    phone: place.tags.phone || place.tags['contact:phone'] || null,
    openingHours: place.tags.opening_hours || null,
    osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
    mapsUrl: `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`,
    location: { latitude, longitude },
    distanceKm: Number((dists.length ? avgDist : 0).toFixed(1)),
    maxDistanceKm: Number(maxDist.toFixed(1)),
    score: Math.round(score),
    memberFit,
    reasons,
    warnings,
    eligible: true,
    unverifiedMustHaves: [...new Set(evaluated.flatMap(e => e.unverifiedMust))]
  };
}

function osmAddressSafe(tags) {
  return tags['addr:full'] || [tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb'], tags['addr:city'], tags['addr:postcode']].filter(Boolean).join(', ');
}
