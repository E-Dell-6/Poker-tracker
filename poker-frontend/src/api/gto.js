import { requestJson } from "./http";

// GTO's preflop strategy (6-max, 100bb) for whoever acts after `line`: the
// range-matrix page's action line as F/C/R steps joined by "-", "" being
// UTG first in (see the backend's controllers/gtoController.js). Answers
// { found: false } for a line with no spot in GTO's tree.
//
// The charts never change while the app runs, so each line is fetched once
// and kept. A failed fetch isn't kept, so the next look tries again.
const cache = new Map();

export function getGtoPreflopChart(line) {
  if (!cache.has(line)) {
    const request = requestJson(`/api/gto/preflop?line=${encodeURIComponent(line)}`, {}, "Failed to load the GTO chart");
    request.catch(() => cache.delete(line));
    cache.set(line, request);
  }
  return cache.get(line);
}

// GTO Wizard's own codes, sizes included, for a replayed hand's whole
// preflop line - F/C/X/R/A steps joined by "-" (see utils/gtoWizardLink.js's
// getPreflopLine): { found: true, codes: ['F', 'F', 'F', 'R2.5', 'F', 'C'] },
// or { found: false } where the line leaves GTO's tree. Kept per line like
// the charts above.
const codesCache = new Map();

export function getGtoPreflopCodes(line) {
  if (!codesCache.has(line)) {
    const request = requestJson(`/api/gto/preflop-line?line=${encodeURIComponent(line)}`, {}, "Failed to look up GTO's sizes");
    request.catch(() => codesCache.delete(line));
    codesCache.set(line, request);
  }
  return codesCache.get(line);
}

// For tests, which swap the fetch behind it between cases.
export function clearGtoChartCache() {
  cache.clear();
  codesCache.clear();
}
