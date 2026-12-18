import { Router } from 'express';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Group } from '../models.js';
import { auth } from '../middleware/auth.js';
import { analyzeGroup } from '../services/analysis.js';

const router = Router();
const makeCode = () => crypto.randomBytes(4).toString('hex').toUpperCase();
const notFound = { message: 'Group not found or you are not a member' };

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

const strList = (v, max = 30) =>
  (Array.isArray(v) ? v : []).map(x => String(x).trim().slice(0, 60)).filter(Boolean).slice(0, max);

const wrap = fn => (req, res, next) => fn(req, res, next).catch(next);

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

// ----- analysis -----
router.get('/:id/recommendations', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  const r = Number(req.query.radiusKm);
  res.json(await analyzeGroup(group, { radiusKm: r >= 1 && r <= 25 ? r : undefined }));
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

// ----- poll -----
router.post('/:id/poll', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  const options = [...new Set((req.body.options || []).map(x => String(x).trim().slice(0, 100)).filter(Boolean))].slice(0, 6);
  if (options.length < 2) return res.status(400).json({ message: 'Add at least two restaurant options' });
  group.poll = {
    question: String(req.body.question || 'Where should we eat?').trim().slice(0, 120),
    options, votes: [], createdBy: req.user.id, createdAt: new Date()
  };
  await group.save();
  res.json(group.poll);
}));

router.post('/:id/poll/vote', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  if (!group.poll || !group.poll.options.includes(req.body.option)) return res.status(400).json({ message: 'Choose a valid poll option' });
  const old = group.poll.votes.find(v => String(v.user) === req.user.id);
  if (old) old.option = req.body.option; else group.poll.votes.push({ user: req.user.id, option: req.body.option });
  await group.save();
  res.json(group.poll);
}));

export default router;