// Parses what's typed into the History page's hole-card and board boxes.
// Every rank starts a card, and a suit letter right after it pins that
// card's suit; without one the card can be any suit:
//
//   At    -> ace, ten           (any suits)
//   Ahth  -> A♥, T♥
//   Ats   -> ace of any suit, T♠
//
// The "s" in "Ats" is therefore spades, NOT the "suited" shorthand the
// app-wide search box uses (handQuery.js). Suited is spelled out here:
// "AT suited" / "AT offsuit" ("ATo" also works, "o" isn't a suit).

import { RANKS } from './handGrid';

export const SUITS = [
  { code: 's', symbol: '♠', name: 'spades', red: false },
  { code: 'h', symbol: '♥', name: 'hearts', red: true },
  { code: 'd', symbol: '♦', name: 'diamonds', red: true },
  { code: 'c', symbol: '♣', name: 'clubs', red: false },
];

export const MAX_HOLE_CARDS = 4; // PLO
export const MAX_BOARD_CARDS = 5;

const isExact = (card) => card.length === 2;

// -> { cards: ['A', 'Ts'], suited: null | 's' | 'o', error: null | string }
export function parseCardQuery(raw, { max, allowSuited = false }) {
  const fail = (error) => ({ cards: [], suited: null, error });
  let text = String(raw ?? '').replace(/[\s,]+/g, '');
  let suited = null;

  if (allowSuited) {
    const suffix = /(offsuit|suited|o)$/i.exec(text);
    if (suffix) {
      suited = suffix[1].toLowerCase() === 'suited' ? 's' : 'o';
      text = text.slice(0, suffix.index);
    }
  }

  if (!/^(?:(?:10|[2-9tjqka])[shdc]?)*$/i.test(text)) {
    return fail('Use cards like A, Th or 7c');
  }
  const cards = (text.match(/(?:10|[2-9tjqka])[shdc]?/gi) ?? []).map((c) => {
    const card = c.replace('10', 'T');
    return card[0].toUpperCase() + card.slice(1).toLowerCase();
  });

  if (cards.length > max) return fail(`Up to ${max} cards`);
  if (new Set(cards.filter(isExact)).size !== cards.filter(isExact).length) {
    return fail('The same card is there twice');
  }
  if (RANKS.some((rank) => cards.filter((c) => c[0] === rank).length > 4)) {
    return fail('There are only four of each rank');
  }
  if (suited && cards.length !== 2) return fail('Suited and offsuit need exactly two cards');
  if (suited === 's' && cards[0][0] === cards[1][0]) return fail("A pair can't be suited");

  return { cards, suited, error: null };
}

// Inverse of parseCardQuery, for the pickers to write into the text box.
export function formatCardQuery({ cards, suited }) {
  const suffix = { s: ' suited', o: ' offsuit' }[suited] ?? '';
  return cards.join('') + suffix;
}

// "Ats" typed by someone who meant ace-ten suited: returns the "AT suited"
// text to offer them, or null when the text can't be read that way.
export function suitedAlternative(raw) {
  const m = /^\s*([2-9tjqka])([2-9tjqka])s\s*$/i.exec(raw ?? '');
  if (!m || m[1].toUpperCase() === m[2].toUpperCase()) return null;
  return `${m[1]}${m[2]}`.toUpperCase() + ' suited';
}

// 'Ts' -> 'T♠', 'A' -> 'A'
export function cardLabel(card) {
  return card[0] + (SUITS.find((s) => s.code === card[1])?.symbol ?? '');
}
