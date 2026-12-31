import { DEV_PROOF_PREFIX, PROOF_ISSUER, PROOF_KEYS_URL, PROOF_NONCE, PROOF_TYPE } from '@opengame/shared/player-proof';

/*
 * The half of a player proof that runs on the CREATOR's server: `og.player.proof({ nonce })`
 * in the game gives a token, and this says whether OpenGame signed it, for this game, for this
 * connection, and who it names. Nothing here runs in the game, and the game's own code is what
 * it exists not to trust.
 *
 * Plain WebCrypto and fetch, so it runs in a Cloudflare Worker, Node 20 and later, Deno and Bun
 * with nothing installed beside it. The one algorithm is Ed25519; the token's header names a key
 * and is refused if it names any other algorithm, so it cannot choose how it is checked.
 */

/** Why a proof failed. Log it, and do not tell the player which it was. With
 * `keys_unavailable` the token may be good: OpenGame's keys could not be read, so try again.
 * `replayed_or_wrong_nonce` also covers a missing nonce, as when a connection tries again
 * after you cleared the first one. */
export type ProofRefusal = 'malformed' | 'unknown_key' | 'bad_signature' | 'wrong_game' | 'replayed_or_wrong_nonce'
  | 'expired' | 'not_yet_valid' | 'preview' | 'dev' | 'keys_unavailable';

/** How long an `id` lasts. `account` is a signed-in OpenGame account: one id for that account
 * in your game, on all devices. `browser` is a guest: other people cannot claim the id, but the
 * guest gets a new one by clearing the browser's data or opening a private window, so a ban on
 * it does not last. `visit` ends with the page it was made for. */
export type IdStrength = 'account' | 'browser' | 'visit';

/** The player in a verified proof. `id` is the same per-game id as `og.player.id`. */
export type ProvenPlayer = Readonly<{
  id: string; signedIn: boolean; idStrength: IdStrength; handle: string | null;
  /** The ids this account had in your game as a guest, before signing in, newest first. If you
   * stored a player under one of them, it is this person: move it to `id`. Empty for a guest and
   * for an account that never played as one, and in a proof made before OpenGame sent the list. */
  previousIds: readonly string[];
  /** The published version the player has open, or a private preview's release. */
  version: string;
  preview: boolean;
  /** The site the game is embedded on, or null on OpenGame itself. */
  embed: string | null;
  /** True for the local mock's proof, which anyone can write. */
  dev: boolean;
  /** Unique to this proof. */
  tokenId: string;
  /** Unix seconds. */
  expiresAt: number;
}>;

/** `game` is your game's public id, from its opengame.io/g/ address. `nonce` is the value your
 * server made for this connection and has not used yet.
 *
 * `allowPreview` accepts your private previews and `allowDev` the local mock. Leave both off in
 * production, because anyone can write a dev proof. `keys` replaces the published key set, for a test. */
export type VerifyProofOptions = {
  game: string; nonce: string | null | undefined; allowPreview?: boolean; allowDev?: boolean;
  keys?: readonly Readonly<Record<string, unknown>>[]; now?: number;
};
export type ProofResult = { ok: true; player: ProvenPlayer } | { ok: false; reason: ProofRefusal };

/** `play.proofVerifier` in packages/shared/limits.json, written in by build.mjs. */
declare const __VERIFY_CONFIG__: { tokenCharsMax: number; clockSkewSeconds: number;
  keysFreshMs: number; keysStaleMs: number; keysRetryMs: number; keysFailedRetryMs: number; keysTimeoutMs: number };
const KID = /^[A-Za-z0-9_-]{1,64}$/, B64URL = /^[A-Za-z0-9_-]+$/;

function bytes(text: string): Uint8Array<ArrayBuffer> | null {
  if (!B64URL.test(text)) return null;
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch { return null; }
}
function json(text: string): Record<string, unknown> | null {
  const raw = bytes(text);
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

/** `previousIds` is absent for a guest and in older proofs. How many there may be is OpenGame's to
 * decide, and `tokenCharsMax` bounds it, so a longer list later is not a malformed one here. */
function validPrevious(c: Record<string, unknown>): boolean {
  const ids = c.previousIds;
  return ids === undefined || (c.signedIn === true && Array.isArray(ids) && ids.every(id => typeof id === 'string' && id !== '' && id !== c.sub));
}

type Keys = Map<string, CryptoKey>;
async function importKeys(list: readonly Readonly<Record<string, unknown>>[]): Promise<Keys> {
  const keys: Keys = new Map();
  for (const key of list) {
    if (!key || key.kty !== 'OKP' || key.crv !== 'Ed25519' || typeof key.x !== 'string' || typeof key.kid !== 'string' || !KID.test(key.kid)) continue;
    try { keys.set(key.kid, await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: key.x }, { name: 'Ed25519' }, false, ['verify'])); }
    catch { /* a key this runtime cannot read verifies nothing */ }
  }
  return keys;
}

/* Finished results only, never a promise: a Cloudflare Worker may not wait in one request on
   a fetch that another request started. Two requests at once then read the keys twice, which
   costs one small request. */
