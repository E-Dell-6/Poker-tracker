import { TriangleAlert } from 'lucide-react';
import { HandGrid } from './HandMatrix';
import { gtoActionColor, gtoActionLabel, gtoReliabilityNote } from './rangeDisplay';
import '../MatrixTableCard.css'; // .matrix-table-card/.matrix-table-header/.section-title
import './HandMatrix.css';
import './GtoMatrix.css';

// How strongly a hand's bars show, by its share of combos in GTO's range:
// solid for a hand that's always there, faint for one GTO only rarely
// holds. Square-rooted so a hand that's in the range a quarter of the
// time still reads clearly; the side panel gives the exact share.
function gtoBarOpacity(weight) {
  return Math.min(1, 0.3 + 0.7 * Math.sqrt(weight));
}

// One hand's GTO strategy, stacked like hero's bars (fold on top) and,
// like them, at full height: both grids show what's done WITH the hand,
// so they compare cell for cell. (Filling cells only as high as the
// hand's range weight, the way solvers often draw it, left deep spots -
// where every weight is small - as rows of unreadable slivers.)
function GtoBars({ hand, actions }) {
  return (
    <div className="hm-bars" style={{ opacity: gtoBarOpacity(hand.weight) }}>
      {actions.map((action, i) => (
        hand.freqs[i] > 0
          ? <div key={action.code} className="hm-bar" style={{ flexGrow: hand.freqs[i], background: gtoActionColor(action) }} />
          : null
      ))}
    </div>
  );
}

// This spot's own actions, sizes included: GTO's options vary by spot
// (a sized raise, a jam, a check instead of a call).
function GtoLegend({ actions }) {
  return (
    <div className="hm-legend">
      {actions.map(action => (
        <span key={action.code} className="hm-legend-item">
          <span className="hm-legend-dot" style={{ background: gtoActionColor(action) }} />
          {gtoActionLabel(action)}
        </span>
      ))}
    </div>
  );
}

function Status({ title, children }) {
  return (
    <div className="study-status-container">
      <h2>{title}</h2>
      {children && <p>{children}</p>}
    </div>
  );
}

const emptyCell = () => ({ classNames: ['hm-cell--empty'] });

// GTO's answer to the exact spot the page has selected (useGtoChart), next
// to hero's own grid: same grid, same hover and pin (see HandGrid), so a
// hand reads the same in both and the side panel can show both numbers.
// GTO's charts are 6-max cash at 100bb only - `available` is false at
// other table sizes. Hands outside GTO's range are left faded, like hands
// hero has no data for.
export function GtoMatrix({ available, gto, hoveredToken, pinnedToken, onHoverHand, onTogglePin }) {
  const { status, chart } = gto;
  const note = gtoReliabilityNote(chart);
  const grid = cellFor => (
    <HandGrid
      cellFor={cellFor}
      hoveredToken={hoveredToken}
      pinnedToken={pinnedToken}
      onHoverHand={onHoverHand}
      onTogglePin={onTogglePin}
    />
  );

  let body;
  if (!available) {
    body = <Status title="6-max only">GTO charts are for 6-max cash at 100bb. Switch to 6-max to compare.</Status>;
  } else if (status === 'error') {
    body = <Status title="Couldn't load the GTO chart">Pick the spot again to retry.</Status>;
  } else if (!chart) {
    // Nothing to draw: the first load, or a line GTO never plays (an open
    // limp, say, or a hand that's already over). Either way the grid stays
    // up, empty, so nothing jumps.
    body = grid(emptyCell);
  } else {
    body = grid(token => {
      const hand = chart.hands[token];
      return hand ? { content: <GtoBars hand={hand} actions={chart.actions} /> } : emptyCell();
    });
  }

  return (
    <div className="matrix-table-card hand-matrix-card gto-matrix-card" aria-busy={status === 'loading'}>
      {/* Kept to one line, like hero's card header, so the two grids
          stay level: the stakes and the full warning are in the side
          panel, the badge only flags it. */}
      <div className="matrix-table-header">
        <h3 className="section-title">
          GTO
          {note && (
            <span className="gto-matrix-warning" title={note} role="img" aria-label={note}>
              <TriangleAlert size={12} aria-hidden="true" />
            </span>
          )}
        </h3>
        {available && chart && <GtoLegend actions={chart.actions} />}
      </div>
      {body}
    </div>
  );
}

export default GtoMatrix;
