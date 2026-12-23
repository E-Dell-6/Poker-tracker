import { X } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { RANKS, handToken } from '../utils/handGrid';
import { SUITS, cardLabel } from '../utils/cardQuery';
import './CardPicker.css';

const suitOf = (card) => SUITS.find((s) => s.code === card[1]);
const RANK_NAMES = { A: 'ace', K: 'king', Q: 'queen', J: 'jack', T: 'ten' };
const rankName = (rank) => RANK_NAMES[rank] ?? rank;

// The click-instead-of-type side of CardSearchBar: a 13x13 table of
// starting hands (like PokerCraft's pocket-card table) and, below it, every
// card plus an "any suit" row. Controlled by `value` ({ cards, suited }),
// the same shape parseCardQuery returns, so the text box and the picker
// always agree.
// - startingHands: show the 13x13 table (hole cards, not the board).
// - unavailable: exact cards already used in the other box.
export function CardPicker({ open, onClose, onSearch, title, value, onChange, max, startingHands = false, unavailable = [] }) {
  const { cards, suited } = value;
  const isFull = cards.length >= max;

  const removeAt = (index) => onChange({ cards: cards.filter((_, i) => i !== index), suited: null });

  const toggleExact = (card) => {
    const index = cards.indexOf(card);
    if (index >= 0) removeAt(index);
    else onChange({ cards: [...cards, card], suited: null });
  };

  // "AKs" / "AKo" / "AA" currently picked, to mark its cell.
  const anySuit = cards.length === 2 && cards.every((c) => c.length === 1);
  const isPair = anySuit && cards[0] === cards[1];
  const activeHand = anySuit && (isPair || suited)
    ? [...cards].sort((a, b) => RANKS.indexOf(a) - RANKS.indexOf(b)).join('') + (isPair ? '' : suited)
    : null;

  const pickHand = (token) => {
    if (token === activeHand) onChange({ cards: [], suited: null });
    else onChange({ cards: [token[0], token[1]], suited: token[2] ?? null });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={(
        <>
          <Button onClick={() => onChange({ cards: [], suited: null })} disabled={cards.length === 0}>Clear</Button>
          <Button variant="primary" onClick={onSearch}>Search</Button>
        </>
      )}
    >
      <div className="card-picker">
        <div className="card-picker-selection" aria-live="polite">
          {cards.length === 0 ? (
            <span>Nothing selected</span>
          ) : cards.map((card, i) => (
            <button
              key={`${card}-${i}`}
              type="button"
              className={`card-picker-chip ${suitOf(card)?.red ? 'is-red' : ''}`}
              aria-label={`Remove ${cardLabel(card)}`}
              onClick={() => removeAt(i)}
            >
              {cardLabel(card)} <X size={12} aria-hidden="true" />
            </button>
          ))}
          {suited && <span>{suited === 's' ? 'suited' : 'offsuit'}</span>}
        </div>

        {startingHands && (
          <section>
            <h3 className="card-picker-heading">Starting hands</h3>
            <div className="card-picker-grid" role="group" aria-label="Starting hands">
              {RANKS.map((row) => RANKS.map((col) => {
                const token = handToken(row, col);
                const kind = { s: 'suited', o: 'offsuit' }[token[2]] ?? 'pair';
                return (
                  <button
                    key={token}
                    type="button"
                    className={`card-picker-hand is-${kind}`}
                    aria-pressed={token === activeHand}
                    onClick={() => pickHand(token)}
                  >
                    {token}
                  </button>
                );
              }))}
            </div>
          </section>
        )}

        <section>
          <h3 className="card-picker-heading">{startingHands ? 'Or pick cards' : 'Cards'}</h3>
          <div className="card-picker-grid" role="group" aria-label="Cards">
            {SUITS.map((suit) => RANKS.map((rank) => {
              const card = rank + suit.code;
              const selected = cards.includes(card);
              return (
                <button
                  key={card}
                  type="button"
                  className={`card-picker-card ${suit.red ? 'is-red' : ''}`}
                  aria-label={`${rankName(rank)} of ${suit.name}`}
                  aria-pressed={selected}
                  disabled={!selected && (isFull || unavailable.includes(card))}
                  onClick={() => toggleExact(card)}
                >
                  <span>{rank}</span>
                  <span>{suit.symbol}</span>
                </button>
              );
            }))}
            {/* Adds rather than toggles, so a pair can be picked. */}
            {RANKS.map((rank) => (
              <button
                key={rank}
                type="button"
                className="card-picker-card is-any"
                aria-label={`${rankName(rank)} of any suit`}
                disabled={isFull || cards.filter((c) => c[0] === rank).length >= 4}
                onClick={() => onChange({ cards: [...cards, rank], suited: null })}
              >
                <span>{rank}</span>
                <span>any</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </Modal>
  );
}

export default CardPicker;
