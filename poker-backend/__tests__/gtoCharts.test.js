import { existsSync } from 'node:fs';
import { describe, it, expect, beforeAll } from 'vitest';
import { loadGtoCharts, DEFAULT_GTO_CHARTS_PATH } from '../utils/gtoCharts.js';

// The chart file isn't in git (see poker-backend/.gitignore): it's built by
// the gto-scraper and copied onto each machine by hand. Without it there's
// nothing to test against, so these skip rather than fail.
const hasCharts = existsSync(DEFAULT_GTO_CHARTS_PATH);

// Expected values are GTO Wizard's own numbers, as scraped into
// gto-scraper's gto_strategy.db.
describe.skipIf(!hasCharts)('gtoCharts', () => {
  let charts;
  beforeAll(() => {
    charts = loadGtoCharts();
  });

  const hand = token => charts.hands.indexOf(token);

  it('loads the whole 6-max 100bb preflop tree', () => {
    expect(charts.size).toBe(9336);
    expect(charts.gametype).toBe('Cash6mGeneral_6mNL25R25');
    expect(charts.depth).toBe(100);
  });

  it('orders hands like the frontend grid, row by row', () => {
    expect(charts.hands).toHaveLength(169);
    expect(charts.hands.slice(0, 3)).toEqual(['AA', 'AKs', 'AQs']);
    expect(charts.hands[13]).toBe('AKo');
    expect(charts.hands[14]).toBe('KK');
    expect(charts.hands[168]).toBe('22');
  });

  it('decodes the UTG open', () => {
    const c = charts.chart('');
    expect(c).toMatchObject({ seat: 'UTG', level: 0, actions: ['F', 'R2.5', 'RAI'], reliable: true, unreliableFrom: null });
    expect(c.weight[hand('AA')]).toBe(1);
    expect(c.strategy.F[hand('AA')]).toBe(0);
    expect(c.strategy['R2.5'][hand('AA')]).toBe(0.9998);
    expect(c.strategy.RAI[hand('AA')]).toBe(0.0002);
    expect(c.strategy.F[hand('72o')]).toBe(1);
  });

  it("gives back GTO Wizard's exact frequencies when they add up to 1.0001", () => {
    const c = charts.chart('R-C-C-R-F-R-C-C-F-R-F');
    expect(c.actions).toEqual(['F', 'C', 'RAI']);
    expect(c.strategy.F[hand('AA')]).toBe(0.1525);
    expect(c.strategy.C[hand('AA')]).toBe(0.4823);
    expect(c.strategy.RAI[hand('AA')]).toBe(0.3653);
    expect(c.weight[hand('AA')]).toBe(0.3129); // 0.3129313, rounded to 4 decimals
  });

  it('gives back a check option, and frequencies that add up to 0.9999', () => {
    const c = charts.chart('F-F-F-F-C'); // BB after an SB limp
    expect(c).toMatchObject({ seat: 'BB', actions: ['X', 'R3.5', 'RAI'] });
    expect(c.strategy.X[hand('72o')]).toBe(0.9999);
    expect(c.strategy['R3.5'][hand('72o')]).toBe(0);
    expect(c.strategy.RAI[hand('72o')]).toBe(0);
    expect(c.strategy['R3.5'][hand('AA')]).toBe(1);
  });

  it('gives weight 0 and no strategy for hands outside the range', () => {
    const c = charts.chart('R-C-C-R-F-R-C-C-F-R-F');
    const i = hand('72o');
    expect(c.weight[i]).toBe(0);
    for (const action of c.actions) expect(c.strategy[action][i]).toBe(0);
  });

  it('adds up to 1 for every hand in every range', () => {
    let checked = 0;
    let worst = 0;
    for (const id of charts.spotIds()) {
      const c = charts.chart(id);
      for (let i = 0; i < 169; i++) {
        if (c.weight[i] === 0) continue;
        const sum = c.actions.reduce((s, a) => s + c.strategy[a][i], 0);
        worst = Math.max(worst, Math.abs(sum - 1));
        checked++;
      }
    }
    expect(checked).toBe(280835);
    expect(worst).toBeLessThanOrEqual(0.00011); // GTO Wizard rounds to 4 decimals
  });

  it('says which spot makes a chart unreliable', () => {
    const own = charts.chart('R-C-C-R-F-R-C-C-F-R-F');
    expect(own.reliable).toBe(false);
    expect(own.unreliableFrom).toBe('R-C-C-R-F-R-C-C-F-R-F');
    expect(own.evLoss).toBeCloseTo(0.3075, 4);

    const inherited = charts.chart('F-A-C-F-F');
    expect(inherited.reliable).toBe(false);
    expect(inherited.unreliableFrom).toBe('F-A-C-F');
  });

  it('returns null for a line that is not in the tree', () => {
    expect(charts.has('R-C')).toBe(true);
    expect(charts.chart('X-X-X')).toBeNull();
  });
});
