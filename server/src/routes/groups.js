import { Router } from 'express';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Group } from '../models.js';
import { auth } from '../middleware/auth.js';
import { analyzeGroup } from '../services/analysis.js';

const router = Router();
const makeCode = () => crypto.randomBytes(4).toString('hex').toUpperCase();
const notFound = { message: 'Group not found or you are not a member' };
const MAX_PICKS = 8;

router.use(auth);

// A malformed id would otherwise crash findById with a CastError (HTTP 500).
router.param('id', (req, res, next, id) => {
  if (!mongoose.isValidObjectId(id)) return res.status(404).json(notFound);
  next();
});

async function memberGroup(id, userId) {
  const g = await Group.findById(id);
  if (!g) return null;
  return g.members.some(m => String(m.user) === String(userId)) ? g : null;
}

const isCreator = (g, uid) => String(g.creator) === String(uid);

const strList = (v, max = 30) =>
  (Array.isArray(v) ? v : []).map(x => String(x).trim().slice(0, 60)).filter(Boolean).slice(0, max);

const wrap = fn => (req, res, next) => fn(req, res, next).catch(next);

// ----- poll helpers (the server decides when everyone has picked / voted) -----
function tally(poll) {
  const counts = Object.fromEntries(poll.options.map(o => [o, 0]));
  poll.votes.forEach(v => { if (Object.hasOwn(counts, v.option)) counts[v.option]++; });
  const max = Math.max(0, ...Object.values(counts));
  return { counts, max, leaders: max > 0 ? poll.options.filter(o => counts[o] === max) : [] };
}

function startPoll(group, byUser) {
  const options = [...new Set(group.selections.flatMap(s => [...s.options]))].slice(0, MAX_PICKS);
  group.poll = {
    question: 'Where should we eat?', options, votes: [], createdBy: byUser, createdAt: new Date(),
    closed: false, round: 1, tiebreaker: false, needsDecision: false
  };
}

// Closes the poll when everyone has voted (or when force is true). A tie starts a tiebreaker round.
function resolve(group, force = false) {
  const poll = group.poll;
  const memberIds = new Set(group.members.map(m => String(m.user)));
  const voted = new Set(poll.votes.map(v => String(v.user)).filter(id => memberIds.has(id)));
  if (!force && voted.size < memberIds.size) return;
  const { max, leaders } = tally(poll);
  if (max === 0) return;
  if (leaders.length === 1) {
    poll.closed = true; poll.winner = leaders[0]; poll.closedAt = new Date(); poll.needsDecision = false;
    return;
  }
  if (poll.tiebreaker) { poll.needsDecision = true; return; } // still tied after the tiebreaker
  poll.options = leaders; poll.votes = []; poll.round = 2; poll.tiebreaker = true;
}

// Reloads the group and applies the rules, so two people acting at the same moment cannot be missed.
async function settle(id) {
  const g = await Group.findById(id);
  if (!g) return null;
  if (!g.poll?.options?.length) {
    const all = g.members.length > 0 && g.members.every(m => g.selections.some(s => String(s.user) === String(m.user)));
    if (all) startPoll(g, g.creator);
  } else if (!g.poll.closed && !g.poll.needsDecision) {
    resolve(g);
  }
  if (g.isModified()) await g.save();
  return g;
}

// ----- groups -----
router.get('/', wrap(async (req, res) => {
  const groups = await Group.find({ 'members.user': req.user.id }).sort({ updatedAt: -1 }).limit(50).lean();
  res.json(groups.map(g => ({
    _id: g._id, name: g.name, inviteCode: g.inviteCode, occasion: g.occasion, meal: g.meal,
    creator: g.creator,
    membersCount: g.members.length,
    submittedCount: g.members.filter(m => m.preferencesSubmitted).length
  })));
}));

router.post('/', wrap(async (req, res) => {
  const { name, area, occasion, meal, date, time } = req.body;
  if (!name?.trim()) return res.status(400).json({ message: 'Group name is required' });
  const group = await Group.create({
    name: name.trim(), creator: req.user.id, inviteCode: makeCode(), area, occasion, meal,
    date: date || undefined, time, members: [{ user: req.user.id, name: req.user.name || 'Host' }]
  });
  res.status(201).json(group);
}));

router.post('/join', wrap(async (req, res) => {
  const group = await Group.findOne({ inviteCode: String(req.body.inviteCode || '').trim().toUpperCase() });
  if (!group) return res.status(404).json({ message: 'Invite code not found' });
  if (!group.members.some(m => String(m.user) === req.user.id)) {
    group.members.push({ user: req.user.id, name: req.user.name || 'Member' });
    await group.save();
  }
  res.json(group);
}));

router.get('/:id', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  await group.populate('creator', 'name');
  const data = group.toJSON();
  data.messages = (data.messages || []).slice(-100); // polling should not re-send the whole history
  res.json(data);
}));

// ----- delete session (creator only) -----
router.delete('/:id', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  if (String(group.creator) !== String(req.user.id)) {
    return res.status(403).json({ message: 'Only the person who created this session can delete it' });
  }
  await Group.deleteOne({ _id: group._id });
  res.json({ message: 'Session deleted' });
}));

