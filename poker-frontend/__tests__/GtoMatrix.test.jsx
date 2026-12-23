import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { statsFixture, mockFetch, renderStudy } from './helpers/heroStats.jsx';
import { clearGtoChartCache } from '../src/api/gto.js';
import { GtoMatrix } from '../src/pages/Stats/PreflopMatrix/GtoMatrix.jsx';

// Hero's own cell, as statsEngine.js's finalizeMatrixCell shapes it.
function cell({ fold, call, raise }) {
  const total = fold + call + raise;
  const pct = n => Math.round((n / total) * 1000) / 10;
  return { fold, call, raise, total, foldPct: pct(fold), callPct: pct(call), raisePct: pct(raise), confidence: 'high' };
}

// GET /api/gto/preflop's answer, as the backend's gtoLine.js shapes it.
function gtoChart({ spot, seat, actions, hands, summary, combos = 1326, reliable = true, unreliableAt = null, evLoss = 0.001 }) {
  return { found: true, spot, steps: [], seat, actions, hands, summary, combos, reliable, unreliableAt, evLoss };
}

const UTG_OPEN = gtoChart({
  spot: '',
  seat: 'UTG',
  actions: [{ code: 'F', kind: 'fold' }, { code: 'R2.5', kind: 'raise', size: 2.5 }, { code: 'RAI', kind: 'allin' }],
  hands: {
    AA: { weight: 1, freqs: [0, 0.75, 0.25] },
    '72o': { weight: 1, freqs: [1, 0, 0] }
  },
  summary: [0.82, 0.17, 0.01]
});

const CO_OPEN = gtoChart({
  spot: 'F-F',
  seat: 'CO',
  actions: [{ code: 'F', kind: 'fold' }, { code: 'R2.3', kind: 'raise', size: 2.3 }],
  hands: { AA: { weight: 1, freqs: [0, 1] } },
  summary: [0.7, 0.3]
});

// HJ facing UTG's open, at a spot the solver didn't converge.
const HJ_VS_OPEN = gtoChart({
  spot: 'R',
  seat: 'HJ',
  actions: [{ code: 'F', kind: 'fold' }, { code: 'C', kind: 'call' }, { code: 'R8', kind: 'raise', size: 8 }],
  hands: { AA: { weight: 0.5, freqs: [0, 0.2, 0.8] } },
  summary: [0.9, 0.05, 0.05],
  combos: 26.52,
  reliable: false,
  unreliableAt: 'here',
  evLoss: 0.0234
});

const gtoGrid = () => document.querySelector('.gto-matrix-card .hand-matrix');
// The GTO card's legend: its labels also appear in the side panel.
const gtoLegend = () => document.querySelector('.gto-matrix-card .hm-legend');
const legendShows = label => waitFor(() => expect(within(gtoLegend()).getByText(label)).toBeInTheDocument());
const heroGrid = () => document.querySelector('.hand-matrix-card:not(.gto-matrix-card) .hand-matrix');
const panel = () => document.querySelector('.pfm-panel');
const gtoLines = () => globalThis.fetch.mock.calls
  .map(([url]) => String(url))
  .filter(u => u.includes('/api/gto/preflop'))
  .map(u => new URL(u, 'http://localhost').searchParams.get('line'));

