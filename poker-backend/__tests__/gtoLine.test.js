import { existsSync } from 'node:fs';
import { describe, it, expect, beforeAll } from 'vitest';
import { loadGtoCharts, DEFAULT_GTO_CHARTS_PATH } from '../utils/gtoCharts.js';
import { resolveGtoLine, gtoCodesForLine, gtoChartPayload } from '../utils/gtoLine.js';
import { getGtoPreflopChart, getGtoPreflopCodes } from '../controllers/gtoController.js';

// The chart file isn't in git (see poker-backend/.gitignore): it's built by
// the gto-scraper and copied onto each machine by hand. Without it there's
// nothing to test against, so these skip rather than fail.
const hasCharts = existsSync(DEFAULT_GTO_CHARTS_PATH);

// Runs against the real chart file: the point is that the Range Matrix's
// fold/call/raise line lands on the right spot of GTO's actual tree.
describe.skipIf(!hasCharts)('resolveGtoLine', () => {
  let charts;
  beforeAll(() => {
    charts = loadGtoCharts();
  });

  const resolve = line => resolveGtoLine(charts, line === '' ? [] : line.split('-'));

  it('starts at UTG, first to act', () => {
    expect(resolve('')).toEqual({ spot: '', codes: [] });
  });

  it("takes GTO's sized raise for a raise", () => {
    expect(resolve('R')).toEqual({ spot: 'R', codes: ['R2.5'] });
    expect(resolve('R-C-C-R')).toEqual({ spot: 'R-C-C-R', codes: ['R2.5', 'C', 'C', 'R11'] });
  });

  it('takes the all-in for a raise where that is the only raise GTO has', () => {
    // UTG facing a 5-bet to 55bb: fold, call or jam.
    const line = 'R-C-C-R-F-R-C-C-F-R-F';
    expect(charts.actions(line)).toEqual(['F', 'C', 'RAI']);
    const resolved = resolve(`${line}-R`);
    expect(resolved.spot).toBe(`${line}-A`);
    expect(resolved.codes.at(-1)).toBe('RAI');
  });

  it("reaches the BB's option after an SB limp", () => {
    expect(resolve('F-F-F-F-C')).toEqual({ spot: 'F-F-F-F-C', codes: ['F', 'F', 'F', 'F', 'C'] });
    expect(resolve('F-F-F-F-C-R').spot).toBe('F-F-F-F-C-R'); // SB facing BB's raise
  });

  it('leaves the tree once the hand is over', () => {
    expect(resolve('F-F-F-F-F')).toBeNull(); // folded to the BB: the BB just wins
    expect(resolve('F-F-F-F-C-C')).toBeNull(); // the BB checks behind the limp
  });

  it("leaves the tree on an action GTO doesn't offer there", () => {
    expect(resolve('C')).toBeNull(); // UTG never limps
    expect(resolve('F-F-F-F-C-F')).toBeNull(); // the BB can't fold to a limp
  });
});

describe.skipIf(!hasCharts)('gtoChartPayload', () => {
  let charts;
  beforeAll(() => {
    charts = loadGtoCharts();
  });

  const payload = spot => gtoChartPayload(charts.chart(spot), charts.hands, []);

  it("describes the UTG open: every hand, GTO's numbers, the sizes", () => {
    const p = payload('');
    expect(p.seat).toBe('UTG');
    expect(p.actions).toEqual([
      { code: 'F', kind: 'fold' },
      { code: 'R2.5', kind: 'raise', size: 2.5 },
      { code: 'RAI', kind: 'allin' }
    ]);
    expect(Object.keys(p.hands)).toHaveLength(169);
    expect(p.hands.AA).toEqual({ weight: 1, freqs: [0, 0.9998, 0.0002] });
    expect(p.combos).toBeCloseTo(1326, 0);
    expect(p.summary.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 3);
    expect(p.reliable).toBe(true);
    expect(p.unreliableAt).toBeNull();
  });

  it('leaves out hands outside the range', () => {
    const p = payload('R-C-C-R-F-R-C-C-F-R-F');
    expect(p.hands['72o']).toBeUndefined();
    expect(p.hands.AA).toEqual({ weight: 0.3129, freqs: [0.1525, 0.4823, 0.3653] });
  });

  it('says where the solver had not converged', () => {
    const here = payload('R-C-C-R-F-R-C-C-F-R-F');
    expect(here).toMatchObject({ reliable: false, unreliableAt: 'here' });
    expect(here.evLoss).toBeCloseTo(0.3075, 4);
    expect(payload('F-A-C-F-F')).toMatchObject({ reliable: false, unreliableAt: 'earlier' });
  });
});

