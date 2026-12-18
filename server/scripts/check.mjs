// Run: npm run check   (or double-click CHECK_SETUP.bat). Tests every external piece the app needs.
import 'dotenv/config';
import mongoose from 'mongoose';
import { geocodeArea, findRestaurants } from '../src/services/osm.js';

let failed = 0;
const ok = m => console.log(`  PASS  ${m}`);
const bad = (m, hint) => { failed++; console.log(`  FAIL  ${m}\n        -> ${hint}`); };
console.log('\nTableTogether setup check\n');

// 1. env
for (const k of ['MONGODB_URI', 'JWT_SECRET']) process.env[k]?.trim() ? ok(`${k} is set`) : bad(`${k} is missing`, 'Add it to server/.env (copy from .env.example).');
if ((process.env.JWT_SECRET || '').length && process.env.JWT_SECRET.length < 16) bad('JWT_SECRET is very short', 'Use a long random string (16+ characters).');

// 2. MongoDB
if (process.env.MONGODB_URI?.trim()) {
  try {
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    ok('MongoDB connection works');
    await mongoose.disconnect();
  } catch (e) {
    bad(`MongoDB connection failed: ${e.message.split('\n')[0]}`,
      /auth/i.test(e.message) ? 'Wrong username/password in MONGODB_URI (special characters in the password must be URL-encoded).'
      : 'In MongoDB Atlas > Network Access, allow your current IP (or 0.0.0.0/0 for testing). Also check the URI.');
  }
}

// 3. Nominatim (typed area search)
try {
  const r = await geocodeArea('Bandra West, Mumbai');
  r ? ok(`Area search works (Bandra West -> ${r.latitude.toFixed(3)}, ${r.longitude.toFixed(3)})`) : bad('Area search returned nothing', 'Try again; Nominatim may be busy.');
} catch (e) { bad(`Area search failed: ${e.message}`, 'Check your internet / firewall / VPN. Detect my location still works without it.'); }

// 4. Overpass (restaurants)
try {
  const { elements, radiusKm } = await findRestaurants([{ latitude: 19.0596, longitude: 72.8295 }], [1]);
  const named = elements.filter(e => e.tags?.name).length;
  named ? ok(`Restaurant search works (${named} named places within ${radiusKm} km)`) : bad('Restaurant search returned 0 places', 'Unexpected for central Mumbai; try again in a minute.');
} catch (e) { bad(`Restaurant search failed: ${e.message}`, 'Overpass can be busy: re-run in a minute. If it always fails, check firewall/VPN.'); }

// 5. Gemini (optional)
if (!process.env.GEMINI_API_KEY?.trim()) console.log('  SKIP  Gemini (no GEMINI_API_KEY: app works without AI explanations)');
else {
  const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').replace(/^models\//, '');
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'Reply with the word OK' }] }] }), signal: AbortSignal.timeout(20000)
    });
    const d = await res.json().catch(() => ({}));
    res.ok ? ok(`Gemini works (model ${model})`) : bad(`Gemini error: ${d.error?.message || res.status}`, 'Check GEMINI_API_KEY and that GEMINI_MODEL (e.g. gemini-2.5-flash) is available for your key.');
  } catch (e) { bad(`Gemini unreachable: ${e.message}`, 'Check internet/firewall.'); }
}

console.log(failed ? `\n${failed} problem(s) found. Fix the lines marked FAIL, then run this check again.\n` : '\nAll checks passed. Run START_TABLETOGETHER.bat.\n');
process.exit(failed ? 1 : 0);