let known: { keys: Keys; at: number } | null = null, asked = -Infinity, failed = -Infinity;
/** The keys to look `kid` up in, or null when they could not be read. */
async function readKeys(kid: string): Promise<Keys | null> {
  const config = __VERIFY_CONFIG__, now = Date.now(), age = known ? now - known.at : Infinity;
  const has = known?.keys.has(kid) === true;
  if (known && has && age < config.keysFreshMs) return known.keys;
  // The last set still serves a key it holds. It cannot say that one it lacks does not exist.
  const last = known && has && age < config.keysStaleMs ? known.keys : null;
  if (now - failed < config.keysFailedRetryMs) return last;
  if (now - asked < config.keysRetryMs) {
    if (last) return last;
    if (known && failed < known.at && age < config.keysFreshMs) return known.keys;
  }
  asked = now;
  try {
    /* A key id we have not seen means a rotation, so ask past any cache on the way. */
    const response = await fetch(known && !has ? `${PROOF_KEYS_URL}?at=${now}` : PROOF_KEYS_URL, { redirect: 'manual', signal: AbortSignal.timeout(config.keysTimeoutMs) });
    const body = response.status === 200 ? await response.json() as { keys?: unknown } : null;
    if (!Array.isArray(body?.keys)) throw new Error('no keys');
    known = { keys: await importKeys(body.keys), at: now };
    return known.keys;
  } catch { failed = Date.now(); return last; }
}

/**
 * Check a proof on your server. Make the nonce there, keep it with the connection, and clear it
 * before you call this, so each one is tried once and a copied proof fails. Bad input from a
 * player returns a reason and does not throw.
 */
export async function verifyPlayerProof(token: unknown, options: VerifyProofOptions): Promise<ProofResult> {
  const { game, nonce, allowPreview = false, allowDev = false } = options;
  // Left out, every OpenGame game's players would pass. That is a mistake in the server, not a bad token.
  if (typeof game !== 'string' || !game) throw new TypeError('verifyPlayerProof needs your game’s public id as `game`.');
  const refuse = (reason: ProofRefusal): ProofResult => ({ ok: false, reason });
  if (typeof token !== 'string' || token.length > __VERIFY_CONFIG__.tokenCharsMax) return refuse('malformed');
  const parts = token.split('.');
  if (parts.length !== 3) return refuse('malformed');
  const [head, payload, tail] = parts as [string, string, string];
  const dev = head === DEV_PROOF_PREFIX;
  if (dev) { if (!allowDev) return refuse('dev'); }
  else {
    const header = json(head), signature = bytes(tail);
    if (!header || header.alg !== 'EdDSA' || header.typ !== PROOF_TYPE || typeof header.kid !== 'string' || !KID.test(header.kid) || signature?.length !== 64) return refuse('malformed');
    const keys = options.keys ? await importKeys(options.keys) : await readKeys(header.kid);
    if (!keys) return refuse('keys_unavailable');
    const key = keys.get(header.kid);
    if (!key) return refuse('unknown_key');
    if (!await crypto.subtle.verify({ name: 'Ed25519' }, key, signature, new TextEncoder().encode(`${head}.${payload}`))) return refuse('bad_signature');
  }
  const c = json(payload);
  if (!c || c.iss !== PROOF_ISSUER || typeof c.aud !== 'string' || typeof c.sub !== 'string' || !c.sub || typeof c.signedIn !== 'boolean' ||
    (c.idStrength !== 'account' && c.idStrength !== 'browser' && c.idStrength !== 'visit') || !(c.handle === null || typeof c.handle === 'string') ||
    typeof c.version !== 'string' || typeof c.nonce !== 'string' || typeof c.jti !== 'string' || !Number.isSafeInteger(c.iat) || !Number.isSafeInteger(c.exp) ||
    !validPrevious(c) || !(c.preview === undefined || typeof c.preview === 'boolean') || !(c.embed === undefined || typeof c.embed === 'string')) return refuse('malformed');
  if (!dev && c.aud !== game) return refuse('wrong_game');
  if (typeof nonce !== 'string' || !PROOF_NONCE.test(nonce) || c.nonce !== nonce) return refuse('replayed_or_wrong_nonce');
  const now = Math.floor((options.now ?? Date.now()) / 1000), skew = __VERIFY_CONFIG__.clockSkewSeconds;
  if ((c.exp as number) + skew <= now) return refuse('expired');
  if ((c.iat as number) - skew > now) return refuse('not_yet_valid');
  if (c.preview && !allowPreview) return refuse('preview');
  return { ok: true, player: Object.freeze({ id: c.sub, signedIn: c.signedIn, idStrength: c.idStrength, handle: c.handle,
    previousIds: Object.freeze([...(c.previousIds as string[] | undefined) ?? []]), version: c.version,
    preview: c.preview === true, embed: (c.embed as string | undefined) ?? null, dev, tokenId: c.jti, expiresAt: c.exp as number }) };
}
