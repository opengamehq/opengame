/**
 * What a cloud save is made of, as every side of it has to agree: the service that keeps them,
 * the API a game calls, the SDK in a game's page, the CLI and the site. The numbers are `platform.saves` in limits.json, passed in as `caps` so
 * that nothing here holds a copy of one.
 *
 * Plain JavaScript with its types beside it, like game-boards.js, because the published SDK
 * bundles it and its own types may name no workspace package.
 */

/** A body that carries a save: one line of JSON, a newline, the bytes. */
export const SAVE_TYPE = 'application/x-opengame-save';
export const SAVE_KINDS = Object.freeze(['json', 'bytes', 'empty']);
export const STAT_OPS = Object.freeze(['add', 'max', 'min', 'set']);

const SLOT = /^[a-z0-9][a-z0-9_-]*$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/;
const STAT_KEY = /^[a-z][a-z0-9_]*$/;
const NEWLINE = 10;

/** Names starting `og-` are kept for OpenGame. */
export function validSlot(slot, caps) {
  return typeof slot === 'string' && slot.length <= caps.slotCharsMax && SLOT.test(slot) && !slot.startsWith('og-');
}
export const validUploadId = id => typeof id === 'string' && ID.test(id);
export const validRev = rev => Number.isSafeInteger(rev) && rev > 0;

/**
 * A label is the game's own words for a save, for its load screen and its creator's tools. Control
 * characters and runs of space go, and it is cut on whole characters. Never refused: a save must not be
 * lost over its name.
 */
export function cleanLabel(label, caps) {
  if (typeof label !== 'string') return null;
  const text = label.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return text ? [...text].slice(0, caps.labelCharsMax).join('') : null;
}

export function encodeSave(header, bytes) {
  const line = new TextEncoder().encode(JSON.stringify(header) + '\n');
  const out = new Uint8Array(line.length + (bytes?.byteLength ?? 0));
  out.set(line);
  if (bytes?.byteLength) out.set(bytes, line.length);
  return out;
}

/** The header and the bytes, or null when the body is not one. The bytes are a view, not a copy. */
export function decodeSave(body, caps) {
  const end = body.subarray(0, caps.headerBytesMax + 1).indexOf(NEWLINE);
  if (end < 2) return null;
  try {
    const header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(0, end)));
    return header && typeof header === 'object' && !Array.isArray(header) ? { header, bytes: body.subarray(end + 1) } : null;
  } catch { return null; }
}

const LITERALS = { t: 'true', f: 'false', n: 'null' };
/**
 * Whether bytes are one JSON value, without making it.
 *
 * `JSON.parse` answers the same question by building every object in it. Sixteen megabytes of `{}` is
 * then hundreds of megabytes, in a Worker that has 128 for everybody it is answering at that moment, and
 * any visitor may send it. This reads each byte once and keeps one bit for each bracket still open.
 * tests/saves.test.ts holds the two to one answer.
 */
export function isJson(bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true });
    for (let i = 0; i < bytes.length; i += 65536) text.decode(bytes.subarray(i, i + 65536), { stream: true });
    text.decode();
  } catch { return false; }
  // A byte order mark is not JSON, and TextDecoder drops one before JSON.parse would see it.
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const end = bytes.length, open = [];
  const space = () => { while (i < end && (bytes[i] === 32 || bytes[i] === 10 || bytes[i] === 13 || bytes[i] === 9)) i += 1; };
  const digit = at => bytes[at] >= 48 && bytes[at] <= 57;
  const digits = () => { if (!digit(i)) return false; while (digit(i)) i += 1; return true; };
  const string = () => {
    if (bytes[i] !== 34) return false;
    for (i += 1; i < end; i += 1) {
      const byte = bytes[i];
      if (byte === 34) { i += 1; return true; }
      if (byte < 32) return false;
      if (byte !== 92) continue;
      i += 1;
      const escaped = bytes[i];
      if (escaped === 117) { for (let n = 0; n < 4; n += 1) { i += 1; const hex = bytes[i] | 32; if (!(digit(i) || (hex >= 97 && hex <= 102 && bytes[i] > 64))) return false; } }
      else if (escaped !== 34 && escaped !== 92 && escaped !== 47 && escaped !== 98 && escaped !== 102 && escaped !== 110 && escaped !== 114 && escaped !== 116) return false;
    }
    return false;
  };
  const number = () => {
    if (bytes[i] === 45) i += 1;
    if (bytes[i] === 48) i += 1; else if (!digits()) return false;
    if (bytes[i] === 46) { i += 1; if (!digits()) return false; }
    if (bytes[i] === 101 || bytes[i] === 69) { i += 1; if (bytes[i] === 43 || bytes[i] === 45) i += 1; if (!digits()) return false; }
    return true;
  };
  const name = () => { space(); if (!string()) return false; space(); if (bytes[i] !== 58) return false; i += 1; return true; };
  for (;;) {
    space();
    const byte = bytes[i];
    if (byte === 123 || byte === 91) {
      i += 1; space();
      if (bytes[i] === (byte === 123 ? 125 : 93)) i += 1;
      else { open.push(byte === 123); if (byte === 123 && !name()) return false; continue; }
    } else if (byte === 34) { if (!string()) return false; }
    else if (byte === 45 || digit(i)) { if (!number()) return false; }
    else {
      const word = LITERALS[String.fromCharCode(byte)];
      if (!word) return false;
      for (let n = 0; n < word.length; n += 1) if (bytes[i + n] !== word.charCodeAt(n)) return false;
      i += word.length;
    }
    // A value has ended: close whatever it ends, and go on to the next.
    for (;;) {
      space();
      if (!open.length) return i === end;
      const object = open.at(-1);
      if (bytes[i] === (object ? 125 : 93)) { open.pop(); i += 1; continue; }
      if (bytes[i] !== 44) return false;
      i += 1;
      if (object && !name()) return false;
      break;
    }
  }
}

