import { describe, it, expect } from 'vitest';
import { buildGtoWizardExport, getPreflopLine, getSixMaxPositions } from '../src/utils/gtoWizardLink.js';

// Seats 1-6 with the button on seat 4, so: P1 UTG, P2 HJ, P3 CO, P4 BTN,
// P5 SB, P6 BB. 1bb = 10 units, everyone starts with 100bb.
const BB = 10;
function makeHand({ actions, hero = 'P6', stacks = 1000, board, gameType = 'NLH', dealer = 'P4', players } = {}) {
  return {
    gameType,
    players: players ?? ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'].map((name, i) => ({
      name,
      seat: i + 1,
      stack: stacks,
      isDealer: name === dealer,
      isHero: name === hero,
      isSittingOut: false,
    })),
    actions: [
      { street: 'PREFLOP', actionType: 'POST_SB', player: 'P5', amount: 5 },
      { street: 'PREFLOP', actionType: 'POST_BB', player: 'P6', amount: 10 },
      ...actions,
    ],
    board: board ?? {},
  };
}
const act = (street, player, actionType, amount = 0) => ({ street, actionType, player, amount });
const pre = (player, actionType, amount) => act('PREFLOP', player, actionType, amount);
const params = (url) => new URL(url).searchParams;

describe('getSixMaxPositions', () => {
  it('labels seats clockwise from the button, whatever order players are listed in', () => {
    const players = [
      { name: 'C', seat: 5, isDealer: false },
      { name: 'A', seat: 1, isDealer: false },
      { name: 'F', seat: 9, isDealer: false },
      { name: 'B', seat: 2, isDealer: true },
      { name: 'E', seat: 4, isDealer: false },
      { name: 'D', seat: 3, isDealer: false },
    ];
    // seat order: A(1) B(2, button) D(3) E(4) C(5) F(9)
    expect(getSixMaxPositions(players)).toEqual({ B: 'BTN', D: 'SB', E: 'BB', C: 'UTG', F: 'HJ', A: 'CO' });
  });

  it('ignores players sitting out and rejects anything but 6 dealt in', () => {
    const six = ['A', 'B', 'C', 'D', 'E', 'F'].map((name, i) => ({ name, seat: i + 1, isDealer: i === 0 }));
    expect(getSixMaxPositions(six)).not.toBeNull();
    expect(getSixMaxPositions(six.slice(0, 5))).toBeNull();
    expect(getSixMaxPositions([...six, { name: 'G', seat: 7, isSittingOut: true }])).not.toBeNull();
    expect(getSixMaxPositions(six.map((p) => ({ ...p, isDealer: false })))).toBeNull();
  });
});

