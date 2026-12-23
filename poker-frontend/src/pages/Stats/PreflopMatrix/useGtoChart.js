import { useEffect, useState } from 'react';
import { getGtoPreflopChart } from '../../../api/gto';

// GTO's chart for the spot `line` leads to (see api/gto.js), or nothing to
// look up when `line` is null (a table size GTO has no charts for).
//
// status: 'idle' (no line) | 'loading' | 'ready' | 'missing' (GTO's tree
// has no such spot) | 'error'. While the next line loads, `chart` stays
// the last one found, so stepping along the line doesn't blank the grid
// between spots - `current` says whether `chart` is this line's own.
export function useGtoChart(line) {
  const [result, setResult] = useState({ line: null, data: null, error: false });

  useEffect(() => {
    if (line == null) return undefined;
    // Only the latest line's answer may land: clicking quickly through the
    // line can have an earlier request finish after a later one.
    let cancelled = false;
    getGtoPreflopChart(line).then(
      data => { if (!cancelled) setResult({ line, data, error: false }); },
      () => { if (!cancelled) setResult({ line, data: null, error: true }); }
    );
    return () => { cancelled = true; };
  }, [line]);

  if (line == null) return { status: 'idle', chart: null, current: false };
  const current = result.line === line;
  const chart = result.data?.found ? result.data : null;
  if (!current) return { status: 'loading', chart, current };
  if (result.error) return { status: 'error', chart: null, current };
  return { status: chart ? 'ready' : 'missing', chart, current };
}
