router.post('/:id/poll/vote', wrap(async (req, res) => {
  const group = await memberGroup(req.params.id, req.user.id);
  if (!group) return res.status(404).json(notFound);
  if (!group.poll || !group.poll.options.includes(req.body.option)) return res.status(400).json({ message: 'Choose a valid poll option' });
  if (group.poll.closed) return res.status(400).json({ message: 'Voting is closed' });

  const old = group.poll.votes.find(v => String(v.user) === req.user.id);
  if (old) old.option = req.body.option; else group.poll.votes.push({ user: req.user.id, option: req.body.option });

  // Auto-finalize once every member has voted and there is a single leader
  const memberIds = new Set(group.members.map(m => String(m.user)));
  const voted = new Set(group.poll.votes.map(v => String(v.user)).filter(id => memberIds.has(id)));
  if (voted.size >= memberIds.size) {
    const counts = Object.fromEntries(group.poll.options.map(o => [o, 0]));
    group.poll.votes.forEach(v => { if (v.option in counts) counts[v.option]++; });
    const max = Math.max(...Object.values(counts));
    const leaders = group.poll.options.filter(o => counts[o] === max);
    if (leaders.length === 1) {
      group.poll.closed = true;
      group.poll.winner = leaders[0];
      group.poll.closedAt = new Date();
    }
  }

  await group.save();
  res.json(group.poll);
}));