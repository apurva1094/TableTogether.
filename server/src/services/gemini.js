// Optional Gemini layer: re-ranks and explains the OSM shortlist. It never adds restaurants.

import { toPlain } from './scoring.js';

function extractJson(text) {
  const cleaned = String(text || '').replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(cleaned); } catch { /* fall through */ }
  const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
  throw new Error('Gemini returned text that is not valid JSON');
}

export async function explainWithGemini(members, places) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').replace(/^models\//, '');
  const memberData = members.map(toPlain).map(m => ({
    name: m.name, cuisines: m.cuisines, dietary: m.dietary, restaurantTypes: m.restaurantTypes,
    extras: m.extras, budget: m.budget, priorities: m.priorities
  }));
  const candidates = places.map(p => ({
    placeId: p.placeId, name: p.name, address: p.address, types: p.types, cuisine: p.cuisine,
    avgDistanceKm: p.distanceKm, farthestMemberKm: p.maxDistanceKm, groupFitScore: p.score,
    perMember: p.memberFit.map(f => ({ name: f.name, fitPercent: f.fitPercent, confirmed: f.matched, unverified: f.unverified, conflicts: f.conflicts }))
  }));

  const prompt = `You are TableTogether's group dining assistant.
Use ONLY the supplied OpenStreetMap-derived facts. Never invent or infer ratings, reviews, prices, menus, dietary suitability, opening hours, availability, ambience or any feature not explicitly listed. Say clearly when a preference cannot be verified.
Rank the candidates for the whole group, balancing everyone's preferences and travel distance.
Return ONLY valid JSON with keys: rankedPlaceIds (array of exact placeId strings, best first), groupSummary (2-3 sentences), tradeoffs (array of short strings), insights (array of {placeId, whyItFits} for the top 5, one sentence each).
Group preferences: ${JSON.stringify(memberData)}
Candidates: ${JSON.stringify(candidates)}`;

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } }),
    signal: AbortSignal.timeout(30000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || `Gemini request failed (HTTP ${res.status})`);
  if (data.promptFeedback?.blockReason) throw new Error(`Gemini blocked the request (${data.promptFeedback.blockReason})`);

  const text = (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  const parsed = extractJson(text);
  const valid = new Set(places.map(p => p.placeId));
  return {
    rankedPlaceIds: (Array.isArray(parsed.rankedPlaceIds) ? parsed.rankedPlaceIds : []).filter(id => valid.has(id)),
    groupSummary: String(parsed.groupSummary || ''),
    tradeoffs: Array.isArray(parsed.tradeoffs) ? parsed.tradeoffs.map(String) : [],
    insights: Array.isArray(parsed.insights)
      ? parsed.insights.filter(x => valid.has(x?.placeId)).map(x => ({ placeId: x.placeId, whyItFits: String(x.whyItFits || '') }))
      : []
  };
}

// Fallback when OpenStreetMap is unreachable: ask Gemini to find REAL places with Google Search.
// Results are clearly labelled as unverified AI/web suggestions in the UI.
export async function suggestWithSearch(members, centers) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error('No Gemini key');
  const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').replace(/^models\//, '');
  const memberData = members.map(toPlain).map(m => ({ name: m.name, cuisines: m.cuisines, dietary: m.dietary, restaurantTypes: m.restaurantTypes, extras: m.extras, priorities: m.priorities }));
  const prompt = `Use Google Search to find 8 to 10 real, currently operating restaurants or cafes that suit this group, close to these locations: ${centers.map(c => `${c.label} (${c.latitude.toFixed(4)}, ${c.longitude.toFixed(4)})`).join('; ')}.
Group preferences: ${JSON.stringify(memberData)}
Only include places you actually found in search results. Do not invent places, ratings, prices or hours.
Reply with ONLY a JSON object: {"restaurants":[{"name":"","address":"","cuisine":["..."],"whyItFits":"one short sentence"}]}`;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], tools: [{ google_search: {} }], generationConfig: { temperature: 0.2 } }),
    signal: AbortSignal.timeout(45000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || `Gemini request failed (HTTP ${res.status})`);
  const cand = data.candidates?.[0];
  const text = (cand?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  const parsed = extractJson(text);
  const sources = (cand?.groundingMetadata?.groundingChunks || []).map(c => c.web).filter(w => w?.uri).slice(0, 5).map(w => ({ title: w.title || w.uri, url: w.uri }));
  const list = (Array.isArray(parsed.restaurants) ? parsed.restaurants : []).filter(r => r?.name).slice(0, 10);
  if (!list.length) throw new Error('Gemini found no restaurants');
  return { restaurants: list, sources };
}
