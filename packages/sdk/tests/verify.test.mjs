import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { harness, limits } from './harness.mjs';

/* The built file, as a creator's server gets it. */
const built = new URL('../dist/verify.js', import.meta.url);
const { verifyPlayerProof } = await import(built);

const pair = kid => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { kid, privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'EdDSA', use: 'sig' } };
};
const one = pair('ogp-one'), two = pair('ogp-two'), three = pair('ogp-three');
const game = '26n675wpbe', nonce = 'server-made-nonce-0001', now = 1_800_000_000_000, iat = now / 1000;
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const good = { iss: 'https://opengame.io', aud: game, sub: '44444444-4444-4444-8444-444444444444', signedIn: true, idStrength: 'account', handle: 'ada',
  version: '22222222-2222-4222-8222-222222222222', nonce, jti: 'token-one', iat, exp: iat + limits.play.proofTtlSeconds };
function token(claims = {}, header = {}, key = one) {
  const text = `${encode({ alg: 'EdDSA', typ: 'opengame-player+jwt', kid: key.kid, ...header })}.${encode({ ...good, ...claims })}`;
  return `${text}.${sign(null, Buffer.from(text), key.privateKey).toString('base64url')}`;
}
const check = (value, options = {}) => verifyPlayerProof(value, { game, nonce, now, keys: [one.jwk], ...options });
const reason = async (value, options) => { const result = await check(value, options); return result.ok ? 'ACCEPTED' : result.reason; };

test('a signed-in player and a guest are named, with how much each id is worth', async () => {
  const account = await check(token());
  assert.deepEqual(account, { ok: true, player: { id: good.sub, signedIn: true, idStrength: 'account', handle: 'ada', previousIds: [], version: good.version,
    preview: false, embed: null, dev: false, tokenId: 'token-one', expiresAt: good.exp } });
  const guest = await check(token({ signedIn: false, idStrength: 'browser', handle: null }));
  assert.deepEqual([guest.player.signedIn, guest.player.idStrength, guest.player.handle], [false, 'browser', null]);
  const embedded = await check(token({ signedIn: false, idStrength: 'visit', handle: null, embed: 'https://example.com' }));
  assert.deepEqual([embedded.player.idStrength, embedded.player.embed], ['visit', 'https://example.com']);
});

test('the ids an account had as a guest are handed on, and a list that is not one is refused', async () => {
  const guestIds = ['55555555-5555-4555-8555-555555555555', '66666666-6666-4666-8666-666666666666'];
  const { player } = await check(token({ previousIds: guestIds }));
  assert.deepEqual(player.previousIds, guestIds, 'in the order they were sent');
  assert.ok(Object.isFrozen(player.previousIds));
  assert.deepEqual((await check(token({ previousIds: [] }))).player.previousIds, []);
  assert.deepEqual((await check(token({ signedIn: false, idStrength: 'browser', handle: null }))).player.previousIds, [], 'a guest has none to name');
  for (const previousIds of [null, 'one', {}, [7], [''], [null], [guestIds], [good.sub]]) {
    assert.equal(await reason(token({ previousIds })), 'malformed', JSON.stringify(previousIds));
  }
  assert.equal(await reason(token({ signedIn: false, idStrength: 'browser', handle: null, previousIds: guestIds })), 'malformed', 'a guest that claims other guests');
});

test('the longest proof OpenGame makes is one every verifier reads', async () => {
  const many = Array.from({ length: limits.platform.saves.previousIdsMax }, (_, at) => `55555555-5555-4555-8555-${String(at).padStart(12, '0')}`);
  const longest = token({ previousIds: many, handle: 'h'.repeat(64), nonce: 'n'.repeat(128) });
  // Verifiers already on creators' servers refuse past this number, and nothing here can reach them.
  assert.ok(longest.length < limits.play.proofVerifier.tokenCharsMax / 2, `${longest.length} characters`);
  assert.equal(await reason(longest, { nonce: 'n'.repeat(128) }), 'ACCEPTED');
});

test('forged: a changed claim, another key, another algorithm, no signature, or another kind of token', async () => {
  const [head, payload, signature] = token().split('.');
  assert.equal(await reason(`${head}.${encode({ ...good, sub: 'somebody-else' })}.${signature}`), 'bad_signature');
  assert.equal(await reason(token({}, { kid: 'ogp-one' }, two)), 'bad_signature', 'a stranger signing under our key id');
  const none = `${encode({ alg: 'none', typ: 'opengame-player+jwt', kid: 'ogp-one' })}.${payload}`;
  assert.equal(await reason(`${none}.`), 'malformed'); assert.equal(await reason(`${none}.${signature}`), 'malformed');
  // The classic: the PUBLIC key used as an HMAC secret.
  const hs = `${encode({ alg: 'HS256', typ: 'opengame-player+jwt', kid: 'ogp-one' })}.${payload}`;
  assert.equal(await reason(`${hs}.${createHmac('sha256', one.jwk.x).update(hs).digest('base64url')}`), 'malformed');
  assert.equal(await reason(token({}, { typ: 'JWT' })), 'malformed', 'something else our key signed');
  assert.equal(await reason(token({ iss: 'https://evil.example' })), 'malformed');
  for (const junk of [undefined, null, 7, {}, '', 'a.b', 'a.b.c.d', '..', `${head}.${payload}.`, 'x'.repeat(5000)]) assert.equal(await reason(junk), 'malformed');
});

