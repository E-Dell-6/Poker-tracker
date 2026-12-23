// Display constants shared by the range-matrix page's grid (HandMatrix), the
// line's seat cards (PreflopMatrixControls) and the side panel
// (RangeSidePanel).

// The three preflop actions in display order. `pctKey` reads both shapes
// those components consume: an API cell (statsEngine.js's
// finalizeMatrixCell) and a whole-node aggregate (preflopWalk.js's
// summarizeBucket) - they share fold/call/raise/total and the *Pct keys.
// Colors live in theme.css's --color-action-* tokens.
export const ACTIONS = [
  { key: 'fold', label: 'Fold', pctKey: 'foldPct', color: 'var(--color-action-fold)' },
  { key: 'call', label: 'Call', pctKey: 'callPct', color: 'var(--color-action-call)' },
  { key: 'raise', label: 'Raise', pctKey: 'raisePct', color: 'var(--color-action-raise)' }
];

// GTO's actions by kind (see the backend's gtoLine.js describeAction). The
// API lists them in the same order as ACTIONS - fold, call or check, raise,
// all-in - so both grids stack their bars alike. A check is the passive
// option, so it takes call's color; an all-in is the far end of raising.
const GTO_ACTION_STYLE = {
  fold: { label: 'Fold', color: 'var(--color-action-fold)' },
  check: { label: 'Check', color: 'var(--color-action-call)' },
  call: { label: 'Call', color: 'var(--color-action-call)' },
  raise: { label: 'Raise', color: 'var(--color-action-raise)' },
  allin: { label: 'All-in', color: 'var(--color-action-allin)' }
};

// "Fold" / "Raise 2.5bb" / "All-in"
export function gtoActionLabel(action) {
  const { label } = GTO_ACTION_STYLE[action.kind];
  return action.kind === 'raise' ? `${label} ${action.size}bb` : label;
}

export function gtoActionColor(action) {
  return GTO_ACTION_STYLE[action.kind].color;
}

// Why a GTO chart can be off, or null when the solver converged: shown on
// the GTO grid's warning badge and in the side panel. `unreliableAt` comes
// from the backend's gtoLine.js gtoChartPayload.
export function gtoReliabilityNote(chart) {
  if (!chart || chart.reliable) return null;
  if (chart.unreliableAt === 'here') {
    const loss = chart.evLoss != null ? ` (EV loss ${(chart.evLoss * 100).toFixed(1)}% of the pot)` : '';
    return `The solver didn't fully converge at this spot${loss}, so this chart can be off.`;
  }
  return "The solver didn't fully converge earlier on this line, so the ranges reaching this spot - and this chart - can be off.";
}

// "1 hand" / "1,284 hands"
export function formatHandCount(n) {
  return `${n.toLocaleString()} ${n === 1 ? 'hand' : 'hands'}`;
}
