// GTO Wizard preflop charts, packed by export_webapp.py in the gto-scraper
// project (its docstring describes the file layout). loadGtoCharts() reads
// the whole file into memory once: about 0.5 MB on disk, a few MB in memory.
// After that, chart() decodes one spot's 13x13 chart on demand.
//
// A spot is the preflop line so far, as F (fold), X (check), C (call),
// R (raise) and A (all-in) joined by '-', without sizes:
//   ''                    UTG, first to act
//   'R-C'                 CO, facing an open and a call
//   'R-C-C-R-F-R-C-C-F-R-F'
//
// Every chart array is in the order of `hands`: the 13x13 grid row by row,
// as in poker-frontend's handGrid.js (AA, AKs, AQs, ... A2s, AKo, KK, ...),
// so index = row * 13 + col.
import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';

export const DEFAULT_GTO_CHARTS_PATH = new URL('../data/gto-preflop-6max-100bb.bin.br', import.meta.url);

const FORMAT_VERSION = 1;
const MASK_BYTES = 22; // 169 bits, one per hand

export function loadGtoCharts(path = DEFAULT_GTO_CHARTS_PATH) {
  return decodeGtoCharts(brotliDecompressSync(readFileSync(path)));
}

export function decodeGtoCharts(bytes) {
  // Typed-array views need aligned offsets. zlib's output starts aligned;
  // copy anything that doesn't.
  if (bytes.byteOffset % 4 !== 0) bytes = new Uint8Array(bytes);
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) {
    throw new Error('GTO charts need a little-endian machine');
  }
  if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'GTOC') {
    throw new Error('Not a GTO chart file');
  }
  const headerLength = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLength)));
  if (header.version !== FORMAT_VERSION) {
    throw new Error(`Unsupported GTO chart file version ${header.version}`);
  }
  const dataStart = bytes.byteOffset + Math.ceil((8 + headerLength) / 4) * 4;
  const section = (name, Type) => {
    const [offset, length] = header.sections[name];
    return new Type(bytes.buffer, dataStart + offset, length);
  };

  const { ids, scale, unknown } = header;
  const hands = Object.freeze(header.hands);
  const actionLists = header.actionLists.map(list => Object.freeze(list));
  const seat = section('seat', Uint8Array);
  const level = section('level', Uint8Array);
  const actionList = section('actionList', Uint8Array);
  const status = section('status', Uint8Array);
  const count = section('count', Uint8Array);
  const mask = section('mask', Uint8Array);
  const evLoss = section('evLoss', Uint16Array);
  const untouched = section('untouched', Uint16Array);
  const values = section('values', Uint16Array);
  const resid = section('resid', Int8Array);

  // Where each spot's values and corrections start: per spot, `count` values
  // per column (range weights, then every offered action but the last).
  const n = ids.length;
  const valueStart = new Uint32Array(n);
  const handStart = new Uint32Array(n);
  let v = 0;
  let h = 0;
  for (let i = 0; i < n; i++) {
    valueStart[i] = v;
    handStart[i] = h;
    v += count[i] * actionLists[actionList[i]].length;
    h += count[i];
  }
  if (v !== values.length || h !== resid.length) throw new Error('GTO chart file is corrupt');

  const index = new Map();
  for (let i = 0; i < n; i++) index.set(ids[i], i);

  // A spot is unreliable on its own numbers (status 1), or because one
  // above it is (status 2): then the nearest such spot up the line.
  function unreliableFrom(i, spotId) {
    if (status[i] === 0) return null;
    if (status[i] === 1) return spotId;
    let id = spotId;
    while (id !== '') {
      const cut = id.lastIndexOf('-');
      id = cut < 0 ? '' : id.slice(0, cut);
      const p = index.get(id);
      if (p !== undefined && status[p] === 1) return id;
    }
    return null;
  }

  function chart(spotId) {
    const i = index.get(spotId);
    if (i === undefined) return null;
    const actions = actionLists[actionList[i]];
    const k = actions.length;
    const c = count[i];
    const weight = new Float64Array(169);
    const freq = actions.map(() => new Float64Array(169));
    const last = freq[k - 1];
    const v0 = valueStart[i];
    const r0 = handStart[i];
    const m0 = i * MASK_BYTES;
    for (let hand = 0, j = 0; hand < 169; hand++) {
      if ((mask[m0 + (hand >> 3)] & (1 << (hand & 7))) === 0) continue;
      weight[hand] = values[v0 + j] / scale;
      let sum = 0;
      for (let a = 0; a < k - 1; a++) {
        const x = values[v0 + (a + 1) * c + j];
        freq[a][hand] = x / scale;
        sum += x;
      }
      // The last action isn't stored: it's the rest, give or take GTO
      // Wizard's rounding (resid).
      last[hand] = (scale - sum - resid[r0 + j]) / scale;
      j++;
    }
    const strategy = {};
    for (let a = 0; a < k; a++) strategy[actions[a]] = freq[a];
    return {
      spot: spotId,
      seat: header.seats[seat[i]],
      level: level[i], // 0 unopened, 1 facing an open, 2 a 3-bet, ...
      actions, // offered, e.g. ['F', 'C', 'R22', 'RAI'] (R22 = raise to 22bb)
      weight, // share of each hand's combos in the range; 0 = not in range
      strategy, // { F: Float64Array(169), C: ..., ... }; 0 for hands not in range
      reliable: status[i] === 0,
      unreliableFrom: unreliableFrom(i, spotId),
      evLoss: evLoss[i] === unknown ? null : evLoss[i] / scale, // fraction of the pot
      untouched: untouched[i] === unknown ? null : untouched[i] / scale,
    };
  }

  return {
    gametype: header.gametype,
    depth: header.depth,
    exported: header.exported,
    hands,
    size: n,
    has: spotId => index.has(spotId),
    // The offered actions alone, without decoding the chart: what walking a
    // line through the tree needs at each step (see gtoLine.js).
    actions: spotId => {
      const i = index.get(spotId);
      return i === undefined ? null : actionLists[actionList[i]];
    },
    spotIds: () => ids.slice(),
    chart,
  };
}
