// Builds an app.gtowizard.com "solutions" link for a replayed hand: the whole
// line (every preflop action, then board + one actions parameter per postflop
// street) so GTO Wizard opens with the hand already walked in, at its last
// action.
//
// The URL format below was checked by hand in the browser (see the "GTO
// Wizard link format" notes in the PokerFlow GTO handout). The parts that
// matter for this file:
//   - one letter per action in turn order: F fold, C call, X check,
//     R<size> bet/raise-to in bb, RAI all-in
//   - preflop_actions starts at UTG; postflop uses flop_actions /
//     turn_actions / river_actions and a single `board` string with the turn
//     and river appended - so the board is the one at the hand's last action
//   - history_spot is the index of the action to view, counted across ALL
//     streets. This points it at the hand's last action. (Preflop-only links
//     honour it; on 2026-12-20 a postflop link opened at spot 0 with the
//     line loaded in the strip at the bottom.)
//   - sizes are NOT snapped by GTO Wizard: a raise size the sim does not have
//     gives "There is no solution for this spot". So preflop raises take the
//     sim's own sizes, from the GTO preflop tree the backend holds (see
//     getPreflopLine and GET /api/gto/preflop-line); postflop sizes are the
//     hand's own, since no postflop tree is stored.

// Fixed for now (6-max cash, NL25 rake, 100bb): the only sim the rest of the
// app compares against, and the one the backend's preflop tree comes from.
export const GTO_SIM = { gametype: 'Cash6mGeneral_6mNL25R25', depth: 100 };

const SOLUTIONS_URL = 'https://app.gtowizard.com/solutions';

// "About 100bb" is the same 80-130bb band the preflop-comparison plan uses;
// the sim's sizes only fit hands near its 100bb.
const MIN_STACK_BB = 80;
const MAX_STACK_BB = 130;

// Labels from the button clockwise - same order as the backend's
// POSITIONS_BY_SIZE[6] in statsEngine.js (that one can't be imported here).
const SIX_MAX_FROM_BUTTON = ['BTN', 'SB', 'BB', 'UTG', 'HJ', 'CO'];

// Fallback only, for when the backend's tree can't be reached: the raise
// sizes (in bb) read off GTO Wizard by hand for the spots checked there,
// keyed by `${actingSeat}|${raisesSoFar}|${seatOfLastRaiser}` (open = 0
// raises, 3-bet = 1, ...). All 14 match the tree. A raise in a spot not
// listed keeps the hand's own size and flags the export as unverified.
const PREFLOP_RAISE_SIZES = {
  'UTG|0|': [2.5],
  'HJ|0|': [2.5],
  'CO|0|': [2.5],
  'BTN|0|': [2.5],
  'SB|0|': [3.5],
  'BTN|1|CO': [8],
  'SB|1|BTN': [11],
  'BB|1|BTN': [13.5],
  'BB|1|SB': [10.5],
  'CO|2|BTN': [21.5],
  'SB|2|BTN': [20],
  'BB|2|BTN': [20],
  'SB|2|BB': [22],
  'BTN|3|CO': [43],
};

const NON_ACTIONS = new Set(['POST_SB', 'POST_BB', 'SHOW_HAND', 'MUCK']);
const POSTFLOP_PARAM = { FLOP: 'flop_actions', TURN: 'turn_actions', RIVER: 'river_actions' };

const fail = (reason) => ({ ok: false, reason });

// 6-handed only: the seat labels depend on how many players were dealt in.
// Returns { [playerName]: position } or null when the hand isn't 6-handed
// or has no dealer flag to count from.
export function getSixMaxPositions(players) {
  const active = (players || [])
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => !p.isSittingOut)
    .sort((a, b) => (a.p.seat ?? a.i) - (b.p.seat ?? b.i))
    .map(({ p }) => p);
  if (active.length !== 6) return null;
  const dealerIdx = active.findIndex((p) => p.isDealer);
  if (dealerIdx === -1) return null;
  const map = {};
  SIX_MAX_FROM_BUTTON.forEach((label, i) => {
    map[active[(dealerIdx + i) % 6].name] = label;
  });
  return map;
}

