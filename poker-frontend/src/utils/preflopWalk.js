// Seat-by-seat preflop action-tree walker for the Range Matrix page.
//
// Every seat is hero: since hero's history covers every position across
// many different hands, we have real aggregate stats for hero acting from
// ANY seat facing ANY recorded situation - not just one fixed "hero
// position" with opponents filled in around it. So the sequence bar walks
// the whole hand in real action order, and at every step the numbers shown
// are hero's own historical fold/call/raise split for being in that exact
// seat facing that exact situation.
//
// This replays real no-limit hold'em action rules: action starts at UTG
// (first to act preflop) and proceeds clockwise; a raise reopens the action
// to every other live (non-folded) seat, in order starting right after the
// raiser, ending back at the raiser's own seat (who doesn't need to act
// again unless someone re-raises after them, which starts a new round the
// same way). This is what lets a seat reappear later in the sequence (e.g.
// BTN opens, gets 3-bet, and BTN's own facing-the-3-bet decision is a
// second, later card) - mirrors the reference mockup showing BTN and BB
// twice.

import { scenarioForLevel, SEATS_BY_SIZE } from './handGrid';

// `path` is an ordered array of already-decided steps:
// { position, scenario, facingPosition, action }. `seats` is the acting
// order for the table size in view (SEATS_BY_SIZE[6|7|8|9]) - defaults to
// 6-max when omitted. Returns either { complete: true, folded } once the
// hand's preflop action is settled (one seat left live, or a betting round
// closes with no new raise), or { complete: false, folded, openSeats }
// where openSeats is every seat still to act in the CURRENT round, in
// order - all of them share the same scenario/facingPosition, since a
// betting round is exactly "everyone responding to the same last raise" (or
// to nothing yet, at level 0). Exposing the whole round (not just the next
// seat) is what lets the UI show every position UTG->BB up front and skip
// straight to e.g. "BTN raises": the caller auto-fills fold for whichever
// openSeats entries come before the one actually clicked.
export function computeWalk(path, seats = SEATS_BY_SIZE[6]) {
  const folded = new Set();
  let toAct = [...seats];
  let i = 0;
  let level = 0;
  let facingPosition = null;

  for (const step of path) {
    if (step.action === 'fold') {
      folded.add(step.position);
      // Everyone else has folded: the last seat wins the pot uncontested.
      // With no raise yet that's the BB being folded to - a walk, which is
      // no decision at all: BB's option only exists once someone limps.
      if (seats.length - folded.size === 1) return { complete: true, folded };
    }

    if (step.action === 'raise') {
      const raiserIdx = seats.indexOf(step.position);
      const rotated = [...seats.slice(raiserIdx + 1), ...seats.slice(0, raiserIdx)];
      toAct = rotated.filter(s => !folded.has(s));
      i = 0;
      level++;
      facingPosition = step.position;
      if (toAct.length === 0) return { complete: true, folded };
      continue;
    }

    i++;
    if (i >= toAct.length) return { complete: true, folded };
  }

  // No extra completion check needed here: every way a hand ends (everyone
  // folds to one seat, everyone folds to an uncontested raiser, or a round
  // closes with no new raise) is already caught inside the loop above.

  const scenario = scenarioForLevel(level);
  const roundFacingPosition = level === 0 ? null : facingPosition;

  return {
    complete: false,
    folded,
    openSeats: toAct.slice(i).map(position => ({ position, scenario, facingPosition: roundFacingPosition }))
  };
}

// The line before `node`'s decision, as the F/C/R steps the GTO chart API
// takes (api/gto.js): exactly the spot that node is - not just its seat and
// scenario, which is all hero's own stats are keyed by. A committed node
// comes after the path up to it. An open one comes after the whole path
// plus a fold from every open seat before it this round: the same folds
// committing an action on it fills in (PreflopMatrixPage's commitOpenSeat).
const LINE_STEP = { fold: 'F', call: 'C', raise: 'R' };

export function gtoLineForNode(path, node, openSeats = []) {
  if (!node) return null;
  if (node.decided) return path.slice(0, node.index).map(step => LINE_STEP[step.action]).join('-');
  const before = openSeats.findIndex(seat => seat.position === node.position);
  if (before === -1) return null;
  return [...path.map(step => LINE_STEP[step.action]), ...Array(before).fill('F')].join('-');
}

// An open seat with no decision behind it: the BB while nobody has limped.
// Every open seat before it folds when it's picked (PreflopMatrixPage's
// commitOpenSeat), and a hand folded around to the BB is over - a walk.
// BB's option only exists once someone limps, which is also why hero's own
// stats for the BB in an unraised pot (rfi.BB) are all limped pots: they
// belong to the BB after a limp, never to this node. (With no raise yet,
// the path holds only folds and limps, so any call in it is a limp.)
export function isWalkToBigBlind(path, node, seats = SEATS_BY_SIZE[6]) {
  return !!node && !node.decided && node.scenario === 'rfi'
    && node.position === seats[seats.length - 1]
    && !path.some(step => step.action === 'call');
}

// stats.preflopMatrix[tableSize][scenario][position] (rfi) or
// [scenario][position][facingPosition] (everything else) - the flat
// { [token]: cell } slice for one node, or null if hero has no recorded
// hands there. `matrixRoot` is already the tableSize-sliced object
// (stats.preflopMatrix['6'|'7'|'8']).
export function getMatrixBucket(matrixRoot, scenario, position, facingPosition) {
  if (!matrixRoot || !position) return null;
  if (scenario === 'rfi') return matrixRoot.rfi?.[position] || null;
  return matrixRoot[scenario]?.[position]?.[facingPosition] || null;
}

// Aggregates fold/call/raise/total across every hand token in a bucket -
// the overall rate for a node (e.g. "UTG's RFI: fold 62% / call 8% / raise
// 30%"), as opposed to the grid's per-hand-token breakdown.
export function summarizeBucket(tokens) {
  let fold = 0, call = 0, raise = 0, total = 0;
  for (const c of Object.values(tokens || {})) {
    fold += c.fold; call += c.call; raise += c.raise; total += c.total;
  }
  const pct = n => total > 0 ? Math.round((n / total) * 1000) / 10 : 0;
  return { fold, call, raise, total, foldPct: pct(fold), callPct: pct(call), raisePct: pct(raise) };
}