test('expired, early, for another game, and previews', async () => {
  assert.equal(await reason(token(), { now: (good.exp + 31) * 1000 }), 'expired');
  assert.equal(await reason(token(), { now: (good.exp + 29) * 1000 }), 'ACCEPTED', 'a clock a little out');
  assert.equal(await reason(token({ iat: iat + 31, exp: iat + 700 })), 'not_yet_valid');
  assert.equal(await reason(token({ aud: 'othergame1' })), 'wrong_game');
  assert.equal(await reason(token({ preview: true })), 'preview');
  assert.equal(await reason(token({ preview: true }), { allowPreview: true }), 'ACCEPTED');
  await assert.rejects(verifyPlayerProof(token(), { nonce, keys: [one.jwk] }), TypeError, 'a server that forgets its game is told');
});

test('replayed: a proof answers the one connection whose nonce it carries, once', async () => {
  const stolen = token(), connection = { nonce };
  const tryOnce = () => { const { nonce } = connection; connection.nonce = null; return reason(stolen, { nonce }); };
  assert.equal(await tryOnce(), 'ACCEPTED');
  assert.equal(await tryOnce(), 'replayed_or_wrong_nonce', 'the same connection again');
  assert.equal(await reason(stolen, { nonce: 'another-connections-nonce' }), 'replayed_or_wrong_nonce');
  for (const missing of [undefined, null, '', 'short']) assert.equal(await reason(token({ nonce: missing ?? 'undefined' }), { nonce: missing }), 'replayed_or_wrong_nonce');
});

test('rotation: an unknown key id reads the published keys again, at most once in thirty seconds, and an outage keeps the last ones', async t => {
  let clock = now, keys = [one.jwk], down = false; const asked = [];
  t.mock.method(Date, 'now', () => clock);
  t.mock.method(globalThis, 'fetch', async url => { asked.push(url); if (down) throw new TypeError('fetch failed'); return Response.json({ keys }); });
  const live = value => reason(value, { keys: undefined, now });
  down = true; assert.equal(await live(token()), 'keys_unavailable'); down = false;
  clock += 31_000;
  assert.equal(await live(token()), 'ACCEPTED'); assert.equal(await live(token()), 'ACCEPTED');
  assert.equal(asked.length, 2, 'the second proof cost no request');
  assert.ok(asked.every(url => url.startsWith('https://opengame.io/.well-known/opengame-keys.json')));
  assert.equal(await live(token({}, {}, two)), 'unknown_key'); assert.equal(asked.length, 2, 'made-up key ids do not make a request each');
  clock += 31_000; keys = [one.jwk, two.jwk];
  assert.equal(await live(token({}, {}, two)), 'ACCEPTED'); assert.equal(await live(token()), 'ACCEPTED', 'the outgoing key still verifies');
  clock += 6 * 60_000; down = true;
  let before = asked.length;
  for (let i = 0; i < 5; i++) assert.equal(await live(token()), 'ACCEPTED', 'an outage does not lock players out');
  assert.equal(asked.length, before + 1, 'and does not make every proof wait on a request that fails');
  assert.equal(await live(token({}, {}, three)), 'keys_unavailable', 'a key we could not look for is not called unknown');
  assert.equal(asked.length, before + 1);
  clock += 6_000; assert.equal(await live(token({}, {}, three)), 'keys_unavailable'); assert.equal(asked.length, before + 2);
  down = false; clock += 6_000; before = asked.length;
  assert.deepEqual(await Promise.all([live(token({}, {}, three)), live(token())]), ['unknown_key', 'ACCEPTED'], 'and is once the keys can be read');
  down = true;
  clock += 60 * 60_000; assert.equal(await live(token()), 'keys_unavailable', 'and does not trust an old key for ever');
  down = false; keys = [two.jwk]; clock += 31_000;
  assert.equal(await live(token()), 'unknown_key', 'a withdrawn key verifies nothing');
});

test("the local mock's proof is taken only by a server told to take it", async () => {
  for (const player of ['signed-in', 'guest']) {
    const h = harness({ origin: 'http://localhost:5173', embedded: false, beforeLoad: win => { win.__OG_DEV__ = 1; } });
    await h.og.init({ dev: { player } });
    const proof = await h.og.player.proof({ nonce });
    assert.equal(proof.ok, true); assert.equal((await h.og.player.proof({ nonce: 'short' })).ok, false);
    const at = { now: undefined };
    assert.equal(await reason(proof.value.token, at), 'dev');
    assert.equal(await reason(proof.value.token, { ...at, allowDev: true, nonce: 'another-connections-nonce' }), 'replayed_or_wrong_nonce');
    const proven = await check(proof.value.token, { ...at, allowDev: true });
    assert.deepEqual([proven.ok, proven.player.dev, proven.player.id, proven.player.signedIn], [true, true, h.og.player.id, player === 'signed-in']);
  }
});

test('the built verifier is one file that needs no browser and imports nothing', () => {
  const text = readFileSync(built, 'utf8');
  assert.doesNotMatch(text, /\bimport\b\s*[({"']|\bfrom\s*["']|\brequire\(|\bwindow\b|\bdocument\b|\bBuffer\b|__SDK_CONFIG__/);
});

test('proofs arriving together at a cold server each get an answer', async t => {
  const cold = await import(`${built.href}?cold`);
  t.mock.method(globalThis, 'fetch', async () => { await new Promise(resolve => setTimeout(resolve, 5)); return Response.json({ keys: [one.jwk] }); });
  const results = await Promise.all([1, 2, 3].map(() => cold.verifyPlayerProof(token(), { game, nonce, now })));
  assert.deepEqual(results.map(result => result.ok), [true, true, true]);
});
