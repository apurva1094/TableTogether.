import { api } from './api';

export default function PollPanel({ group, poll, user, busy, run, refresh, onAnalyze }) {
  const idOf = x => String(x?._id || x);
  const myId = String(user?.id);
  const members = group.members || [];
  const selections = group.selections || [];
  const isCreator = idOf(group.creator) === myId;
  const hasPoll = !!poll?.options?.length;

  const post = (path, body) => run(async () => {
    await api(`/groups/${group._id}${path}`, { method: 'POST', body: JSON.stringify(body || {}) });
    await refresh();
  });

  // ----- before the poll exists: everyone picks restaurants -----
  if (!hasPoll) {
    const mine = selections.find(s => idOf(s.user) === myId);
    const waiting = Math.max(0, members.length - selections.length);
    return (
      <div className="panel mt-4">
        <h3>Restaurant voting poll</h3>
        <p className="muted text-sm mb-2">The poll is created automatically once every member has picked at least 2 restaurants.</p>
        <div className="flex flex-wrap gap-2 mb-3">
          {members.map((m, i) => {
            const done = selections.some(s => idOf(s.user) === idOf(m.user));
            return <span key={i} className={`chip ${done ? 'selected' : ''}`}>{m.name}{done ? ' ✓' : ' (waiting)'}</span>;
          })}
        </div>
        {mine
          ? <p className="text-sm">Your picks: {mine.options.join(', ')}. Waiting for {waiting} more member{waiting === 1 ? '' : 's'}.</p>
          : <p className="muted text-sm">Tap the button, tick at least 2 restaurants and submit your picks.</p>}
        <div className="flex flex-wrap gap-2 mt-3">
          <button type="button" className="outlinebtn" onClick={onAnalyze} disabled={busy}>{mine ? 'Change my picks' : 'Analyze group and pick'}</button>
          {isCreator && selections.length > 0 && waiting > 0 && (
            <button type="button" className="outlinebtn" disabled={busy}
              onClick={() => window.confirm('Start voting now with the picks submitted so far?') && post('/poll/start')}>
              Start voting now
            </button>
          )}
        </div>
      </div>
    );
  }

  // ----- poll exists: voting / tiebreaker / result -----
  const votes = poll.votes || [];
  const counts = Object.fromEntries(poll.options.map(o => [o, votes.filter(v => v.option === o).length]));
  const myVote = votes.find(v => idOf(v.user) === myId)?.option;
  const max = Math.max(0, ...Object.values(counts));
  const leaders = max > 0 ? poll.options.filter(o => counts[o] === max) : [];
  const open = !poll.closed && !poll.needsDecision;

  return (
    <div className="panel mt-4">
      <h3>Restaurant voting poll</h3>
      <p className="muted text-sm mb-3">{poll.question}</p>

      {poll.tiebreaker && !poll.closed && (
        <div className="alert">It was a tie, so this is a tiebreaker round. Vote again between these restaurants.</div>
      )}

      {poll.closed && (
        <div className="panel mb-3" style={{ borderColor: 'var(--clay, #b5654a)' }}>
          <small className="muted">POLL FINALIZED</small>
          <h3>🎉 {poll.winner} wins!</h3>
          <a className="textlink" target="_blank" rel="noreferrer"
            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(poll.winner + ' ' + (group.area || ''))}`}>
            Open in Google Maps ↗
          </a>
        </div>
      )}

      {poll.options.map(o => (
        <button type="button" key={o} disabled={!open || busy}
          className={`polloption ${myVote === o ? 'mine' : ''}`}
          style={poll.closed && o === poll.winner ? { fontWeight: 700 } : undefined}
          onClick={() => post('/poll/vote', { option: o })}>
          <span>{poll.closed && o === poll.winner ? '🏆 ' : ''}{o}</span>
          <b>{counts[o]} vote{counts[o] === 1 ? '' : 's'}</b>
        </button>
      ))}

      {open && <small className="muted">{votes.length} of {members.length} voted. Tap a restaurant to vote or change your vote. Voting closes when everyone has voted.</small>}
      {poll.closed && <small className="muted">Voting is closed. Votes can no longer be changed.</small>}

      {poll.needsDecision && (
        isCreator ? (
          <div className="mt-3">
            <p className="text-sm mb-2">Still tied after the tiebreaker. As the organizer, choose the final restaurant:</p>
            <div className="flex flex-wrap gap-2">
              {leaders.map(o => <button type="button" key={o} className="outlinebtn" disabled={busy} onClick={() => post('/poll/decide', { winner: o })}>{o}</button>)}
            </div>
          </div>
        ) : <p className="muted text-sm mt-3">Still tied after the tiebreaker. Waiting for the organizer to choose.</p>
      )}

      {isCreator && (
        <div className="flex flex-wrap gap-2 mt-3">
          {open && votes.length > 0 && (
            <button type="button" className="outlinebtn" disabled={busy}
              onClick={() => window.confirm('Close voting now? Members who have not voted will be left out.') && post('/poll/close')}>
              Close voting now
            </button>
          )}
          <button type="button" className="outlinebtn" disabled={busy}
            onClick={() => window.confirm('Start over? This clears everyone\'s picks, the votes and the result.') && post('/poll/reset')}>
            Start over
          </button>
        </div>
      )}
    </div>
  );
}