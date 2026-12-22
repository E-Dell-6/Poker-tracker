import { describe, it, expect } from 'vitest';
import { parsePokerNowLog } from '../utils/pokerNowParser.js';

// PokerNow exports are a CSV of (entry, at, order) rows. Entries contain
// double quotes around player names, so each one is CSV-escaped here.
function toCsv(entries) {
  const rows = entries.map((entry, i) =>
    `"${entry.replace(/"/g, '""')}",2026-01-01T12:00:${String(i).padStart(2, '0')}.000Z,${i}`
  );
  return ['entry,at,order', ...rows].join('\n');
}

function decimalStakesHand() {
  return toCsv([
    `-- starting hand #1 (id: abc123)  No Limit Texas Hold'em (dealer: "Alice @ a1") --`,
    `Player stacks: #1 "Alice @ a1" (12.50) | #2 "Bob @ b2" (1,234,567.25)`,
    `"Alice @ a1" posts a small blind of 0.10`,
    `"Bob @ b2" posts a big blind of 0.20`,
    `"Alice @ a1" raises to 0.60`,
    `"Bob @ b2" calls 0.60`,
    `Flop:  [2♥, 7♣, 9♦]`,
    `"Bob @ b2" checks`,
    `"Alice @ a1" bets 1.25`,
    `"Bob @ b2" folds`,
    `Uncalled bet of 1.25 returned to "Alice @ a1"`,
    `"Alice @ a1" collected 1.20 from pot`,
    `-- ending hand #1 --`
  ]);
}

describe('parsePokerNowLog: amounts', () => {
  it('parses decimal and multi-comma stacks instead of leaving the -1 placeholder', () => {
    const [hand] = parsePokerNowLog(decimalStakesHand(), { computeEv: false });
    const stacks = Object.fromEntries(hand.players.map(p => [p.name, p.stack]));
    expect(stacks).toEqual({ Alice: 12.5, Bob: 1234567.25 });
  });

  it('parses decimal blind, raise, call and bet amounts', () => {
    const [hand] = parsePokerNowLog(decimalStakesHand(), { computeEv: false });
    const amounts = hand.actions.map(a => [a.player, a.actionType, a.amount]);
    expect(amounts).toEqual([
      ['Alice', 'POST_SB', 0.1],
      ['Bob', 'POST_BB', 0.2],
      ['Alice', 'RAISE', 0.6],
      ['Bob', 'CALL', 0.4], // increment over the 0.20 big blind, not the 0.60 total
      ['Bob', 'CHECK', 0],
      ['Alice', 'BET', 1.25],
      ['Bob', 'FOLD', 0]
    ]);
    expect(hand.finalPotSize).toBe(2.45); // 1.25 uncalled + 1.20 collected
  });

  it('still parses whole-number stacks and amounts', () => {
    const [hand] = parsePokerNowLog(toCsv([
      `-- starting hand #1 (id: def456)  No Limit Texas Hold'em (dealer: "Alice @ a1") --`,
      `Player stacks: #1 "Alice @ a1" (1,000) | #2 "Bob @ b2" (980)`,
      `"Alice @ a1" posts a small blind of 10`,
      `"Bob @ b2" posts a big blind of 20`,
      `"Alice @ a1" calls 20`,
      `"Bob @ b2" checks`,
      `-- ending hand #1 --`
    ]), { computeEv: false });

    expect(hand.players.map(p => p.stack)).toEqual([1000, 980]);
    expect(hand.actions.map(a => a.amount)).toEqual([10, 20, 10, 0]);
  });
});
