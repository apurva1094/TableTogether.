// Run with: npm test   (no MongoDB or internet needed: models are patched and fetch is mocked)
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'test-secret';
process.env.OVERPASS_RETRY_DELAY_MS = '0';
delete process.env.GEMINI_API_KEY;

const { Group, User } = await import('../src/models.js');
const { default: groupRoutes } = await import('../src/routes/groups.js');
const { analyzeGroup } = await import('../src/services/analysis.js');

// ---------- fetch mock ----------
const realFetch = globalThis.fetch;
let overpassCalls = [];
let overpassPlan = [];          // list of responder functions, consumed in order
let geminiPlan = null;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const PLACES = [
  { type: 'node', id: 1, lat: 19.0600, lon: 72.8300, tags: { amenity: 'restaurant', name: 'Punjabi Tadka', cuisine: 'punjabi;indian', 'diet:vegetarian': 'yes', outdoor_seating: 'no' } },
  { type: 'node', id: 2, lat: 19.0610, lon: 72.8310, tags: { amenity: 'restaurant', name: 'Wok This Way', cuisine: 'chinese', outdoor_seating: 'yes' } },
  { type: 'way', id: 3, center: { lat: 19.0650, lon: 72.8350 }, tags: { amenity: 'cafe', name: 'Bean Street Cafe', outdoor_seating: 'yes', wheelchair: 'yes' } },
  { type: 'node', id: 4, lat: 19.0700, lon: 72.8400, tags: { amenity: 'restaurant', cuisine: 'indian' } }, // no name -> dropped
  { type: 'node', id: 5, lat: 19.0620, lon: 72.8320, tags: { amenity: 'restaurant', name: 'Mystery Bistro' } } // no tags at all
];
const overpassOk = () => json({ elements: PLACES });

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('nominatim.openstreetmap.org')) {
    const q = new URL(u).searchParams.get('q').toLowerCase();
    if (q.includes('nowhere')) return json([]);
    return json([{ lat: '19.0596', lon: '72.8295', display_name: `${q}, Mumbai` }]);
  }
  if (u.includes('/api/interpreter')) {
    overpassCalls.push(u);
    const responder = overpassPlan.shift() || overpassOk;
    return responder(u, opts);
  }
  if (u.includes('generativelanguage.googleapis.com')) {
    if (!geminiPlan) throw new Error('unexpected Gemini call');
    return geminiPlan(u, opts);
  }
  return realFetch(url, opts); // local test server
};

// ---------- helpers ----------
function memberDoc(userId, name, prefs = {}) {
  return {
    user: userId, name, preferencesSubmitted: true,
    location: { latitude: 19.0596, longitude: 72.8295, area: 'Bandra' },
    cuisines: [], dietary: [], restaurantTypes: [], extras: [], priorities: {}, ...prefs
  };
}
const idA = '65a000000000000000000001', idB = '65a000000000000000000002';

// ---------- scoring / analysis ----------
test('ranks by group fit, drops unnamed venues, flags unverified must-haves', async () => {
  overpassPlan = [];
  const group = new Group({
    name: 'G', creator: idA, inviteCode: 'ABCD1234',
    members: [
      memberDoc(idA, 'Asha', { cuisines: ['Indian'], dietary: ['Vegetarian'], priorities: { Vegetarian: 'Must-have' } }),
      memberDoc(idB, 'Ben', { cuisines: ['Chinese'], extras: ['Outdoor seating'], priorities: { 'Outdoor seating': 'Must-have' } })
    ]
  });
  const out = await analyzeGroup(group);
  assert.equal(out.members, 2);
  const names = out.recommendations.map(r => r.name);
  assert.ok(!names.includes(undefined));
  assert.equal(out.recommendations.length, 4, 'unnamed venue excluded');

  const punjabi = out.recommendations.find(r => r.name === 'Punjabi Tadka');
  const asha = punjabi.memberFit.find(f => f.name === 'Asha');
  assert.ok(asha.matched.includes('Indian') && asha.matched.includes('Vegetarian'));
  const ben = punjabi.memberFit.find(f => f.name === 'Ben');
  assert.ok(ben.conflicts.includes('Outdoor seating'), 'outdoor_seating=no contradicts Ben must-have');
  assert.ok(punjabi.warnings.length > 0);

  // Mystery Bistro has no tags -> everything unverified, must-haves disclosed, no invented ratings
  const mystery = out.recommendations.find(r => r.name === 'Mystery Bistro');
  assert.deepEqual([...mystery.unverifiedMustHaves].sort(), ['Outdoor seating', 'Vegetarian']);
  assert.equal(mystery.rating, null);
  assert.ok(out.unverifiedMustHaves.includes('Vegetarian'));

  // scores are sorted descending
  const scores = out.recommendations.map(r => r.score);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
});

