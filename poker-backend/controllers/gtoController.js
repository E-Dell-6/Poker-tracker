import { loadGtoCharts } from '../utils/gtoCharts.js';
import { resolveGtoLine, gtoCodesForLine, gtoChartPayload } from '../utils/gtoLine.js';

// Loaded on first use and kept: the whole tree is about 3 MB in memory and
// takes ~10 ms to load, and a chart lookup takes microseconds (see
// utils/gtoCharts.js). A failed load isn't kept, so the next request tries
// again.
let charts = null;
function gtoCharts() {
  charts ??= loadGtoCharts();
  return charts;
}

// The charts, or null after answering 503 when they can't be loaded.
function chartsOr503(res) {
  try {
    return gtoCharts();
  } catch (err) {
    console.error('GTO charts failed to load:', err.message);
    res.status(503).json({ message: 'GTO charts are not available on this server' });
    return null;
  }
}

// One F/C/R per decision; real preflop lines are far shorter than 40.
const LINE = /^[FCR](-[FCR]){0,39}$/;

// GET /api/gto/preflop?line=R-C-F - GTO's strategy (6-max, 100bb) for the
// player whose turn it is after `line`: the Range Matrix's action line,
// one F/C/R per decision in action order. No line is UTG, first to act.
// Answers { found: false } for a line that leaves GTO's tree (see
// resolveGtoLine).
export function getGtoPreflopChart(req, res) {
  const { line = '' } = req.query;
  if (typeof line !== 'string' || (line !== '' && !LINE.test(line))) {
    return res.status(400).json({ message: 'line must be F, C or R steps joined by "-"' });
  }

  const gto = chartsOr503(res);
  if (!gto) return;

  const resolved = resolveGtoLine(gto, line === '' ? [] : line.split('-'));
  if (!resolved) return res.json({ found: false });
  res.json({ found: true, ...gtoChartPayload(gto.chart(resolved.spot), gto.hands, resolved.codes) });
}

// A real hand's steps: F fold, C call, X check, R a raise short of all-in,
// A all-in (see gtoCodesForLine).
const HAND_LINE = /^[FCXRA](-[FCXRA]){0,39}$/;

// GET /api/gto/preflop-line?line=F-F-F-R-F-C - GTO Wizard's own codes, sizes
// included, for a hand's whole preflop line: { found: true, codes: ['F',
// 'F', 'F', 'R2.5', 'F', 'C'] }. Where the line leaves GTO's tree:
// { found: false, leavesAt, codes } - the index of the first step GTO
// doesn't have, and the codes before it. The hand replayer builds its GTO
// Wizard link from these.
export function getGtoPreflopCodes(req, res) {
  const { line } = req.query;
  if (typeof line !== 'string' || !HAND_LINE.test(line)) {
    return res.status(400).json({ message: 'line must be F, C, X, R or A steps joined by "-"' });
  }

  const gto = chartsOr503(res);
  if (!gto) return;

  const { codes, leavesAt } = gtoCodesForLine(gto, line.split('-'));
  res.json(leavesAt === null ? { found: true, codes } : { found: false, leavesAt, codes });
}