describe('buildGtoWizardExport - preflop', () => {
  it('BB defending vs a BTN open matches the link GTO Wizard itself uses for that spot', () => {
    const hand = makeHand({
      actions: [
        pre('P1', 'FOLD'), pre('P2', 'FOLD'), pre('P3', 'FOLD'),
        pre('P4', 'RAISE', 25), pre('P5', 'FOLD'), pre('P6', 'CALL', 15),
      ],
    });
    const out = buildGtoWizardExport(hand);
    expect(out.ok).toBe(true);
    expect(out.url).toBe(
      'https://app.gtowizard.com/solutions?soltab=strategy&solution_type=gwiz'
      + '&gametype=Cash6mGeneral_6mNL25R25&depth=100&preflop_actions=F-F-F-R2.5-F-C&history_spot=5',
    );
    expect(out.includesPostflop).toBe(false);
    expect(out.snapped).toBe(false);
    expect(out.unverified).toBe(false);
  });

  it('writes the CO open / BTN 3-bet / CO 4-bet / BTN jam line the way GTO Wizard does (RAI, blinds folding)', () => {
    const hand = makeHand({
      hero: 'P3',
      actions: [
        pre('P1', 'FOLD'), pre('P2', 'FOLD'),
        pre('P3', 'RAISE', 25), pre('P4', 'RAISE', 80), pre('P5', 'FOLD'), pre('P6', 'FOLD'),
        pre('P3', 'RAISE', 215), pre('P4', 'RAISE', 1000), pre('P3', 'CALL', 785),
      ],
    });
    const out = buildGtoWizardExport(hand);
    expect(params(out.url).get('preflop_actions')).toBe('F-F-R2.5-R8-F-F-R21.5-RAI-C');
    // hero's last action (the call) is index 8
    expect(params(out.url).get('history_spot')).toBe('8');
    expect(out.unverified).toBe(false);
  });

  it('moves an off-tree raise size onto the sim size for that spot', () => {
    const hand = makeHand({
      hero: 'P1',
      actions: [
        pre('P1', 'RAISE', 30), // 3bb UTG open - the sim only has 2.5
        pre('P2', 'FOLD'), pre('P3', 'FOLD'), pre('P4', 'FOLD'), pre('P5', 'FOLD'), pre('P6', 'FOLD'),
      ],
    });
    const out = buildGtoWizardExport(hand);
    expect(params(out.url).get('preflop_actions')).toBe('R2.5-F-F-F-F-F');
    expect(out.snapped).toBe(true);
    expect(out.unverified).toBe(false);
    // the last action of the hand is the BB's fold, at index 5
    expect(params(out.url).get('history_spot')).toBe('5');
  });

  it('uses the SB open size for the SB, not the 2.5 of the other seats', () => {
    const hand = makeHand({
      hero: 'P5',
      actions: [
        pre('P1', 'FOLD'), pre('P2', 'FOLD'), pre('P3', 'FOLD'), pre('P4', 'FOLD'),
        pre('P5', 'RAISE', 30), pre('P6', 'RAISE', 105), pre('P5', 'CALL', 75),
      ],
    });
    const out = buildGtoWizardExport(hand);
    expect(params(out.url).get('preflop_actions')).toBe('F-F-F-F-R3.5-R10.5-C');
  });

  it('keeps the hand’s own size and flags it when the spot is not in the known size table', () => {
    const hand = makeHand({
      hero: 'P3',
      actions: [
        pre('P1', 'FOLD'),
        pre('P2', 'RAISE', 25),
        pre('P3', 'RAISE', 85), // CO 3-bet vs HJ open: not a checked spot
        pre('P4', 'FOLD'), pre('P5', 'FOLD'), pre('P6', 'FOLD'), pre('P2', 'FOLD'),
      ],
    });
    const out = buildGtoWizardExport(hand);
    expect(params(out.url).get('preflop_actions')).toBe('F-R2.5-R8.5-F-F-F-F');
    expect(out.unverified).toBe(true);
  });

  it('opens at the last action of the hand, whoever took it', () => {
    const hand = makeHand({
      hero: 'P4',
      actions: [
        pre('P1', 'FOLD'), pre('P2', 'FOLD'), pre('P3', 'FOLD'),
        pre('P4', 'RAISE', 25), pre('P5', 'FOLD'), pre('P6', 'FOLD'),
      ],
    });
    expect(params(buildGtoWizardExport(hand).url).get('history_spot')).toBe('5');
  });
});

