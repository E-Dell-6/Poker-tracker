import { describe, it, expect } from 'vitest';
import { formatCardQuery, parseCardQuery, suitedAlternative } from '../src/utils/cardQuery';

const hole = (text) => parseCardQuery(text, { max: 4, allowSuited: true });
const board = (text) => parseCardQuery(text, { max: 5 });

describe('parseCardQuery', () => {
  it.each([
    ['At', ['A', 'T'], null],
    ['ahth', ['Ah', 'Th'], null],
    ['ats', ['A', 'Ts'], null], // ten of spades, not "suited"
    ['AsT', ['As', 'T'], null],
    ['aa', ['A', 'A'], null],
    ['Ah 10h', ['Ah', 'Th'], null],
    ['AT suited', ['A', 'T'], 's'],
    ['ATo', ['A', 'T'], 'o'],
    ['AT offsuit', ['A', 'T'], 'o'],
    ['', [], null],
  ])('reads %j', (text, cards, suited) => {
    expect(hole(text)).toEqual({ cards, suited, error: null });
  });

  it('reads boards with and without suits', () => {
    expect(board('a72').cards).toEqual(['A', '7', '2']);
    expect(board('Ah, 7d, 2c').cards).toEqual(['Ah', '7d', '2c']);
  });

  it.each(['xx', 'A1', 'hh', 'AhAh', 'AKQJT', 'AA suited', 'A suited'])('rejects %j as hole cards', (text) => {
    expect(hole(text).error).toBeTruthy();
  });

  it('rejects a sixth board card, five of a rank, and suitedness on a board', () => {
    expect(board('AKQJT9').error).toBeTruthy();
    expect(board('AAAAA').error).toBeTruthy();
    expect(board('AT suited').error).toBeTruthy();
  });

  it('round-trips through formatCardQuery', () => {
    for (const text of ['AT suited', 'AT offsuit', 'ATs', 'AhTh', 'AA']) {
      expect(formatCardQuery(hole(text))).toBe(text);
    }
  });
});

describe('suitedAlternative', () => {
  it('only offers "suited" for text that could have meant it', () => {
    expect(suitedAlternative('ats')).toBe('AT suited');
    expect(suitedAlternative('aas')).toBeNull();
    expect(suitedAlternative('ahth')).toBeNull();
  });
});
