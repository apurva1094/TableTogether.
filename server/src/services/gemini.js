// Optional Gemini layer: re-ranks and explains the shortlist. It never adds restaurants.

import { toPlain } from './scoring.js';

function extractJson(text) {
  const cleaned = String(text || '').replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(cleaned); } catch { /* fall through */ }
  const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
  throw new Error('Gemini returned text that is not valid JSON');
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function explainWithGemini(members, places) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const model = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').replace(/^models\//, '');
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

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  let data, lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } }),
        signal: AbortSignal.timeout(40000)
      });
      data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.error?.message || `Gemini request failed (HTTP ${res.status})`;
        if ([429, 500, 503].includes(res.status) && attempt < 2) { lastError = new Error(msg); await sleep(3000 * (attempt + 1)); continue; }
        throw new Error(msg);
      }
      lastError = null;
      break;
    } catch (e) {
      lastError = e;
      if (attempt < 2 && /timeout|aborted|fetch failed/i.test(e.message)) { await sleep(2000); continue; }
      throw e;
    }
  }
  if (lastError) throw lastError;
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