test('falls back to a mirror when the main Overpass server fails', async () => {
  overpassCalls = [];
  overpassPlan = [() => new Response('busy', { status: 504 }), overpassOk];
  const group = new Group({ name: 'G', creator: idA, inviteCode: 'ZZZZ0001', members: [memberDoc(idA, 'Asha', { cuisines: ['Indian'], latitude: 19.5 })] });
  // use a fresh location so the cache from the previous test is not hit
  group.members[0].location.latitude = 19.2; group.members[0].location.longitude = 72.9;
  const out = await analyzeGroup(group, { radiusKm: 3 });
  assert.ok(out.recommendations.length > 0);
  assert.equal(overpassCalls.length, 2);
  assert.notEqual(overpassCalls[0], overpassCalls[1]);
});

test('widens the search radius when few venues are found', async () => {
  overpassCalls = []; overpassPlan = [];
  const g = new Group({ name: 'G', creator: idA, inviteCode: 'ZZZZ0009', members: [memberDoc(idA, 'Asha')] });
  g.members[0].location.latitude = 12.9; g.members[0].location.longitude = 77.6;
  const out = await analyzeGroup(g);
  assert.equal(out.search.radiusKm, 15);
  assert.equal(overpassCalls.length, 3);
});

test('reports a friendly 503 when every Overpass server fails', async () => {
  overpassPlan = Array.from({ length: 12 }, (_, i) => i % 3 === 0 ? () => new Response('x', { status: 429 }) : i % 3 === 1 ? () => new Response('x', { status: 504 }) : () => { throw new Error('ECONNRESET'); });
  const group = new Group({ name: 'G', creator: idA, inviteCode: 'ZZZZ0002', members: [memberDoc(idA, 'Asha')] });
  group.members[0].location.latitude = 18.5; group.members[0].location.longitude = 73.8;
  await assert.rejects(() => analyzeGroup(group), e => e.status === 503 && /busy right now/.test(e.message));
});

test('typed areas are geocoded; unknown areas are skipped with a reason; none usable -> 400', async () => {
  overpassPlan = [];
  const typed = (n, area) => ({ ...memberDoc(idA, n), location: { area } });
  const ok = new Group({ name: 'G', creator: idA, inviteCode: 'ZZZZ0003', members: [typed('Asha', 'Dadar'), typed('Ben', 'Nowhere Land')] });
  const out = await analyzeGroup(ok);
  assert.ok(out.recommendations.length);
  assert.equal(out.search.skippedMembers.length, 1);
  assert.match(out.search.skippedMembers[0].reason, /couldn't find/);

  const bad = new Group({ name: 'G', creator: idA, inviteCode: 'ZZZZ0004', members: [typed('Ben', 'Nowhere Land'), { ...memberDoc(idB, 'Cy'), location: {} }] });
  await assert.rejects(() => analyzeGroup(bad), e => e.status === 400 && /No usable location/.test(e.message));
});

test('no submitted preferences returns a clear message, not an error', async () => {
  const g = new Group({ name: 'G', creator: idA, inviteCode: 'ZZZZ0005', members: [{ user: idA, name: 'Asha' }] });
  const out = await analyzeGroup(g);
  assert.equal(out.members, 0);
  assert.match(out.message, /No preferences submitted/);
});

test('falls back to Gemini + Google Search when OpenStreetMap is down', async () => {
  process.env.GEMINI_API_KEY = 'fake';
  overpassPlan = Array.from({ length: 12 }, () => () => new Response('busy', { status: 504 }));
  let body;
  geminiPlan = (u, opts) => { body = JSON.parse(opts.body); return json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ restaurants: [{ name: 'Real Place', address: 'Linking Rd', cuisine: ['indian'], whyItFits: 'Veg friendly' }] }) }] }, groundingMetadata: { groundingChunks: [{ web: { uri: 'https://example.com', title: 'Example' } }] } }] }); };
  const g = new Group({ name: 'G', creator: idA, inviteCode: 'FALL0001', members: [memberDoc(idA, 'Asha', { cuisines: ['Indian'] })] });
  g.members[0].location.latitude = 28.6; g.members[0].location.longitude = 77.2;
  const out = await analyzeGroup(g);
  assert.equal(out.fallback, true);
  assert.equal(out.recommendations[0].name, 'Real Place');
  assert.equal(out.sources[0].url, 'https://example.com');
  assert.deepEqual(body.tools, [{ google_search: {} }]);
  delete process.env.GEMINI_API_KEY;
});

