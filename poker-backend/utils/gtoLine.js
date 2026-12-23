// Matches the Range Matrix's action line to a spot in the GTO preflop tree
// (utils/gtoCharts.js), and shapes that spot's chart for the frontend.
//
// The line only knows fold, call and raise (F/C/R), like hero's own stats
// (see statsEngine.js's classifyHeroPreflopMatrixDecision). The tree is
// more specific, so each step takes what GTO offered at that point:
// - a call is a check when there's nothing to call (BB after an SB limp);
// - a raise is GTO's sized raise there, or its all-in when that's the only
//   raise it has (e.g. facing a 5-bet, where the options are fold, call or
//   jam).

function pick(offered, step) {
  if (step === 'F') return offered.includes('F') ? 'F' : null;
  if (step === 'C') return offered.includes('C') ? 'C' : offered.includes('X') ? 'X' : null;
  if (step === 'R') {
    const sized = offered.find(code => code.startsWith('R') && code !== 'RAI');
    return sized ?? (offered.includes('RAI') ? 'RAI' : null);
  }
  return null;
}

// Spot ids leave out sizes: R22 is 'R', and the all-in is 'A'.
function token(code) {
  if (code === 'RAI') return 'A';
  return code.startsWith('R') ? 'R' : code;
}

// `steps` is the line as F/C/R, in action order. Returns the GTO spot it
// leads to and the action GTO took at each step (sizes included, e.g.
// ['R2.5', 'C', 'F']), or null when the line leaves GTO's tree: an action
// GTO doesn't offer there, or a hand that's already over (everyone folding
// to the BB ends it - there's no BB decision to show).
export function resolveGtoLine(charts, steps) {
  let spot = '';
  const codes = [];
  for (const step of steps) {
    const offered = charts.actions(spot);
    const code = offered && pick(offered, step);
    if (!code) return null;
    codes.push(code);
    spot = spot === '' ? token(code) : `${spot}-${token(code)}`;
  }
  return charts.has(spot) ? { spot, codes } : null;
}

// A step of a real hand's line (see gtoCodesForLine): F fold, C call,
// X check, R a raise short of all-in, A all-in. GTO's tree has at most one
// sized raise per spot and always its all-in beside it, so a raise only
// needs to say whether it was all-in. An all-in into a spot with nothing
// left to raise (facing a jam) is a call there: in the 100bb sim both
// players are all-in either way.
function pickExact(offered, step) {
  if (step === 'X') return offered.includes('X') ? 'X' : null;
  if (step === 'A') return offered.includes('RAI') ? 'RAI' : pick(offered, 'C');
  return pick(offered, step);
}

// GTO Wizard's own action codes for a real hand's whole preflop line, e.g.
// F-F-F-R-F-C -> ['F', 'F', 'F', 'R2.5', 'F', 'C']: what the hand replayer's
// "Export to GTO Wizard" link is built from (the frontend's
// utils/gtoWizardLink.js), since GTO Wizard shows "no solution" for any
// size its tree doesn't have. Unlike resolveGtoLine, the line runs to the
// end of the preflop action - only each step's own decision has to be in
// the tree, not the spot after the last one.
// Returns { codes, leavesAt }: leavesAt is null when every step maps, or
// else the index of the first step GTO doesn't have (an open limp, say),
// with `codes` covering the steps before it - the decision a link can still
// open at.
export function gtoCodesForLine(charts, steps) {
  let spot = '';
  const codes = [];
  for (const [i, step] of steps.entries()) {
    const offered = charts.actions(spot);
    const code = offered && pickExact(offered, step);
    if (!code) return { codes, leavesAt: i };
    codes.push(code);
    spot = spot === '' ? token(code) : `${spot}-${token(code)}`;
  }
  return { codes, leavesAt: null };
}

export function describeAction(code) {
  if (code === 'F') return { code, kind: 'fold' };
  if (code === 'C') return { code, kind: 'call' };
  if (code === 'X') return { code, kind: 'check' };
  if (code === 'RAI') return { code, kind: 'allin' };
  return { code, kind: 'raise', size: Number(code.slice(1)) }; // raise to `size` bb
}

const combosOf = hand => (hand.length === 2 ? 6 : hand.endsWith('s') ? 4 : 12);
const round4 = x => Math.round(x * 10000) / 10000;

// One chart from gtoCharts.chart(), as the frontend draws it:
// - hands: only the hands in the acting range, each with its range weight
//   (share of its combos in the range) and its frequency for each action,
//   in `actions` order;
// - summary: each action's frequency across the whole range, weighting
//   every hand by its combos in range;
// - combos: how many of the 1,326 starting combos the range holds.
export function gtoChartPayload(chart, hands, codes) {
  const out = {};
  const totals = chart.actions.map(() => 0);
  let combos = 0;
  hands.forEach((hand, i) => {
    const weight = chart.weight[i];
    if (weight === 0) return;
    const freqs = chart.actions.map(action => chart.strategy[action][i]);
    out[hand] = { weight, freqs };
    const handCombos = weight * combosOf(hand);
    combos += handCombos;
    freqs.forEach((f, a) => { totals[a] += handCombos * f; });
  });
  return {
    spot: chart.spot,
    steps: codes,
    seat: chart.seat,
    actions: chart.actions.map(describeAction),
    hands: out,
    summary: combos > 0 ? totals.map(t => round4(t / combos)) : null,
    combos: Math.round(combos * 100) / 100,
    reliable: chart.reliable,
    // Whether the solver had converged: at this spot itself, or at an
    // earlier one on the line whose ranges this spot inherits.
    unreliableAt: chart.reliable ? null : (chart.unreliableFrom === chart.spot ? 'here' : 'earlier'),
    evLoss: chart.evLoss,
  };
}
