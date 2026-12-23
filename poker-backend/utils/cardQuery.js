// Card search terms for GET /api/hands/search, and the Mongo expressions
// that match them. A term is an exact card ("Ts") or a bare rank ("A",
// meaning an ace of any suit). The frontend parses what the user typed
// (poker-frontend/src/utils/cardQuery.js) and sends comma-separated terms.

const RANK = /^[2-9TJQKA]$/;
const CARD = /^[2-9TJQKA][shdc]$/;

// "a,tS" -> ["A", "Ts"]. Returns null if any term isn't a card or a rank.
export function parseCardTerms(raw) {
  const terms = String(raw ?? '')
    .split(',')
    .map(t => t.trim())
    .filter(Boolean)
    .map(t => t[0].toUpperCase() + t.slice(1).toLowerCase());
  return terms.every(t => RANK.test(t) || CARD.test(t)) ? terms : null;
}

// Aggregation expression: does the card array `cards` satisfy every term,
// each term using up its own card? "A,A" needs two aces, and "As,A" needs
// the ace of spades plus another ace - so a rank with any bare term needs
// at least as many cards as there are terms of that rank, exact included.
export function cardTermsExpr(cards, terms) {
  const exact = terms.filter(t => t.length === 2);
  const looseRanks = [...new Set(terms.filter(t => t.length === 1))];
  return {
    $and: [
      { $setIsSubset: [exact, cards] },
      ...looseRanks.map(rank => ({
        $gte: [
          { $size: { $filter: { input: cards, as: 'c', cond: { $eq: [{ $substrCP: ['$$c', 0, 1] }, rank] } } } },
          terms.filter(t => t[0] === rank).length,
        ],
      })),
    ],
  };
}

// Suited/offsuit only means something for a two-card hand.
export function suitednessExpr(cards, suited) {
  const suit = (i) => ({ $substrCP: [{ $arrayElemAt: [cards, i] }, 1, 1] });
  return {
    $cond: [
      { $eq: [{ $size: cards }, 2] },
      { [suited === 's' ? '$eq' : '$ne']: [suit(0), suit(1)] },
      false,
    ],
  };
}

// Every distinct card on one runout. Streets are stored cumulatively (turn
// repeats the flop), so a union is what keeps each card counted once.
export function boardCardsExpr(path) {
  return {
    $setUnion: ['flop', 'turn', 'river'].map(street => ({ $ifNull: [`${path}.${street}`, []] })),
  };
}

// The hero's hole cards of an unwound session row ([] if there's no hero).
export const HERO_CARDS_EXPR = {
  $let: {
    vars: {
      hero: {
        $arrayElemAt: [
          { $filter: { input: { $ifNull: ['$hands.players', []] }, as: 'p', cond: { $eq: ['$$p.isHero', true] } } },
          0,
        ],
      },
    },
    in: { $ifNull: ['$$hero.holeCards', []] },
  },
};