// ----- preferences -----
router.post('/:id/preferences', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  const p = req.body || {};

  const loc = p.location || {};
  const lat = Number(loc.latitude), lon = Number(loc.longitude);
  const hasCoords = loc.latitude != null && loc.longitude != null && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const area = String(loc.area || '').trim().slice(0, 120);
  if (!hasCoords && !area) {
    return res.status(400).json({ message: 'Please add your location: use "Detect my location" or type your area. It is needed to find restaurants.' });
  }

  const entry = {
    user: req.user.id,
    name: String(p.name || req.user.name || 'Member').trim().slice(0, 60),
    location: { area, ...(hasCoords ? { latitude: lat, longitude: lon } : {}) },
    cuisines: strList(p.cuisines), dietary: strList(p.dietary),
    budget: p.budget || {}, restaurantTypes: strList(p.restaurantTypes), extras: strList(p.extras),
    priorities: p.priorities || {},
    submittedAt: new Date(), preferencesSubmitted: true
  };
  const idx = group.members.findIndex(m => String(m.user) === req.user.id);
  if (idx >= 0) group.members[idx] = entry; else group.members.push(entry);
  await group.save();
  res.json({ message: 'Preferences saved', group });
}));

// ----- analysis: 3 restaurants for 2 members, 4 for 3 or more -----
router.get('/:id/recommendations', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  const r = Number(req.query.radiusKm);
  const result = await analyzeGroup(group, { radiusKm: r >= 1 && r <= 25 ? r : undefined });
  const pickCount = group.members.length <= 2 ? 3 : 4;
  if (Array.isArray(result.recommendations)) result.recommendations = result.recommendations.slice(0, pickCount);
  result.pickCount = pickCount;
  res.json(result);
}));

// ----- chat -----
router.get('/:id/messages', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  await group.populate('messages.user', 'name');
  res.json(group.messages.slice(-100));
}));

router.post('/:id/messages', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  const text = String(req.body.text || '').trim();
  if (!text) return res.status(400).json({ message: 'Message cannot be empty' });
  if (text.length > 1000) return res.status(400).json({ message: 'Message is too long' });
  group.messages.push({ user: req.user.id, name: req.user.name || 'Member', text });
  await group.save();
  const msg = group.messages[group.messages.length - 1];
  res.status(201).json({ ...msg.toObject(), name: req.user.name || 'Member' });
}));

// ----- restaurant picks -> automatic poll -----
router.post('/:id/selections', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  if (group.poll?.options?.length) return res.status(400).json({ message: 'Voting has already started for this session' });
  const raw = Array.isArray(req.body.options) ? req.body.options : [];
  const options = [...new Set(raw.map(x => String(x).trim().slice(0, 100)).filter(Boolean))].slice(0, MAX_PICKS);
  if (options.length < 2) return res.status(400).json({ message: 'Pick at least 2 restaurants' });
  const mine = group.selections.find(s => String(s.user) === req.user.id);
  if (mine) mine.options = options; else group.selections.push({ user: req.user.id, options });
  await group.save();
  const g = await settle(group._id);
  res.json({ started: !!g?.poll?.options?.length });
}));

// ----- voting -----
router.post('/:id/poll/vote', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  const poll = group.poll;
  if (!poll?.options?.length) return res.status(400).json({ message: 'There is no poll yet' });
  if (poll.closed) return res.status(400).json({ message: 'Voting is closed' });
  if (poll.needsDecision) return res.status(400).json({ message: 'Waiting for the organizer to break the tie' });
  if (!poll.options.includes(req.body.option)) return res.status(400).json({ message: 'Choose a valid poll option' });
  const old = poll.votes.find(v => String(v.user) === req.user.id);
  if (old) old.option = req.body.option; else poll.votes.push({ user: req.user.id, option: req.body.option });
  await group.save();
  const g = await settle(group._id);
  res.json(g.poll);
}));

// ----- organizer controls (session creator only) -----
router.post('/:id/poll/start', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  if (!isCreator(group, req.user.id)) return res.status(403).json({ message: 'Only the organizer can do this' });
  if (group.poll?.options?.length) return res.status(400).json({ message: 'The poll has already started' });
  if (!group.selections.length) return res.status(400).json({ message: 'Nobody has picked restaurants yet' });
  startPoll(group, req.user.id);
  await group.save();
  res.json(group.poll);
}));

router.post('/:id/poll/close', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  if (!isCreator(group, req.user.id)) return res.status(403).json({ message: 'Only the organizer can do this' });
  const poll = group.poll;
  if (!poll?.options?.length) return res.status(400).json({ message: 'There is no poll yet' });
  if (poll.closed || poll.needsDecision) return res.status(400).json({ message: 'Nothing to close' });
  if (!poll.votes.length) return res.status(400).json({ message: 'No votes yet' });
  resolve(group, true);
  await group.save();
  res.json(group.poll);
}));

router.post('/:id/poll/decide', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  if (!isCreator(group, req.user.id)) return res.status(403).json({ message: 'Only the organizer can do this' });
  const poll = group.poll;
  if (!poll?.needsDecision) return res.status(400).json({ message: 'There is no tie to decide' });
  const { leaders } = tally(poll);
  if (!leaders.includes(req.body.winner)) return res.status(400).json({ message: 'Choose one of the tied restaurants' });
  poll.closed = true; poll.winner = req.body.winner; poll.closedAt = new Date(); poll.closedBy = req.user.id; poll.needsDecision = false;
  await group.save();
  res.json(group.poll);
}));

router.post('/:id/poll/reset', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  if (!isCreator(group, req.user.id)) return res.status(403).json({ message: 'Only the organizer can do this' });
  group.selections = [];
  group.poll = undefined;
  await group.save();
  res.json({ message: 'Poll cleared' });
}));

export default router;