/** An upload's header, field by field, or why it is refused. Unknown fields are ignored: a game
 *  built on a later SDK still saves through a Worker that has not caught up. */
/** Up to eight, which is more than a page has unanswered. */
export const validUploadIds = ids => Array.isArray(ids) && ids.length <= 8 && ids.every(validUploadId);

export function readUpload(header, bytes, caps) {
  const no = reason => ({ ok: false, reason });
  const { id, base = null, merges = null, format = 1, kind, takeover = false, joins = false, after = [] } = header;
  if (!validUploadId(id)) return no('id must be 8 to 128 letters, digits, _ . : or -');
  if (base !== null && !validRev(base)) return no('base must be the rev this save was made from, or null');
  if (merges !== null && (!validRev(merges) || base === null)) return no('merges must be a rev, beside a base');
  if (!Number.isSafeInteger(format) || format < 1 || format > caps.formatMax) return no('format must be a whole number from 1');
  if (!SAVE_KINDS.includes(kind)) return no('kind must be json, bytes or empty');
  if (typeof takeover !== 'boolean') return no('takeover must be true or false');
  if (typeof joins !== 'boolean') return no('joins must be true or false');
  if (!validUploadIds(after)) return no('after must be a list of up to 8 ids of other uploads');
  if (kind === 'empty' ? bytes.byteLength !== 0 : bytes.byteLength === 0) return no('only an empty save has no bytes');
  if (kind === 'json' && !isJson(bytes)) return no('the bytes are not JSON');
  return { ok: true, upload: { id, base, merges, format, kind, takeover, joins, after, label: cleanLabel(header.label, caps) } };
}

const bound = value => value === undefined || (typeof value === 'number' && Number.isFinite(value));

/** `stats` from opengame.json, by key, or the first thing wrong with it and where. */
export function parseStats(raw, caps) {
  const no = (reason, index) => ({ ok: false, reason, ...(index === undefined ? {} : { index }) });
  if (raw === undefined || raw === null) return { ok: true, stats: [] };
  if (!Array.isArray(raw)) return no('stats must be a list');
  if (raw.length > caps.stats.countMax) return no(`a game may declare ${caps.stats.countMax} stats`);
  const stats = [], keys = new Set();
  for (const [index, entry] of raw.entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return no('each stat is an object with a key and an op', index);
    const { key, label, op, min, max, by = 'player', startFrom, ...rest } = entry;
    const extra = Object.keys(rest)[0];
    if (extra !== undefined) return no(`unknown field ${extra.slice(0, 32)}`, index);
    if (typeof key !== 'string' || !STAT_KEY.test(key) || key.length > caps.stats.keyCharsMax) return no('key must be lower case letters, digits and _, starting with a letter', index);
    if (keys.has(key)) return no(`${key} is declared twice`, index);
    if (!STAT_OPS.includes(op)) return no('op must be add, max, min or set', index);
    if (label !== undefined && (typeof label !== 'string' || !label.trim() || [...label].length > caps.stats.labelCharsMax)) return no(`label must be 1 to ${caps.stats.labelCharsMax} characters`, index);
    if (!bound(min) || !bound(max) || (min !== undefined && max !== undefined && min > max)) return no('min and max must be numbers, min first', index);
    if (by !== 'player' && by !== 'server') return no('by must be player or server', index);
    if (startFrom !== undefined && (typeof startFrom !== 'string' || !STAT_KEY.test(startFrom))) return no('startFrom must be a board key', index);
    keys.add(key);
    stats.push({ key, label: label?.trim() ?? null, op, min: min ?? null, max: max ?? null, by, startFrom: startFrom ?? null });
  }
  return { ok: true, stats };
}