describe('buildGtoWizardExport - postflop', () => {
  const k72 = { flop: ['Ks', '7d', '2c'], turn: ['Ks', '7d', '2c', '4h'], river: ['Ks', '7d', '2c', '4h', '9h'] };
  const bbCallsBtn = [
    pre('P1', 'FOLD'), pre('P2', 'FOLD'), pre('P3', 'FOLD'),
    pre('P4', 'RAISE', 25), pre('P5', 'FOLD'), pre('P6', 'CALL', 15),
  ];

  it('writes board plus one actions parameter per street, like the K72 line checked in GTO Wizard', () => {
    const hand = makeHand({
      board: k72,
      actions: [
        ...bbCallsBtn,
        act('FLOP', 'P6', 'CHECK'), act('FLOP', 'P4', 'BET', 18), act('FLOP', 'P6', 'CALL', 18),
        act('TURN', 'P6', 'CHECK'), act('TURN', 'P4', 'BET', 168), act('TURN', 'P6', 'CALL', 168),
        act('RIVER', 'P6', 'CHECK'),
      ],
    });
    const out = buildGtoWizardExport(hand);
    const p = params(out.url);
    expect(out.includesPostflop).toBe(true);
    expect(p.get('preflop_actions')).toBe('F-F-F-R2.5-F-C');
    expect(p.get('board')).toBe('Ks7d2c4h9h');
    expect(p.get('flop_actions')).toBe('X-R1.8-C');
    expect(p.get('turn_actions')).toBe('X-R16.8-C');
    expect(p.get('river_actions')).toBe('X');
    // the river check is the hand's last action: 6 preflop + 3 flop + 3 turn
    expect(p.get('history_spot')).toBe('12');
    // postflop sizes can't be checked against the sim's tree
    expect(out.unverified).toBe(true);
  });

  it('only includes the streets that had action and only the board up to the last of them', () => {
    const hand = makeHand({
      board: k72,
      actions: [...bbCallsBtn, act('FLOP', 'P6', 'CHECK'), act('FLOP', 'P4', 'CHECK')],
    });
    const p = params(buildGtoWizardExport(hand).url);
    expect(p.get('board')).toBe('Ks7d2c');
    expect(p.get('flop_actions')).toBe('X-X');
    expect(p.has('turn_actions')).toBe(false);
    expect(p.has('river_actions')).toBe(false);
  });

  it('writes an all-in bet as RAI using chips already committed on earlier streets', () => {
    const hand = makeHand({
      board: k72,
      actions: [
        ...bbCallsBtn,
        act('FLOP', 'P6', 'CHECK'),
        // 25 in preflop, so 975 behind: a 975 bet is the whole stack
        act('FLOP', 'P4', 'BET', 975),
        act('FLOP', 'P6', 'CALL', 975),
      ],
    });
    expect(params(buildGtoWizardExport(hand).url).get('flop_actions')).toBe('X-RAI-C');
  });

  it('keeps preflop only (and points history_spot inside it) when 3+ players see the flop', () => {
    const hand = makeHand({
      board: k72,
      actions: [
        pre('P1', 'FOLD'), pre('P2', 'FOLD'), pre('P3', 'CALL', 10),
        pre('P4', 'RAISE', 25), pre('P5', 'FOLD'), pre('P6', 'CALL', 15), pre('P3', 'CALL', 15),
        act('FLOP', 'P6', 'CHECK'), act('FLOP', 'P3', 'CHECK'), act('FLOP', 'P4', 'BET', 30),
        act('FLOP', 'P6', 'FOLD'), act('FLOP', 'P3', 'FOLD'),
      ],
      hero: 'P6',
    });
    const out = buildGtoWizardExport(hand);
    const p = params(out.url);
    expect(out.includesPostflop).toBe(false);
    expect(out.postflopSkipped).toBe('multiway');
    expect(p.has('board')).toBe(false);
    expect(p.has('flop_actions')).toBe(false);
    // the last PREFLOP action (CO's call) is index 6; the flop isn't in the link
    expect(p.get('history_spot')).toBe('6');
    // postflop sizes were dropped, so they must not trigger the size warning
    expect(out.unverified).toBe(false);
  });

  it('writes ten as T and keeps suits lowercase', () => {
    const hand = makeHand({
      board: { flop: ['10S', '9h', '2D'] },
      actions: [...bbCallsBtn, act('FLOP', 'P6', 'CHECK'), act('FLOP', 'P4', 'CHECK')],
    });
    expect(params(buildGtoWizardExport(hand).url).get('board')).toBe('Ts9h2d');
  });
});