function getBigBlind(actions) {
  const posts = (actions || []).filter((a) => a.actionType === 'POST_BB').map((a) => Number(a.amount) || 0);
  const bb = Math.max(0, ...posts);
  return bb > 0 ? bb : null;
}

// Same definition as effectiveStackCalculator.js on the backend (hero's
// stack vs the biggest other stack, in bb), recomputed here because
// PokerNow hands never get the stored value (no stakes to read the bb from).
function getEffectiveStackBB(hand, bb) {
  const dealt = (hand.players || []).filter((p) => !p.isSittingOut && typeof p.stack === 'number');
  const hero = dealt.find((p) => p.isHero) ?? dealt[0];
  if (!hero) return null;
  const others = dealt.filter((p) => p !== hero).map((p) => p.stack);
  if (others.length === 0) return null;
  return Math.min(hero.stack, Math.max(...others)) / bb;
}

// Cards come from the parsers as rank + suit ("As", "Td"); some sites write
// ten as "10". GTO Wizard wants "T" and a lowercase suit.
function formatCard(card) {
  const suit = card.slice(-1).toLowerCase();
  const rank = card.slice(0, -1).toUpperCase();
  return `${rank === '10' ? 'T' : rank}${suit}`;
}

const formatSize = (bb) => String(Math.round(bb * 10) / 10);

function snapPreflopRaise(sizeBB, key) {
  const sizes = PREFLOP_RAISE_SIZES[key];
  if (!sizes) return { size: formatSize(sizeBB), known: false, changed: false };
  const nearest = sizes.reduce((best, s) => (Math.abs(s - sizeBB) < Math.abs(best - sizeBB) ? s : best));
  return { size: formatSize(nearest), known: true, changed: Math.abs(nearest - sizeBB) >= 0.05 };
}