test('Gemini ranking is applied; unknown ids ignored; failures do not break results', async () => {
  process.env.GEMINI_API_KEY = 'fake';
  overpassPlan = [];
  const mk = code => {
    const g = new Group({ name: 'G', creator: idA, inviteCode: code, members: [memberDoc(idA, 'Asha', { cuisines: ['Chinese'] })] });
    g.members[0].location.latitude = 19.0596; g.members[0].location.longitude = 72.8295;
    return g;
  };
  geminiPlan = () => json({ candidates: [{ content: { parts: [{ text: '```json\n' + JSON.stringify({ rankedPlaceIds: ['way/3', 'bogus/9'], groupSummary: 'Cafe wins.', tradeoffs: ['x'], insights: [{ placeId: 'way/3', whyItFits: 'Wheelchair access mapped.' }, { placeId: 'nope', whyItFits: 'ignored' }] }) + '\n```' }] } }] });
  let out = await analyzeGroup(mk('GEM00001'));
  assert.equal(out.recommendations[0].placeId, 'way/3');
  assert.equal(out.aiInsight.groupSummary, 'Cafe wins.');
  assert.equal(out.aiInsight.insights.length, 1);
  assert.equal(out.aiError, null);

  geminiPlan = () => json({ error: { message: 'models/foo is not found' } }, 404);
  out = await analyzeGroup(mk('GEM00002'));
  assert.ok(out.recommendations.length > 0);
  assert.equal(out.aiInsight, null);
  assert.match(out.aiError, /not found/);
  delete process.env.GEMINI_API_KEY;
});

// ---------- HTTP routes ----------
const store = new Map();
Group.findById = async id => store.get(String(id)) || null;
Group.prototype.save = async function () { await this.validate(); store.set(String(this._id), this); return this; };
Group.prototype.populate = async function () { return this; }; // needs a real DB otherwise
User.findById = id => ({ select: async () => ({ _id: id, name: 'Asha', email: 'a@x.com' }) });

const app = express();
app.use(express.json());
app.use('/api/groups', groupRoutes);
app.use((err, req, res, next) => res.status(err.status || 500).json({ message: err.message }));
const server = http.createServer(app);
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}/api/groups`;
const token = jwt.sign({ id: idA }, 'test-secret');
const call = async (path, method = 'GET', body) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};

test('routes: preferences require a location, then analysis works end to end', async () => {
  overpassPlan = [];
  const g = new Group({ name: 'Route group', creator: idA, inviteCode: 'ROUTE001', members: [{ user: idA, name: 'Asha' }] });
  await g.save();
  const id = String(g._id);

  let r = await call(`/${id}/preferences`, 'POST', { name: 'Asha', location: { area: '', latitude: undefined }, cuisines: ['Indian'] });
  assert.equal(r.status, 400);
  assert.match(r.body.message, /location/i);

  r = await call(`/${id}/recommendations`);
  assert.equal(r.status, 200);
  assert.equal(r.body.members, 0);

  r = await call(`/${id}/preferences`, 'POST', {
    name: 'Asha', location: { area: 'Current location', latitude: 19.0596, longitude: 72.8295 },
    cuisines: ['Indian', 'Chinese'], dietary: ['Vegetarian'], restaurantTypes: ['Cafe'], extras: ['Outdoor seating'],
    budget: { min: 200, max: 700, comfortable: 500, flexible: false }, priorities: { Vegetarian: 'Must-have' }
  });
  assert.equal(r.status, 200);

  r = await call(`/${id}/recommendations`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.members, 1);
  assert.ok(r.body.recommendations.length >= 3);
  assert.equal(r.body.recommendations[0].memberFit[0].name, 'Asha');

  // priorities stored as a Mongoose Map must still serialise
  r = await call(`/${id}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.members[0].priorities.Vegetarian, 'Must-have');
});

test('routes: bad group id gives 404 instead of a server error', async () => {
  const r = await call('/not-an-id/recommendations');
  assert.equal(r.status, 404);
});

test.after(() => server.close());