describe('buildGtoWizardExport - hands it will not export', () => {
  const folds = [
    pre('P1', 'FOLD'), pre('P2', 'FOLD'), pre('P3', 'FOLD'), pre('P4', 'FOLD'), pre('P5', 'FOLD'),
  ];

  it('refuses a hand that is not 6-handed', () => {
    const hand = makeHand({ actions: folds });
    hand.players = hand.players.slice(0, 5);
    const out = buildGtoWizardExport(hand);
    expect(out.ok).toBe(false);
    expect(out.reason).toMatch(/6-handed/);
  });

  it('refuses a stack far from 100bb and says what it was', () => {
    const out = buildGtoWizardExport(makeHand({ actions: folds, stacks: 400 }));
    expect(out.ok).toBe(false);
    expect(out.reason).toMatch(/100bb.*40bb/);
  });

  it('accepts the edges of the 80-130bb band', () => {
    expect(buildGtoWizardExport(makeHand({ actions: folds, stacks: 800 })).ok).toBe(true);
    expect(buildGtoWizardExport(makeHand({ actions: folds, stacks: 1300 })).ok).toBe(true);
    expect(buildGtoWizardExport(makeHand({ actions: folds, stacks: 790 })).ok).toBe(false);
    expect(buildGtoWizardExport(makeHand({ actions: folds, stacks: 1310 })).ok).toBe(false);
  });

  it('refuses PLO, a missing big blind, and unknown stacks', () => {
    expect(buildGtoWizardExport(makeHand({ actions: folds, gameType: 'PLO' })).ok).toBe(false);

    const noBlind = makeHand({ actions: folds });
    noBlind.actions = noBlind.actions.filter((a) => a.actionType !== 'POST_BB');
    expect(buildGtoWizardExport(noBlind).reason).toMatch(/Big blind/);

    const noStacks = makeHand({ actions: folds, stacks: null });
    expect(buildGtoWizardExport(noStacks).reason).toMatch(/Stack depth/);
  });

  it('refuses a missing hand', () => {
    expect(buildGtoWizardExport(null).ok).toBe(false);
  });
});

// GTO Wizard's own preflop codes, from the backend's GTO tree.
describe('buildGtoWizardExport - preflop sizes from the GTO tree', () => {
  const coThreeBetsHj = () => makeHand({
    hero: 'P3',
    actions: [
      pre('P1', 'FOLD'),
      pre('P2', 'RAISE', 25),
      pre('P3', 'RAISE', 85), // CO 3-bet vs HJ open: not in the fallback size table
      pre('P4', 'FOLD'), pre('P5', 'FOLD'), pre('P6', 'FOLD'), pre('P2', 'FOLD'),
    ],
  });

  it('asks the tree for the line as F/C/X/R/A steps', () => {
    expect(getPreflopLine(coThreeBetsHj())).toBe('F-R-R-F-F-F-F');
    const jam = makeHand({ actions: [pre('P1', 'RAISE', 1000), pre('P2', 'FOLD'), pre('P3', 'FOLD'), pre('P4', 'FOLD'), pre('P5', 'FOLD'), pre('P6', 'CALL', 990)] });
    expect(getPreflopLine(jam)).toBe('A-F-F-F-F-C');
    const limped = makeHand({ actions: [pre('P1', 'FOLD'), pre('P2', 'FOLD'), pre('P3', 'FOLD'), pre('P4', 'FOLD'), pre('P5', 'CALL', 5), pre('P6', 'CHECK')] });
    expect(getPreflopLine(limped)).toBe('F-F-F-F-C-X');
  });

  it('has no line for a hand it will not export', () => {
    expect(getPreflopLine(makeHand({ stacks: 3000, actions: [pre('P1', 'FOLD')] }))).toBeNull();
  });

  it("uses the tree's sizes, so a spot outside the fallback table is no longer a guess", () => {
    const out = buildGtoWizardExport(coThreeBetsHj(), { tree: { codes: ['F', 'R2.5', 'R8.5', 'F', 'F', 'F', 'F'], leavesAt: null } });
    expect(params(out.url).get('preflop_actions')).toBe('F-R2.5-R8.5-F-F-F-F');
    expect(out.unverified).toBe(false);
    expect(out.snapped).toBe(false);
  });

  it('says when the tree moved a raise to another size, or to the jam', () => {
    const moved = buildGtoWizardExport(coThreeBetsHj(), { tree: { codes: ['F', 'R2.5', 'R7.5', 'F', 'F', 'F', 'F'], leavesAt: null } });
    expect(params(moved.url).get('preflop_actions')).toBe('F-R2.5-R7.5-F-F-F-F');
    expect(moved.snapped).toBe(true);

    const jammed = buildGtoWizardExport(coThreeBetsHj(), { tree: { codes: ['F', 'R2.5', 'RAI', 'F', 'F', 'F', 'F'], leavesAt: null } });
    expect(jammed.snapped).toBe(true);
  });

  it('ignores codes that do not fit the line and falls back to the known sizes', () => {
    const out = buildGtoWizardExport(coThreeBetsHj(), { tree: { codes: ['F', 'R2.5'], leavesAt: null } });
    expect(params(out.url).get('preflop_actions')).toBe('F-R2.5-R8.5-F-F-F-F');
    expect(out.unverified).toBe(true);
  });
});

