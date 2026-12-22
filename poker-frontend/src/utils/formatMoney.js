//   1. isCents  - is this currency logged as integer cents
//   2. symbol   - what prefix (if any) to render.

// Keeping them separate (instead of hardcoding to 'USD') means adding a
// new real-money site (e.g. GGPoker/CAD) is a one-line addition below,
// not a new if/else branch.
const CURRENCY_META = {
  USD:   { isCents: true,  symbol: '$' },
  CAD:   { isCents: true,  symbol: '$' },
  CHIPS: { isCents: false, symbol: '' },
};

function getCurrencyMeta(currency) {
  return CURRENCY_META[currency] ?? CURRENCY_META.CHIPS;
}

export function formatAmount(amount, currency) {
  const value = Number(amount) || 0;
  const { isCents, symbol } = getCurrencyMeta(currency);
  if (isCents) {
    return `${symbol}${(value / 100).toFixed(2)}`;
  }
  // Decimal-stakes PokerNow games store chip amounts like 0.2, and the
  // replayer's running stack math on those can leave float noise
  // (11.899999999999999) - round it off for display.
  return `${Math.round(value * 100) / 100}`;
}

// For profit/loss style displays where the value can be negative and the
// sign needs to sit in front of the currency symbol (e.g. "-$5.00", not
// "$-5.00"). Positive values get an explicit "+".
export function formatSignedAmount(amount, currency) {
  const value = Number(amount) || 0;
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${formatAmount(Math.abs(value), currency)}`;
}

// Convenience helper for components that just need a boolean.
export function isCentsCurrency(currency) {
  return getCurrencyMeta(currency).isCents;
}

// For amounts that are ALREADY in major units (e.g. statsEngine.js's
// totalProfitLoss/bb100 - it normalizes cents currencies internally before
// returning, see its finalizeProfitLoss()) - formatSignedAmount would
// divide by 100 a second time for USD/CAD and silently shrink real money
// figures ~100x. This only adds the sign + currency symbol, no division.
export function formatSignedMajorUnits(amount, currency) {
  const value = Number(amount) || 0;
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  const { symbol } = getCurrencyMeta(currency);
  return `${sign}${symbol}${Math.abs(value).toFixed(2)}`;
}

// Unlike formatAmount/formatSignedAmount (which return display strings),
// this returns a plain number in the currency's major unit (e.g. cents ->
// dollars). Use this before doing arithmetic - summing across sessions,
// building chart totals, comparing best/worst - on amounts pulled
// straight from the DB. Session.totalProfit for USD/CAD sessions is
// stored in integer cents (see ACRPokerParser.js), so summing it directly
// against a CHIPS or already-major-unit value (e.g. LiveSession.totalProfit,
// which is entered by the user as plain dollars) silently inflates real-
// money totals ~100x. This does NOT do currency conversion (USD vs CAD are
// still just added together) - it only normalizes cents vs major units.
export function toMajorUnits(amount, currency) {
  const value = Number(amount) || 0;
  return isCentsCurrency(currency) ? value / 100 : value;
}