// Walks hand.actions once and returns the encoded line per street, e.g.
// { PREFLOP: ['F','F','R2.5','C'], FLOP: ['X','R1.8','C'] }, plus bookkeeping
// for the checks above. amounts follow the replayer's rules: BET/RAISE
// amounts are the player's raise-to total for the street, CALL amounts are
// the increment added.
//
// preflop.steps is the same preflop line as the backend's tree lookup takes
// it (F, C, X, R a raise short of all-in, A all-in), preflop.raiseBB each
// preflop raise's own size (null for every other action), for telling
// whether the tree's size moved it, and preflop.said each action in words
// ("HJ's limp"), for naming the one where a line leaves the tree.
function encodeActions(hand, positions, bb) {
  const stackOf = Object.fromEntries((hand.players || []).map((p) => [p.name, p.stack]));
  const lines = { PREFLOP: [], FLOP: [], TURN: [], RIVER: [] };
  const preflop = { steps: [], raiseBB: [], said: [] };
  // Index (across streets) of the hand's last action, kept for the preflop
  // part alone as well: a link without the postflop part must not point
  // past the end of its own line.
  const last = { all: -1, preflop: -1 };
  let index = 0;

  let street = 'PREFLOP';
  let streetTotal = {}; // per player, this street only
  let committed = {}; // per player, all earlier streets
  const folded = new Set();
  let raises = 0;
  let lastRaiserSeat = '';
  const unverified = { preflop: false, postflop: false };
  let snapped = false;
  let playersAtFlop = null;

  for (const a of hand.actions || []) {
    const t = a.actionType;
    if (a.street && a.street !== street) {
      if (street === 'PREFLOP') playersAtFlop = Object.keys(positions).filter((n) => !folded.has(n)).length;
      for (const [n, v] of Object.entries(streetTotal)) committed[n] = (committed[n] || 0) + v;
      streetTotal = {};
      street = a.street;
    }
    const amount = Number(a.amount) || 0;

    if (t === 'POST_SB' || t === 'POST_BB') {
      streetTotal[a.player] = amount;
      continue;
    }
    if (NON_ACTIONS.has(t) || !Object.hasOwn(positions, a.player)) continue;

    let code;
    let step;
    let raiseBB = null;
    if (t === 'FOLD') {
      folded.add(a.player);
      code = step = 'F';
    } else if (t === 'CHECK') {
      code = step = 'X';
    } else if (t === 'CALL') {
      streetTotal[a.player] = (streetTotal[a.player] || 0) + amount;
      code = step = 'C';
    } else if (t === 'BET' || t === 'RAISE') {
      streetTotal[a.player] = amount;
      const stack = stackOf[a.player];
      const allIn = typeof stack === 'number' && (committed[a.player] || 0) + amount >= stack;
      step = allIn ? 'A' : 'R';
      raiseBB = amount / bb;
      if (allIn) {
        code = 'RAI';
      } else if (street === 'PREFLOP') {
        const key = `${positions[a.player]}|${raises}|${lastRaiserSeat}`;
        const s = snapPreflopRaise(raiseBB, key);
        if (!s.known) unverified.preflop = true;
        if (s.changed) snapped = true;
        code = `R${s.size}`;
      } else {
        // Postflop tree sizes aren't stored, so the hand's own size goes in.
        unverified.postflop = true;
        code = `R${formatSize(raiseBB)}`;
      }
      if (street === 'PREFLOP') {
        raises += 1;
        lastRaiserSeat = positions[a.player];
      }
    } else {
      continue;
    }

    lines[street].push(code);
    last.all = index;
    if (street === 'PREFLOP') {
      last.preflop = index;
      preflop.steps.push(step);
      preflop.raiseBB.push(step === 'R' ? raiseBB : null);
      // `raises` already counts this action if it was one.
      const raisedBefore = raises - (step === 'R' || step === 'A' ? 1 : 0);
      const verb = { F: 'fold', X: 'check', R: 'raise', A: 'all-in', C: raisedBefore === 0 ? 'limp' : 'call' }[step];
      preflop.said.push(`${positions[a.player]}'s ${verb}`);
    }
    index += 1;
  }

  return { lines, preflop, last, unverified, snapped, playersAtFlop };
}

function getBoardString(hand, streetsWithActions) {
  const board = hand.board || {};
  const last = ['RIVER', 'TURN', 'FLOP'].find((s) => streetsWithActions.has(s));
  if (!last) return null;
  // Each street's array is cumulative (turn already holds the flop cards).
  const cards = board[last.toLowerCase()];
  const need = { FLOP: 3, TURN: 4, RIVER: 5 }[last];
  if (!cards || cards.length !== need) return null;
  return cards.map(formatCard).join('');
}

// The checks every export goes through, then the encoded line.
function analyse(hand) {
  if (!hand) return fail('No hand loaded');
  if (hand.gameType === 'PLO') return fail('GTO Wizard export covers hold’em only');

  const positions = getSixMaxPositions(hand.players);
  if (!positions) return fail('GTO Wizard export covers 6-handed hands only');

  const bb = getBigBlind(hand.actions);
  if (!bb) return fail('Big blind unknown for this hand');

  const stackBB = getEffectiveStackBB(hand, bb);
  if (stackBB == null) return fail('Stack depth unknown for this hand');
  if (stackBB < MIN_STACK_BB || stackBB > MAX_STACK_BB) {
    return fail(`Covers about 100bb hands only (this one is ${Math.round(stackBB)}bb)`);
  }

  const encoded = encodeActions(hand, positions, bb);
  if (encoded.lines.PREFLOP.length === 0) return fail('No preflop actions recorded');
  return { ok: true, encoded };
}

// The hand's preflop line as the backend's GTO tree lookup takes it, e.g.
// "F-F-F-R-F-C" - or null when the hand can't be exported at all. Its
// answer (GTO Wizard's own codes, sizes included) goes back into
// buildGtoWizardExport as `preflopCodes`.
export function getPreflopLine(hand) {
  const result = analyse(hand);
  return result.ok ? result.encoded.preflop.steps.join('-') : null;
}