/**
 * What `stats` and `leaderboards` have to agree about, once each has parsed on its own.
 *
 * A board from a stat names one the game declares, and its order agrees with the stat's op. A
 * `max` or an `add` rises, so lowest first would put whoever played least on top. A `min` falls,
 * so it is lowest first. A `set` is whatever the game says it is, a rating or a handicap, so it
 * may be either.
 *
 * A stat may start a player at their score on a board. That board is one of the game's, and not
 * one that shows this very stat, which would start everybody at nothing.
 */
export function crossCheckStats(stats, shapes) {
  for (const [index, { key, fromStat, order }] of shapes.entries()) {
    if (!fromStat) continue;
    const no = reason => ({ field: 'leaderboards', index, reason: `${key}: ${reason}` });
    const op = stats.find(stat => stat.key === fromStat)?.op;
    if (!op) return no(`it shows the stat ${fromStat}, which this game does not declare. Add ${fromStat} to stats`);
    if (op !== 'set' && (op === 'min') !== (order === 'asc')) return no(`order must be ${op === 'min' ? 'asc' : 'desc'}, because ${fromStat} is a stat with op ${op}`);
  }
  for (const [index, { key, startFrom }] of stats.entries()) {
    if (startFrom === null) continue;
    const no = reason => ({ field: 'stats', index, reason: `${key}: startFrom names ${startFrom}, ${reason}` });
    const board = shapes.find(shape => shape.key === startFrom);
    if (!board) return no("which is not one of this game's leaderboards");
    if (board.fromStat === key) return no(`which shows ${key} itself. Name the board that holds the players' scores now`);
  }
  return null;
}

/**
 * One change to a stat. `held` is whether a bound changed the answer, which goes back to the
 * game: a creator should see that their numbers are being held rather than wonder.
 */
export function applyStat(stat, current, value) {
  const had = typeof current === 'number';
  const next = stat.op === 'add' ? (had ? current : 0) + value
    : stat.op === 'max' ? (had ? Math.max(current, value) : value)
      : stat.op === 'min' ? (had ? Math.min(current, value) : value) : value;
  let kept = next;
  if (stat.max !== null && kept > stat.max) kept = stat.max;
  if (stat.min !== null && kept < stat.min) kept = stat.min;
  // Past 2^1023 an add is Infinity, which no store or reader can hold.
  if (!Number.isFinite(kept)) kept = had ? current : 0;
  return { value: kept, held: kept !== next };
}

/** A guest's stat brought to an account that may have one. */
export function mergeStat(op, account, guest) {
  if (typeof guest !== 'number') return account;
  if (typeof account !== 'number') return guest;
  if (op === 'add') { const sum = account + guest; return Number.isFinite(sum) ? sum : account; }
  return op === 'max' ? Math.max(account, guest) : op === 'min' ? Math.min(account, guest) : account;
}

/** A batch of changes as a game sends it, or why it is refused. */
export function readStatBatch(body, caps) {
  const no = reason => ({ ok: false, reason });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return no('send { id, ops }');
  const { id, ops } = body;
  if (!validUploadId(id)) return no('id must be 8 to 128 letters, digits, _ . : or -');
  if (!Array.isArray(ops) || !ops.length || ops.length > caps.stats.opsPerRequestMax) return no(`ops must be 1 to ${caps.stats.opsPerRequestMax} changes`);
  for (const change of ops) {
    if (!change || typeof change !== 'object' || typeof change.stat !== 'string' || !STAT_OPS.includes(change.op) ||
      typeof change.value !== 'number' || !Number.isFinite(change.value)) return no('each change is { stat, op, value }');
  }
  return { ok: true, id, ops: ops.map(({ stat, op, value }) => ({ stat, op, value })) };
}