describe('PreflopMatrixPage: GTO grid next to hero\'s', () => {
  beforeEach(() => {
    clearGtoChartCache();
    mockFetch(
      {
        ...statsFixture(),
        preflopMatrix: {
          6: { rfi: { UTG: { AA: cell({ fold: 0, call: 0, raise: 11 }) } } },
          7: { rfi: { UTG: { AA: cell({ fold: 0, call: 0, raise: 3 }) } } }
        }
      },
      null,
      { '': UTG_OPEN, 'F-F': CO_OPEN, R: HJ_VS_OPEN }
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function renderPage() {
    renderStudy('/study/range-matrix');
    await waitFor(() => expect(within(panel()).getByText('UTG · RFI')).toBeInTheDocument());
    await waitFor(() => expect(gtoGrid()).toBeInTheDocument());
    await legendShows('Raise 2.5bb');
  }

  it("shows GTO's strategy for the selected spot, with GTO's own actions and sizes", async () => {
    await renderPage();
    expect(within(gtoLegend()).getByText('Fold')).toBeInTheDocument();
    expect(within(gtoLegend()).getByText('All-in')).toBeInTheDocument();

    // AA is in GTO's range: bars. KK isn't in this payload: faded, like a
    // hand hero has never held.
    const aa = within(gtoGrid()).getByText('AA').closest('.hm-cell');
    expect(aa.querySelectorAll('.hm-bar')).toHaveLength(2); // raise and all-in; no fold
    expect(within(gtoGrid()).getByText('KK').closest('.hm-cell')).toHaveClass('hm-cell--empty');
    expect(gtoLines()).toEqual(['']);
  });

  // Full-height bars like hero's, so the grids compare cell for cell; how
  // much of the hand is in the range shows as how strong they are.
  it('draws full bars, fainter the less of the hand is in the range', async () => {
    await renderPage();
    const barsOf = token => within(gtoGrid()).getByText(token).closest('.hm-cell').querySelector('.hm-bars');
    expect(Number(barsOf('AA').style.opacity)).toBe(1); // always in UTG's range

    await userEvent.click(within(screen.getByRole('button', { name: 'UTG' }).closest('.pfm-node-card')).getByRole('button', { name: /Raise/ }));
    await legendShows('Raise 8bb');
    expect(barsOf('AA').style.height).toBe(''); // full height
    expect(Number(barsOf('AA').style.opacity)).toBeCloseTo(0.795, 3); // in range half the time
  });

  it('asks for the exact line of the card selected', async () => {
    await renderPage();

    // CO with UTG and HJ undecided: the spot where both folded.
    await userEvent.click(screen.getByRole('button', { name: 'CO' }));
    await legendShows('Raise 2.3bb');
    expect(gtoLines()).toContain('F-F');

    // UTG raises: HJ is next, facing the open.
    await userEvent.click(within(screen.getByRole('button', { name: 'UTG' }).closest('.pfm-node-card')).getByRole('button', { name: /Raise/ }));
    await legendShows('Raise 8bb');
    expect(gtoLines()).toContain('R');
  });

  it("reads out GTO's numbers for the hand under the cursor, beside hero's", async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.hover(within(gtoGrid()).getByText('AA'));
    const p = panel();
    expect(within(p).getByText('AA')).toBeInTheDocument();
    expect(within(p).getByText(/n = 11/)).toBeInTheDocument(); // hero's
    expect(within(p).getAllByText('Raise 2.5bb').length).toBeGreaterThan(0);
    expect(within(p).getByText('75.0%')).toBeInTheDocument(); // GTO's raise
    expect(within(p).getByText('25.0%')).toBeInTheDocument(); // GTO's all-in

    // The same hand is ringed in hero's grid too.
    expect(within(heroGrid()).getByText('AA').closest('.hm-cell')).toHaveClass('hm-cell--hovered');
  });

  it("says when a hand isn't in GTO's range", async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.hover(within(gtoGrid()).getByText('KK'));
    expect(within(panel()).getByText("Not in GTO's range here")).toBeInTheDocument();
  });

  it("summarises GTO's whole spot beside hero's", async () => {
    await renderPage();
    const p = panel();
    expect(within(p).getByText('GTO · 6-max cash, 100bb')).toBeInTheDocument();
    expect(within(p).getByText('82.0%')).toBeInTheDocument(); // GTO folds
    expect(within(p).getByText('Range 100.0%')).toHaveAttribute('title', "GTO's range here holds 100.0% of all hands");
  });

  it("flags a spot where the solver didn't converge", async () => {
    await renderPage();
    await userEvent.click(within(screen.getByRole('button', { name: 'UTG' }).closest('.pfm-node-card')).getByRole('button', { name: /Raise/ }));
    await legendShows('Raise 8bb');

    const note = "The solver didn't fully converge at this spot (EV loss 2.3% of the pot), so this chart can be off.";
    await waitFor(() => expect(within(panel()).getByText(note)).toBeInTheDocument());
    expect(screen.getByRole('img', { name: note })).toBeInTheDocument();
    expect(within(panel()).getByText('Range 2.0%')).toBeInTheDocument();
  });

  it('only covers 6-max', async () => {
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: '7-max' }));

    const card = document.querySelector('.gto-matrix-card');
    expect(within(card).getByText('6-max only')).toBeInTheDocument();
    expect(within(panel()).queryByText(/GTO ·/)).not.toBeInTheDocument();
    expect(gtoLines()).toEqual(['']); // nothing asked for at 7-max
  });

  it("leaves the grid empty when the line isn't in GTO's tree", async () => {
    await renderPage();
    // UTG limps: GTO never does.
    await userEvent.click(within(screen.getByRole('button', { name: 'UTG' }).closest('.pfm-node-card')).getByRole('button', { name: /Call/ }));
    const card = document.querySelector('.gto-matrix-card');
    await waitFor(() => {
      expect(card).toHaveAttribute('aria-busy', 'false');
      const cells = [...card.querySelectorAll('.hm-cell')];
      expect(cells).toHaveLength(169);
      expect(cells.every(c => c.classList.contains('hm-cell--empty'))).toBe(true);
    });
    expect(card.querySelector('.study-status-container')).toBeNull(); // no message, just the grid
    expect(card.querySelector('.hm-legend')).toBeNull(); // no actions to explain
    expect(within(panel()).queryByText(/GTO ·/)).not.toBeInTheDocument();
  });
});

describe('GtoMatrix on its own', () => {
  const noop = () => {};

  it('shows an empty grid while the first chart loads', () => {
    render(<GtoMatrix available gto={{ status: 'loading', chart: null }} onHoverHand={noop} onTogglePin={noop} />);
    const cells = document.querySelectorAll('.gto-matrix-card .hm-cell');
    expect(cells).toHaveLength(169);
    expect([...cells].every(c => c.classList.contains('hm-cell--empty'))).toBe(true);
    expect(document.querySelector('.gto-matrix-card')).toHaveAttribute('aria-busy', 'true');
  });

  it('keeps the last chart up, marked busy, while the next one loads', () => {
    render(<GtoMatrix available gto={{ status: 'loading', chart: UTG_OPEN }} onHoverHand={noop} onTogglePin={noop} />);
    expect(screen.getByText('Raise 2.5bb')).toBeInTheDocument();
    expect(document.querySelector('.gto-matrix-card')).toHaveAttribute('aria-busy', 'true');
  });

  it('says when the chart failed to load', () => {
    render(<GtoMatrix available gto={{ status: 'error', chart: null }} onHoverHand={noop} onTogglePin={noop} />);
    expect(screen.getByText("Couldn't load the GTO chart")).toBeInTheDocument();
  });
});
