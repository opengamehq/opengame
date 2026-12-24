/**
 * The names a player proof is made of, shared by the site that signs one and the SDK's
 * verifier (`@opengamehq/sdk/verify`) that a creator's server runs.
 *
 * A proof is a JWT signed with Ed25519, so a server that already has a JWT library can
 * check one without ours: `alg` EdDSA, `typ` below, the key named by `kid` at KEYS_URL.
 * The type is checked as well as the signature, so nothing else signed by a key on that
 * list can be presented as a proof of who is playing.
 */
export const PROOF_ISSUER = 'https://opengame.io';
export const PROOF_KEYS_URL = 'https://opengame.io/.well-known/opengame-keys.json';
export const PROOF_TYPE = 'opengame-player+jwt';
/** The local mock's proof. Not a JWT and not signed, so no JWT library reads it at all, and
 * the SDK's verifier takes it only when it is told to. */
export const DEV_PROOF_PREFIX = 'ogdev1';
/** The game server's one-use value: a UUID, hex or base64url. Sixteen characters at least,
 * because a short one can be guessed and collected ahead of time. */
export const PROOF_NONCE = /^[A-Za-z0-9_-]{16,128}$/;
