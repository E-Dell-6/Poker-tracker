import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ShareMenu from '../src/pages/HandReplayer/ShareMenu.jsx';
import { clearGtoChartCache } from '../src/api/gto.js';

// GET /api/gto/preflop-line - the backend's GTO Wizard codes for the hand's
// preflop line: `codesByLine` answers by line, anything else { found: false }.
function mockPreflopLine(codesByLine = {}) {
  globalThis.fetch = vi.fn((url) => {
    const line = new URL(String(url), 'http://localhost').searchParams.get('line');
    const codes = codesByLine[line];
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(codes ? { found: true, codes } : { found: false }),
    });
  });
}

// 6-handed, 100bb, BB calls a BTN open (button on seat 4, hero in the BB).
function bbCallsBtnHand(overrides = {}) {
  const names = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'];
  const pre = (player, actionType, amount = 0) => ({ street: 'PREFLOP', actionType, player, amount });
  return {
    _id: 'hand-1',
    gameType: 'NLH',
    players: names.map((name, i) => ({
      name, seat: i + 1, stack: 1000, isDealer: name === 'P4', isHero: name === 'P6',
    })),
    actions: [
      pre('P5', 'POST_SB', 5), pre('P6', 'POST_BB', 10),
      pre('P1', 'FOLD'), pre('P2', 'FOLD'), pre('P3', 'FOLD'),
      pre('P4', 'RAISE', 25), pre('P5', 'FOLD'), pre('P6', 'CALL', 15),
    ],
    board: {},
    ...overrides,
  };
}

const openMenu = (user) => user.click(screen.getByRole('button', { name: /share/i }));

// The GTO Wizard item once the backend's sizes are in and it's a real link.
async function gtoLink() {
  await waitFor(() => expect(screen.getByRole('menuitem', { name: /export to gto wizard/i }).tagName).toBe('A'));
  return screen.getByRole('menuitem', { name: /export to gto wizard/i });
}