// Where a hand's line leaves GTO's tree, the link can only go as far as that
// decision: GTO Wizard has no solution for anything after it.
describe('buildGtoWizardExport - a line GTO does not have', () => {
  const hjLimps = () => makeHand({
    hero: 'P2',
    board: { flop: ['Th', 'Jc', '8h'] },
    actions: [
      pre('P1', 'FOLD'), pre('P2', 'CALL', 10), // HJ open-limps: not in GTO's tree
      pre('P3', 'FOLD'), pre('P4', 'FOLD'), pre('P5', 'FOLD'), pre('P6', 'CHECK'),
      act('FLOP', 'P6', 'CHECK'), act('FLOP', 'P2', 'BET', 12), act('FLOP', 'P6', 'FOLD'),
    ],
  });

  it('stops the link at the decision where the hand left the tree, and names it', () => {
    const out = buildGtoWizardExport(hjLimps(), { tree: { codes: ['F'], leavesAt: 1 } });
    const p = params(out.url);
    expect(p.get('preflop_actions')).toBe('F');
    expect(p.get('history_spot')).toBe('1'); // HJ's decision
    expect(p.has('board')).toBe(false);
    expect(p.has('flop_actions')).toBe(false);
    expect(out.leftTreeAt).toBe("HJ's limp");
    expect(out.includesPostflop).toBe(false);
    expect(out.unverified).toBe(false);
  });

  it("can stop before the first action: UTG's own open limp", () => {
    const hand = makeHand({ actions: [pre('P1', 'CALL', 10), pre('P2', 'FOLD'), pre('P3', 'FOLD'), pre('P4', 'FOLD'), pre('P5', 'FOLD'), pre('P6', 'CHECK')] });
    const out = buildGtoWizardExport(hand, { tree: { codes: [], leavesAt: 0 } });
    expect(params(out.url).get('preflop_actions')).toBe('');
    expect(params(out.url).get('history_spot')).toBe('0');
    expect(out.leftTreeAt).toBe("UTG's limp");
  });

  it('calls a call into a raised pot a call, not a limp', () => {
    const hand = makeHand({ actions: [pre('P1', 'RAISE', 25), pre('P2', 'CALL', 25), pre('P3', 'CALL', 25), pre('P4', 'CALL', 25), pre('P5', 'FOLD'), pre('P6', 'FOLD')] });
    const out = buildGtoWizardExport(hand, { tree: { codes: ['R2.5', 'C', 'C'], leavesAt: 3 } });
    expect(out.leftTreeAt).toBe("BTN's call");
  });

  it('builds the whole line as before for a hand the lookup says is in the tree', () => {
    expect(buildGtoWizardExport(hjLimps()).leftTreeAt).toBeNull();
  });
});
