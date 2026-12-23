import { MousePointerClick, X } from 'lucide-react';
import { ACTIONS, formatHandCount, gtoActionColor, gtoActionLabel, gtoReliabilityNote } from './rangeDisplay';
import '../MatrixTableCard.css'; // .matrix-table-card
import './RangeSidePanel.css';

const ALL_COMBOS = 1326;
const percent = x => `${(x * 100).toFixed(1)}%`;

// One side of a comparison - hero's numbers or GTO's - under a small label,
// with an optional detail opposite it (a hand count).
function Block({ label, detail, children }) {
  return (
    <div className="pfm-block">
      <div className="pfm-block-head">
        <span className="pfm-block-label">{label}</span>
        {detail && <span className="pfm-block-detail">{detail}</span>}
      </div>
      {children}
    </div>
  );
}

// Hero's block and GTO's side by side: each section of the panel is one
// comparison, and side by side it takes half the height of two stacked
// lists - which is what keeps the panel no taller than the grids beside it.
// A panel too narrow for two columns stacks them (RangeSidePanel.css).
function Compare({ children }) {
  return <div className="pfm-compare">{children}</div>;
}

// Stacked fold/call/raise bar plus one row per action. `stats` is either an
// API cell or a whole-node summarizeBucket() - both carry fold/call/raise
// counts and the *Pct keys (see rangeDisplay.js's ACTIONS).
function ActionBreakdown({ stats }) {
  return (
    <div className="pfm-breakdown">
      <div className="pfm-breakdown-bar">
        {ACTIONS.map(a => (
          stats[a.pctKey] > 0
            ? <div key={a.key} style={{ flexGrow: stats[a.pctKey], background: a.color }} />
            : null
        ))}
      </div>
      {ACTIONS.map(a => (
        <div key={a.key} className="pfm-breakdown-row">
          <span className="pfm-breakdown-dot" style={{ background: a.color }} />
          <span className="pfm-breakdown-label">{a.label}</span>
          <span className="pfm-breakdown-pct">{stats[a.pctKey].toFixed(1)}%</span>
          <span className="pfm-breakdown-count">{stats[a.key].toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}

// GTO's counterpart to ActionBreakdown: GTO's own actions for the spot
// (sizes included), and frequencies rather than counts - `freqs` is in
// `actions` order, as fractions.
function GtoBreakdown({ actions, freqs }) {
  return (
    <div className="pfm-breakdown">
      <div className="pfm-breakdown-bar">
        {actions.map((a, i) => (
          freqs[i] > 0
            ? <div key={a.code} style={{ flexGrow: freqs[i], background: gtoActionColor(a) }} />
            : null
        ))}
      </div>
      {actions.map((a, i) => (
        <div key={a.code} className="pfm-breakdown-row">
          <span className="pfm-breakdown-dot" style={{ background: gtoActionColor(a) }} />
          {/* title: a long size ("Raise 27.5bb") can be cut short in a
              narrow column - the GTO grid's legend has it in full too. */}
          <span className="pfm-breakdown-label" title={gtoActionLabel(a)}>{gtoActionLabel(a)}</span>
          <span className="pfm-breakdown-pct">{percent(freqs[i])}</span>
        </div>
      ))}
    </div>
  );
}

// GTO's numbers for the whole selected spot, beside hero's: each action's
// share of GTO's range there, and how much of the deck that range holds.
// (The range's share of all hands sits in the block's header, opposite the
// label - where hero's block has its hand count.)
function GtoSpotBlock({ chart }) {
  const range = chart.summary ? percent(chart.combos / ALL_COMBOS) : null;
  return (
    <Block label="GTO" detail={range && <span title={`GTO's range here holds ${range} of all hands`}>Range {range}</span>}>
      {chart.summary
        ? <GtoBreakdown actions={chart.actions} freqs={chart.summary} />
        : <p className="pfm-panel-hint">GTO never has a hand here</p>}
    </Block>
  );
}

// GTO's numbers for one hand, beside hero's - or that GTO never holds it
// here. A hand only partly in GTO's range says how much of it, in the
// block's header.
function GtoHandBlock({ chart, token }) {
  const hand = chart.hands[token];
  const partly = hand && hand.weight < 1 ? percent(hand.weight) : null;
  return (
    <Block label="GTO" detail={partly && <span title={`${partly} of its combos are in GTO's range`}>{partly} in range</span>}>
      {hand
        ? <GtoBreakdown actions={chart.actions} freqs={hand.freqs} />
        : <p className="pfm-panel-hint">Not in GTO&apos;s range here</p>}
    </Block>
  );
}

// The hand under the cursor, or the pinned one once the cursor leaves the
// grid (see HandMatrix.jsx) - what the floating tooltip used to show, given
// a fixed home next to the grid instead.
function HandDetail({ token, cell, isPinned, minSampleSize, onUnpin, gto }) {
  if (!token) {
    // Fills the room the readout will take, so the section reads as
    // waiting for a hand rather than as a gap in the panel.
    return (
      <div className="pfm-hand-empty">
        <MousePointerClick size={18} aria-hidden="true" />
        <p className="pfm-panel-hint">Hover a hand to see its numbers - click to pin it.</p>
      </div>
    );
  }

  const hasData = !!cell && cell.total > 0;
  return (
    <>
      <div className="pfm-hand-header">
        <span className="pfm-hand-token">{token}</span>
        {isPinned && (
          <button type="button" className="pfm-unpin-btn" onClick={onUnpin}>
            <X size={12} aria-hidden="true" /> Unpin
          </button>
        )}
      </div>
      <Compare>
        <Block label="Hero">
          {hasData ? <ActionBreakdown stats={cell} /> : <p className="pfm-panel-hint">No hands recorded</p>}
        </Block>
        {gto && <GtoHandBlock chart={gto} token={token} />}
      </Compare>
      {hasData && (
        <p className="pfm-panel-meta">
          n = {cell.total}
          {cell.confidence && ` · ${cell.confidence} confidence`}
        </p>
      )}
      {hasData && cell.total < minSampleSize && (
        <p className="pfm-panel-meta">Below your {minSampleSize}-hand min sample - its bars are hidden in the grid.</p>
      )}
    </>
  );
}

// The right-hand column beside the grids: which spot they're reading with
// hero's and GTO's overall split there, the hovered/pinned hand's numbers,
// and the grids' display settings. `spotLabel` is the only place the
// selected spot is named on the page (e.g. "BTN · vs Open (UTG)") - the
// matching line card is highlighted too, but can be scrolled out of view
// on a long line. Stacks under the grids on a narrower page (see
// PreflopMatrixPage.css).
//
// `gto` is GTO's chart for the same spot (see GtoMatrix.jsx), or null when
// there's none to show; its numbers sit beside hero's in both sections.
// `noDecision`: the selected seat is the BB folded to (a walk), so there
// are no numbers to show, and the panel says why.
export function RangeSidePanel({
  spotLabel, summary, noDecision = false,
  handToken, handCell, isPinned, onUnpin,
  minSampleSize, setMinSampleSize,
  gto = null
}) {
  const hasSummary = !!summary && summary.total > 0;
  const note = gtoReliabilityNote(gto);
  return (
    <aside className="matrix-table-card pfm-panel">
      <section className="pfm-panel-section">
        <span className="pfm-panel-eyebrow">Selected spot</span>
        <h3 className="pfm-panel-spot">{spotLabel ?? '—'}</h3>
        <Compare>
          <Block label="Hero" detail={hasSummary ? formatHandCount(summary.total) : null}>
            {hasSummary ? (
              <ActionBreakdown stats={summary} />
            ) : (
              <p className="pfm-panel-hint">
                {noDecision
                  ? 'Everyone folds to the BB, so the hand is over - BB only gets a decision once someone limps.'
                  : 'No hands recorded for this spot'}
              </p>
            )}
          </Block>
          {gto && <GtoSpotBlock chart={gto} />}
        </Compare>
        {gto && <p className="pfm-panel-meta">GTO · 6-max cash, 100bb</p>}
        {note && <p className="pfm-gto-note">{note}</p>}
      </section>

      <section className="pfm-panel-section pfm-panel-section--hand">
        <span className="pfm-panel-eyebrow">Hand</span>
        <HandDetail token={handToken} cell={handCell} isPinned={isPinned} minSampleSize={minSampleSize} onUnpin={onUnpin} gto={gto} />
      </section>

      <section className="pfm-panel-section">
        <span className="pfm-panel-eyebrow">Display</span>
        {/* Label and slider on one line - the panel's height is the grids'
            height, and every line spent here is one the hand readout
            above doesn't get. */}
        <div className="pfm-display-row">
          <label className="pfm-panel-label" htmlFor="pfm-sample-size">
            Min sample size: <strong>{minSampleSize}</strong> hands
          </label>
          <input
            id="pfm-sample-size"
            type="range"
            min="0"
            max="50"
            step="1"
            value={minSampleSize}
            onChange={e => setMinSampleSize(Number(e.target.value))}
            className="pfm-sample-slider"
          />
        </div>
      </section>
    </aside>
  );
}

export default RangeSidePanel;
