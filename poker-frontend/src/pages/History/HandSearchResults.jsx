import { formatAmount } from '../../utils/formatMoney';
import './HandSearchResults.css';

// Streets are stored cumulatively (the turn repeats the flop).
const runout = (board) => [
  ...new Set([...(board?.flop ?? []), ...(board?.turn ?? []), ...(board?.river ?? [])]),
];

function Cards({ cards, label }) {
  return (
    <span className="hand-results-cards">
      {cards.map((c) => <img key={c} src={`/images/cards/${c}.png`} alt={c} />)}
      {cards.length === 0 && <span className="hand-results-none">{label}</span>}
    </span>
  );
}

// Hands matching the card search, shown in place of the session list.
// `limit` is the most the search returns, to say when there may be more.
export function HandSearchResults({ results, limit, onHandClick }) {
  if (results.length === 0) {
    return <div className="no-sessions"><p>No hands match this search.</p></div>;
  }
  return (
    <>
      <p className="hand-results-count" role="status">
        {results.length >= limit
          ? `Showing the latest ${limit} matching hands`
          : `${results.length} hand${results.length === 1 ? '' : 's'} found`}
      </p>
      <ul className="hand-results">
        {results.map((r) => {
          const hero = r.hand.players?.find((p) => p.isHero);
          const secondRunout = runout(r.hand.secondBoard);
          return (
            <li key={r.hand._id}>
              <button
                type="button"
                className="hand-results-row"
                onClick={() => onHandClick(r.hand, {
                  _id: r.sessionId,
                  date: r.sessionDate,
                  gameType: r.sessionGameType,
                  currency: r.sessionCurrency,
                  hands: [r.hand],
                })}
              >
                <span className="hand-results-meta">{new Date(r.sessionDate).toLocaleDateString()}</span>
                <Cards cards={hero?.holeCards ?? []} label="No cards" />
                <span className="hand-results-boards">
                  <Cards cards={runout(r.hand.board)} label="No flop" />
                  {secondRunout.length > 0 && <Cards cards={secondRunout} />}
                </span>
                <span className="hand-results-meta hand-results-game">
                  {[r.sessionGameType, r.hand.stakes].filter(Boolean).join(' · ')}
                </span>
                <span className="hand-results-pot">Pot {formatAmount(r.hand.finalPotSize, r.sessionCurrency)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export default HandSearchResults;
