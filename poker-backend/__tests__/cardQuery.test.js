import { describe, it, expect } from 'vitest';
import { parseCardTerms } from '../utils/cardQuery.js';

describe('parseCardTerms', () => {
  it('normalizes exact cards and bare ranks', () => {
    expect(parseCardTerms('a, tS,AH')).toEqual(['A', 'Ts', 'Ah']);
    expect(parseCardTerms(undefined)).toEqual([]);
  });

  it('rejects anything else, including Mongo field paths', () => {
    for (const raw of ['Ax', '1h', '$hands', 'A,Ahh', { $ne: null }]) expect(parseCardTerms(raw)).toBeNull();
  });
});