// Whether GTO's code for a preflop step lands the action somewhere other
// than the hand had it: a raise of a different size, or a raise short of
// all-in that only GTO's jam can stand for.
function movedByTree(step, raiseBB, code) {
  if (step !== 'R') return false;
  if (code === 'RAI') return true;
  return Math.abs(Number(code.slice(1)) - raiseBB) >= 0.05;
}

const solutionsUrl = (params) => `${SOLUTIONS_URL}?${params.toString()}`;

function baseParams(preflopCodes) {
  return new URLSearchParams({
    soltab: 'strategy',
    solution_type: 'gwiz',
    gametype: GTO_SIM.gametype,
    depth: String(GTO_SIM.depth),
    preflop_actions: preflopCodes.join('-'),
  });
}

// Returns { ok: true, url, includesPostflop, postflopSkipped, snapped,
// unverified, leftTreeAt } or { ok: false, reason } (reason is shown to the
// user).
//   tree:            the backend's answer for the hand's preflop line (see
//                    getPreflopLine): { codes, leavesAt } - GTO Wizard's
//                    codes, and where the line leaves GTO's tree (null when
//                    it doesn't). Without it, raises fall back to the sizes
//                    in PREFLOP_RAISE_SIZES.
//   postflopSkipped: 'multiway' when 3+ players saw the flop, otherwise null
//   snapped:         a raise was moved onto the sim's size for that spot
//   unverified:      some size isn't known to be in the sim's tree, so the
//                    link may land on "no solution" at that action
//   leftTreeAt:      the action GTO's tree doesn't have ("HJ's limp"); the
//                    link then stops there, opening at that decision - GTO
//                    Wizard has no solution for anything after it
export function buildGtoWizardExport(hand, { tree = null } = {}) {
  const result = analyse(hand);
  if (!result.ok) return result;
  const { lines, preflop, last, unverified, playersAtFlop } = result.encoded;

  if (tree && tree.leavesAt != null && tree.codes.length === tree.leavesAt && tree.leavesAt < preflop.steps.length) {
    const params = baseParams(tree.codes);
    params.set('history_spot', String(tree.leavesAt));
    return {
      ok: true,
      url: solutionsUrl(params),
      includesPostflop: false,
      postflopSkipped: null,
      snapped: tree.codes.some((code, i) => movedByTree(preflop.steps[i], preflop.raiseBB[i], code)),
      unverified: false,
      leftTreeAt: preflop.said[tree.leavesAt],
    };
  }

  let preflopLine = lines.PREFLOP;
  let snapped = result.encoded.snapped;
  let preflopUnverified = unverified.preflop;
  if (tree && tree.leavesAt == null && tree.codes.length === preflopLine.length) {
    preflopLine = tree.codes;
    snapped = tree.codes.some((code, i) => movedByTree(preflop.steps[i], preflop.raiseBB[i], code));
    preflopUnverified = false;
  }

  const multiway = playersAtFlop != null && playersAtFlop > 2;
  const streetsWithActions = new Set(
    Object.keys(POSTFLOP_PARAM).filter((s) => lines[s].length > 0),
  );
  const board = multiway ? null : getBoardString(hand, streetsWithActions);

  const params = baseParams(preflopLine);
  if (board) {
    params.set('board', board);
    for (const [street, param] of Object.entries(POSTFLOP_PARAM)) {
      if (lines[street].length > 0) params.set(param, lines[street].join('-'));
    }
  }
  params.set('history_spot', String(board ? last.all : last.preflop));

  return {
    ok: true,
    url: solutionsUrl(params),
    includesPostflop: Boolean(board),
    postflopSkipped: multiway && streetsWithActions.size > 0 ? 'multiway' : null,
    snapped,
    unverified: preflopUnverified || (Boolean(board) && unverified.postflop),
    leftTreeAt: null,
  };
}