describe('ShareMenu', () => {
  beforeEach(() => {
    clearGtoChartCache();
    mockPreflopLine({ 'F-F-F-R-F-C': ['F', 'F', 'F', 'R2.5', 'F', 'C'] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows nothing but the Share button until it is clicked', () => {
    render(<ShareMenu hand={bbCallsBtnHand()} isShared={false} onCreateLink={() => {}} />);
    expect(screen.getByRole('button', { name: /share/i })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('lists GTO Wizard export first and the shareable link second', async () => {
    const user = userEvent.setup();
    render(<ShareMenu hand={bbCallsBtnHand()} isShared={false} onCreateLink={() => {}} />);
    await openMenu(user);

    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Export to GTO Wizard');
    expect(items[1]).toHaveTextContent('Create shareable link');
  });

  it('makes the GTO Wizard item a new-tab link carrying the whole line', async () => {
    const user = userEvent.setup();
    render(<ShareMenu hand={bbCallsBtnHand()} isShared={false} onCreateLink={() => {}} />);
    await openMenu(user);

    const link = await gtoLink();
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    const url = new URL(link.getAttribute('href'));
    expect(url.origin).toBe('https://app.gtowizard.com');
    expect(url.searchParams.get('preflop_actions')).toBe('F-F-F-R2.5-F-C');
    expect(url.searchParams.get('history_spot')).toBe('5'); // the BB's call, the last action
    expect(link).toHaveTextContent('Preflop line, at the last action');
  });

  it("takes the preflop sizes from the backend's GTO tree", async () => {
    // CO 3-bets an HJ open: a spot the built-in size table doesn't have.
    mockPreflopLine({ 'F-R-R-F-F-F-F': ['F', 'R2.5', 'R7.5', 'F', 'F', 'F', 'F'] });
    const pre = (player, actionType, amount = 0) => ({ street: 'PREFLOP', actionType, player, amount });
    const hand = bbCallsBtnHand({
      actions: [
        pre('P5', 'POST_SB', 5), pre('P6', 'POST_BB', 10),
        pre('P1', 'FOLD'), pre('P2', 'RAISE', 25), pre('P3', 'RAISE', 75),
        pre('P4', 'FOLD'), pre('P5', 'FOLD'), pre('P6', 'FOLD'), pre('P2', 'FOLD'),
      ],
    });
    const user = userEvent.setup();
    render(<ShareMenu hand={hand} isShared={false} onCreateLink={() => {}} />);
    await openMenu(user);

    const link = await gtoLink();
    expect(new URL(link.getAttribute('href')).searchParams.get('preflop_actions')).toBe('F-R2.5-R7.5-F-F-F-F');
    expect(link).not.toHaveAttribute('title'); // nothing moved, nothing unverified
  });

  it("says where the hand leaves GTO's tree, and links to that decision", async () => {
    // HJ open-limps and the BB checks: GTO's tree has no open limp.
    globalThis.fetch = vi.fn(() => Promise.resolve({
      ok: true, status: 200, json: () => Promise.resolve({ found: false, leavesAt: 1, codes: ['F'] }),
    }));
    const pre = (player, actionType, amount = 0) => ({ street: 'PREFLOP', actionType, player, amount });
    const hand = bbCallsBtnHand({
      actions: [
        pre('P5', 'POST_SB', 5), pre('P6', 'POST_BB', 10),
        pre('P1', 'FOLD'), pre('P2', 'CALL', 10), pre('P3', 'FOLD'), pre('P4', 'FOLD'), pre('P5', 'FOLD'), pre('P6', 'CHECK'),
      ],
    });
    const user = userEvent.setup();
    render(<ShareMenu hand={hand} isShared={false} onCreateLink={() => {}} />);
    await openMenu(user);

    const link = await gtoLink();
    expect(link).toHaveTextContent('GTO has no HJ limp here: opens at that decision');
    const url = new URL(link.getAttribute('href'));
    expect(url.searchParams.get('preflop_actions')).toBe('F');
    expect(url.searchParams.get('history_spot')).toBe('1');
  });

  it("holds the link back until GTO's sizes are in", async () => {
    globalThis.fetch = vi.fn(() => new Promise(() => {}));
    const user = userEvent.setup();
    render(<ShareMenu hand={bbCallsBtnHand()} isShared={false} onCreateLink={() => {}} />);
    await openMenu(user);

    const item = screen.getByRole('menuitem', { name: /export to gto wizard/i });
    expect(item).toBeDisabled();
    expect(item).toHaveTextContent("Matching GTO Wizard's sizes");
  });

  it('falls back to the sizes it knows when the lookup fails', async () => {
    globalThis.fetch = vi.fn(() => Promise.reject(new Error('offline')));
    const user = userEvent.setup();
    render(<ShareMenu hand={bbCallsBtnHand()} isShared={false} onCreateLink={() => {}} />);
    await openMenu(user);

    const link = await gtoLink();
    expect(new URL(link.getAttribute('href')).searchParams.get('preflop_actions')).toBe('F-F-F-R2.5-F-C');
  });

  it('says postflop is included when the hand has a heads-up flop', async () => {
    const user = userEvent.setup();
    const hand = bbCallsBtnHand({ board: { flop: ['Ks', '7d', '2c'] } });
    hand.actions.push(
      { street: 'FLOP', actionType: 'CHECK', player: 'P6', amount: 0 },
      { street: 'FLOP', actionType: 'CHECK', player: 'P4', amount: 0 },
    );
    render(<ShareMenu hand={hand} isShared={false} onCreateLink={() => {}} />);
    await openMenu(user);

    const link = await gtoLink();
    expect(link).toHaveTextContent('Preflop and postflop, at the last action');
    expect(new URL(link.getAttribute('href')).searchParams.get('board')).toBe('Ks7d2c');
  });

  it('opens the existing share flow from the second item and closes the menu', async () => {
    const user = userEvent.setup();
    const onCreateLink = vi.fn();
    render(<ShareMenu hand={bbCallsBtnHand()} isShared={false} onCreateLink={onCreateLink} />);
    await openMenu(user);

    await user.click(screen.getByRole('menuitem', { name: /create shareable link/i }));
    expect(onCreateLink).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('calls the second item "View shareable link" once the hand is shared', async () => {
    const user = userEvent.setup();
    render(<ShareMenu hand={bbCallsBtnHand()} isShared={true} onCreateLink={() => {}} />);
    expect(screen.getByRole('button', { name: /shared/i })).toBeInTheDocument();
    await openMenu(user);
    expect(screen.getByRole('menuitem', { name: /view shareable link/i })).toBeInTheDocument();
  });

  it('disables the GTO Wizard item and says why when the hand cannot be exported', async () => {
    const user = userEvent.setup();
    const hand = bbCallsBtnHand();
    hand.players = hand.players.slice(0, 5); // 5-handed
    render(<ShareMenu hand={hand} isShared={false} onCreateLink={() => {}} />);
    await openMenu(user);

    const item = screen.getByRole('menuitem', { name: /export to gto wizard/i });
    expect(item).toBeDisabled();
    expect(item).toHaveTextContent('6-handed');
    // the shareable link still works for any hand
    expect(screen.getByRole('menuitem', { name: /create shareable link/i })).toBeEnabled();
  });

  it('closes on Escape and on a click outside', async () => {
    const user = userEvent.setup();
    render(
      <div>
        <button>elsewhere</button>
        <ShareMenu hand={bbCallsBtnHand()} isShared={false} onCreateLink={() => {}} />
      </div>,
    );

    await openMenu(user);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    await openMenu(user);
    await user.click(screen.getByRole('button', { name: 'elsewhere' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('closes when the replayer moves to another hand', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ShareMenu hand={bbCallsBtnHand()} isShared={false} onCreateLink={() => {}} />);
    await openMenu(user);
    expect(screen.getByRole('menu')).toBeInTheDocument();

    rerender(<ShareMenu hand={bbCallsBtnHand({ _id: 'hand-2' })} isShared={false} onCreateLink={() => {}} />);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
