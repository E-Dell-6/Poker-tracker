import { useEffect, useState } from 'react';
import { LayoutGrid, Search } from 'lucide-react';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { Input } from './ui/Input';
import { CardPicker } from './CardPicker';
import {
  MAX_BOARD_CARDS, MAX_HOLE_CARDS, cardLabel, formatCardQuery, parseCardQuery, suitedAlternative,
} from '../utils/cardQuery';
import './CardSearchBar.css';

const isExact = (card) => card.length === 2;

// "Ats" -> "A (any suit) + T♠", so it's visible how the text was read.
const describe = ({ cards, suited }) => {
  if (suited) return `${cards.map(cardLabel).join('')} ${suited === 's' ? 'suited' : 'offsuit'}`;
  return cards.map((c) => (isExact(c) ? cardLabel(c) : `${c} (any suit)`)).join(' + ');
};

// Search by hole cards and/or board, typed or picked. `holeCards` and
// `board` are the applied search text (the History page keeps them in the
// URL); edits stay local until Enter or Search, which calls
// onSearch({ holeCards, board }).
export function CardSearchBar({ holeCards, board, onSearch }) {
  const [holeText, setHoleText] = useState(holeCards);
  const [boardText, setBoardText] = useState(board);
  const [picker, setPicker] = useState(null); // null | 'hole' | 'board'

  // Follow the URL when it changes under us (browser back/forward).
  useEffect(() => { setHoleText(holeCards); }, [holeCards]);
  useEffect(() => { setBoardText(board); }, [board]);

  const hole = parseCardQuery(holeText, { max: MAX_HOLE_CARDS, allowSuited: true });
  const boardQuery = parseCardQuery(boardText, { max: MAX_BOARD_CARDS });
  const suitedText = suitedAlternative(holeText);
  const hasText = Boolean(holeText.trim() || boardText.trim() || holeCards || board);

  const submit = (e) => {
    e?.preventDefault();
    if (hole.error || boardQuery.error) return;
    setPicker(null);
    onSearch({ holeCards: holeText.trim(), board: boardText.trim() });
  };

  const clear = () => {
    setHoleText('');
    setBoardText('');
    onSearch({ holeCards: '', board: '' });
  };

  const pickerButton = (key, label) => (
    <Button
      variant="ghost"
      size="sm"
      icon={LayoutGrid}
      title={label}
      aria-label={label}
      aria-haspopup="dialog"
      onClick={() => setPicker(key)}
    />
  );

  const inputProps = { autoComplete: 'off', autoCapitalize: 'off', spellCheck: false };

  return (
    <>
      <form className="card-search" role="search" aria-label="Search hands by cards" onSubmit={submit}>
        <div className="card-search-field">
          <Field
            label="Hole cards"
            error={hole.error}
            hint={hole.cards.length > 0 ? describe(hole) : undefined}
          >
            <Input
              {...inputProps}
              placeholder="Any hand"
              value={holeText}
              onChange={(e) => setHoleText(e.target.value)}
              trailing={pickerButton('hole', 'Pick hole cards')}
            />
          </Field>
          {suitedText && (
            <button type="button" className="card-search-suggestion" onClick={() => setHoleText(suitedText)}>
              Use {suitedText} instead
            </button>
          )}
        </div>
        <div className="card-search-field">
          <Field
            label="Board"
            error={boardQuery.error}
            hint={boardQuery.cards.length > 0 ? describe(boardQuery) : undefined}
          >
            <Input
              {...inputProps}
              placeholder="Any board"
              value={boardText}
              onChange={(e) => setBoardText(e.target.value)}
              trailing={pickerButton('board', 'Pick board cards')}
            />
          </Field>
        </div>
        <div className="card-search-actions">
          <Button type="submit" variant="primary" icon={Search} disabled={Boolean(hole.error || boardQuery.error)}>Search</Button>
          {hasText && <Button variant="ghost" onClick={clear}>Clear</Button>}
        </div>
      </form>

      <CardPicker
        open={picker === 'hole'}
        onClose={() => setPicker(null)}
        onSearch={submit}
        title="Hole cards"
        value={hole}
        onChange={(next) => setHoleText(formatCardQuery(next))}
        max={MAX_HOLE_CARDS}
        unavailable={boardQuery.cards.filter(isExact)}
        startingHands
      />
      <CardPicker
        open={picker === 'board'}
        onClose={() => setPicker(null)}
        onSearch={submit}
        title="Board"
        value={boardQuery}
        onChange={(next) => setBoardText(formatCardQuery(next))}
        max={MAX_BOARD_CARDS}
        unavailable={hole.cards.filter(isExact)}
      />
    </>
  );
}

export default CardSearchBar;