describe.skipIf(!hasCharts)('GET /api/gto/preflop', () => {
  function call(query) {
    const res = { statusCode: 200, body: null };
    res.status = code => { res.statusCode = code; return res; };
    res.json = body => { res.body = body; return res; };
    getGtoPreflopChart({ query }, res);
    return res;
  }

  it("answers with the chart for the line's spot", () => {
    const res = call({ line: 'R' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ found: true, spot: 'R', steps: ['R2.5'], seat: 'HJ' });
  });

  it('treats no line as UTG first in', () => {
    expect(call({}).body).toMatchObject({ found: true, spot: '', seat: 'UTG' });
  });

  it('says when the line has no GTO spot', () => {
    expect(call({ line: 'F-F-F-F-F' }).body).toEqual({ found: false });
  });

  it('refuses anything but F/C/R steps', () => {
    for (const line of ['R-X', 'RC', 'R-', '-R', ['R', 'C'], 'R-'.repeat(40) + 'R']) {
      expect(call({ line }).statusCode).toBe(400);
    }
  });
});

// A real hand's whole preflop line, for the hand replayer's GTO Wizard link.
describe.skipIf(!hasCharts)('gtoCodesForLine', () => {
  let charts;
  beforeAll(() => {
    charts = loadGtoCharts();
  });

  // The whole line's codes joined, or null where it leaves GTO's tree.
  const codes = line => {
    const { codes: mapped, leavesAt } = gtoCodesForLine(charts, line.split('-'));
    return leavesAt === null ? mapped.join('-') : null;
  };

  // Every size here was also read off GTO Wizard's own site by hand
  // (2026-12-20), so this pins the packed tree to what the link meets there.
  it("gives GTO Wizard's own sizes for whole lines, the last action included", () => {
    expect(codes('F-F-F-R-F-C')).toBe('F-F-F-R2.5-F-C'); // BB defends vs a BTN open
    expect(codes('F-F-F-F-R-R-C')).toBe('F-F-F-F-R3.5-R10.5-C'); // SB opens, BB 3-bets
    expect(codes('F-F-F-R-R')).toBe('F-F-F-R2.5-R11'); // SB 3-bets the BTN
    expect(codes('F-F-F-R-F-R')).toBe('F-F-F-R2.5-F-R13.5'); // BB 3-bets the BTN
    expect(codes('F-F-R-R-R')).toBe('F-F-R2.5-R8-R20'); // SB cold 4-bets
    expect(codes('F-F-F-F-R-R-R')).toBe('F-F-F-F-R3.5-R10.5-R22');
    expect(codes('F-F-R-R-F-F-R-R')).toBe('F-F-R2.5-R8-F-F-R21.5-R43');
    expect(codes('F-F-R-R-F-F-R-A-C')).toBe('F-F-R2.5-R8-F-F-R21.5-RAI-C');
  });

  it('takes the all-in for an all-in, even where GTO also has a sized raise', () => {
    expect(codes('R-A')).toBe('R2.5-RAI');
  });

  it("takes GTO's jam for a raise where that's the only raise it has", () => {
    const line = 'R-C-C-R-F-R-C-C-F-R-F'; // UTG facing a 5-bet: fold, call or jam
    expect(codes(`${line}-R`).split('-').at(-1)).toBe('RAI');
  });

  it("treats an all-in facing a jam as a call - in the 100bb sim, that's what it is", () => {
    expect(codes('R-A-A')).toBe('R2.5-RAI-C');
  });

  it("checks the BB's option after an SB limp", () => {
    expect(codes('F-F-F-F-C-X')).toBe('F-F-F-F-C-X');
  });

  it('runs to the end of the hand, including everyone folding to the BB', () => {
    expect(codes('F-F-F-F-F')).toBe('F-F-F-F-F');
  });

  it("says where the line leaves GTO's tree, with the codes up to there", () => {
    expect(gtoCodesForLine(charts, ['C'])).toEqual({ codes: [], leavesAt: 0 }); // UTG open-limps
    expect(gtoCodesForLine(charts, 'F-C-F-F-F-X'.split('-'))).toEqual({ codes: ['F'], leavesAt: 1 }); // HJ does
    expect(gtoCodesForLine(charts, ['R', 'X'])).toEqual({ codes: ['R2.5'], leavesAt: 1 }); // nothing to check facing an open
  });
});

describe.skipIf(!hasCharts)('GET /api/gto/preflop-line', () => {
  function call(query) {
    const res = { statusCode: 200, body: null };
    res.status = code => { res.statusCode = code; return res; };
    res.json = body => { res.body = body; return res; };
    getGtoPreflopCodes({ query }, res);
    return res;
  }

  it("answers with GTO Wizard's codes for the hand's line", () => {
    expect(call({ line: 'F-F-F-R-F-C' }).body).toEqual({ found: true, codes: ['F', 'F', 'F', 'R2.5', 'F', 'C'] });
  });

  it('says where the line leaves the tree, and what it had up to there', () => {
    expect(call({ line: 'C' }).body).toEqual({ found: false, leavesAt: 0, codes: [] });
    expect(call({ line: 'F-C-F-F-F-X' }).body).toEqual({ found: false, leavesAt: 1, codes: ['F'] });
  });

  it('refuses anything but F/C/X/R/A steps', () => {
    for (const line of [undefined, '', 'R-B', 'R2.5', 'RC', '-R', ['R'], 'R-'.repeat(40) + 'R']) {
      expect(call({ line }).statusCode).toBe(400);
    }
  });
});
