import { useMemo, useState } from 'react';
import { Table, TableHead, TableBody, TableRow, TableCell } from '../../components/ui/Table';
import { Card, CardHeader } from '../../components/ui/Card';
import { Select } from '../../components/ui/Select';
import { Tag } from '../../components/ui/Tag';
import { CATEGORY_LABEL, CONTEXT_ORDER, ProfitValue, RateValue, PositionBadges } from './handClassShared';
import './HandClassLeaks.css';

// Reuses confidence.js's "low" cutoff - only surface a hand/action combo
// once there's enough sample to trust it, not a 2-hand fluke.
const LEAK_MIN_HANDS = 30;
const LEAK_LIMIT = 15;

// Total big blinds lost - the same "biggest total damage" ranking a net-$
// sort gives, but comparable across stakes, and still available for a
// bucket that mixes play chips with real money (which has no net $).
const bbWon = ctxData => (ctxData.bb100 * ctxData.hands) / 100;

function computeLeaks(byHandClass, contextFilter) {
  const leaks = [];
  // Combos that clear the sample floor regardless of sign - lets the empty
  // state distinguish "no data yet" from "nothing here is actually a leak".
  let qualifying = 0;
  for (const [token, handData] of Object.entries(byHandClass || {})) {
    for (const [ctxKey, ctxLabel] of CONTEXT_ORDER) {
      if (contextFilter !== 'all' && ctxKey !== contextFilter) continue;
      const ctxData = handData.contexts?.[ctxKey];
      if (!ctxData || ctxData.hands < LEAK_MIN_HANDS || ctxData.bb100 == null) continue;
      qualifying++;
      if (ctxData.bb100 >= 0) continue;
      leaks.push({ token, category: handData.category, ctxKey, ctxLabel, ctxData });
    }
  }
  leaks.sort((a, b) => bbWon(a.ctxData) - bbWon(b.ctxData));
  return { leaks: leaks.slice(0, LEAK_LIMIT), qualifying };
}

function hasPositionData(ctxData) {
  return Object.values(ctxData.byPosition || {}).some(bucket => bucket.hands > 0);
}

// Ranked, cross-hand view of the worst-performing hand/preflop-action spots
// - the direct answer to "which hands are costing me money from an open vs.
// a 3-bet vs. calling one of these, and from what positions", instead of
// requiring a click into every hand class one at a time.
export function HandClassLeaks({ byHandClass, onSelectHand }) {
  const [contextFilter, setContextFilter] = useState('all');
  const { leaks, qualifying } = useMemo(
    () => computeLeaks(byHandClass, contextFilter),
    [byHandClass, contextFilter]
  );

  return (
    <Card className="hand-class-leaks">
      <CardHeader
        title="Biggest leaks"
        subtitle={`Losing spots with ${LEAK_MIN_HANDS}+ hands, worst first. Pick one to see the hand's full breakdown.`}
        actions={(
          <Select
            size="sm"
            value={contextFilter}
            onChange={e => setContextFilter(e.target.value)}
            aria-label="Filter leaks by preflop action"
          >
            <option value="all">All actions</option>
            {CONTEXT_ORDER.map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </Select>
        )}
      />

      {leaks.length === 0 ? (
        <p className="hcl-empty">
          {qualifying === 0
            ? 'Not enough hands yet in any single hand/action combo (need 30+) to surface reliable leaks.'
            : 'No losing spots found — every hand/action combo with enough hands is break-even or profitable.'}
        </p>
      ) : (
        <Table className="hcl-list">
          <TableHead>
            <TableCell header align="right">#</TableCell>
            <TableCell header>Hand</TableCell>
            <TableCell header>Action</TableCell>
            <TableCell header>Positions</TableCell>
            <TableCell header align="right">Hands</TableCell>
            <TableCell header align="right">bb/100</TableCell>
            <TableCell header align="right">Net $</TableCell>
          </TableHead>
          <TableBody>
            {leaks.map((leak, i) => (
              <TableRow
                key={`${leak.token}::${leak.ctxKey}`}
                className="hcl-row"
                onClick={() => onSelectHand(leak.token)}
              >
                <TableCell align="right" className="hcl-rank">{i + 1}</TableCell>
                <TableCell>
                  <span className="hcl-token">{leak.token}</span>
                  <span className="hcl-category">{CATEGORY_LABEL[leak.category]}</span>
                </TableCell>
                <TableCell><Tag>{leak.ctxLabel}</Tag></TableCell>
                <TableCell className="hcl-positions-cell">
                  {hasPositionData(leak.ctxData)
                    ? <PositionBadges ctxData={leak.ctxData} />
                    : <span className="hcb-value-empty">—</span>}
                </TableCell>
                <TableCell align="right"><span className="hcb-value-mono">{leak.ctxData.hands}</span></TableCell>
                <TableCell align="right"><RateValue bucket={leak.ctxData} /></TableCell>
                <TableCell align="right"><ProfitValue bucket={leak.ctxData} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}

export default HandClassLeaks;
