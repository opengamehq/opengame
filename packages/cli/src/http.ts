import { gzipSync } from "node:zlib";
import { ReadableStream } from "node:stream/web";
import { CLIENT_USAGE_HEADERS, EXIT, errorExit, errorSentence, isPlatformAuthErrorCode, platformAuthError, type PlatformAuthErrorCode } from "@opengame/protocol";
import { EnvHttpProxyAgent, fetch } from "undici";
import { LIMITS } from "@opengame/shared";
import { CliError, terminalText } from "./output";
import { readableBytes } from "./bytes";
import { CLI_VERSION, olderThan } from "./version";
import type { TokenSource } from "./credentials";

const DEFAULT_ORIGIN = "https://opengame.io";

export function apiOrigin(env = process.env): string {
  try {
    // Empty is unset, as it is for OPENGAME_TOKEN: `OPENGAME_API_URL=` is how a shell
    // clears it, and `??` let "" through to fail as a malformed origin.
    const url = new URL(env.OPENGAME_API_URL || DEFAULT_ORIGIN);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))) throw new Error();
    return url.origin;
  } catch { throw new CliError("api_origin", "OPENGAME_API_URL must be an HTTPS origin such as https://opengame.io, or an HTTP localhost origin for development. Correct it, or unset it to use https://opengame.io."); }
}

export const PROTECTION_BYPASS_ENV = "OPENGAME_VERCEL_PROTECTION_BYPASS";
/** The launch rehearsal's host, the one origin the
 * bypass secret is ever sent to. Moving the rehearsal to another name is a reviewed change here. */
export const REHEARSAL_HOST = "opengame-launch-rehearsal.vercel.app";

/**
 * The header that lets this CLI through Vercel's Deployment Protection on a preview, for the
 * launch rehearsal and nothing else.
 *
 * A protected preview answers every request without a Vercel login with Vercel's own sign-in
 * page, so a CLI pointed at one could never reach the API it was meant to rehearse. Turning the
 * protection off is not the answer: from the rehearsed launch minute that preview lets strangers
 * sign in, so its host must stay behind Vercel's door. Vercel's answer for tools is "Protection
 * Bypass for Automation", a project secret sent as `x-vercel-protection-bypass`.
 *
 * It goes only to OPENGAME_API_URL, because `send` below is the one place it is added and
 * `send` reaches nothing else: the upload PUTs carry their own headers to object storage, and
 * vendoring and the registry use their own fetch. And only when that origin is the rehearsal's
 * own host, REHEARSAL_HOST, a name on `vercel.app` attached to the rehearsal. Every other
 * origin stops the command before its first request, opengame.io above all: production is not
 * behind Deployment Protection, so the secret has no business there, and a shell left with the
 * variable set from a rehearsal would otherwise hand a project secret to every production
 * request it made. It stops with a sentence rather than quietly leaving the header off, so the
 * person learns the variable is still set.
 *
 * An allow-list of one host rather than a refusal of ours, since 5 Nov 2026. The refusal named
 * opengame.io and its subdomains and sent the secret everywhere else, so `https://opengame.io.`
 * (the same host, spelled with DNS's trailing dot) reached production with it (review of this
 * lane). A suffix, `*.vercel.app`, was the next answer and is not enough either: anybody can
 * deploy a name there, and the secret opens every preview of the project, which reads
 * production's database (review of the fixes). The host is compared lowercased with a
 * trailing dot taken off.
 *
 * The value is never printed, logged or put in an error: the sentences below name the variable
 * and never what it holds.
 */
export function protectionBypassHeader(origin: string, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  // Empty is unset, as it is for OPENGAME_API_URL and OPENGAME_TOKEN.
  const secret = env[PROTECTION_BYPASS_ENV];
  if (!secret) return {};
  const host = new URL(origin).hostname.toLowerCase().replace(/\.$/, "");
  if (host !== REHEARSAL_HOST) {
    throw new CliError("api_origin", `${PROTECTION_BYPASS_ENV} is set and the API origin is ${origin}. It is only for the launch rehearsal at https://${REHEARSAL_HOST}. Unset ${PROTECTION_BYPASS_ENV} to use OpenGame. Nothing was sent.`);
  }
  /* Vercel's secrets are 32 letters and digits. A wider shape is allowed in case that changes,
     but nothing that could end a header line or carry a second one. */
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(secret)) {
    throw new CliError("api_origin", `${PROTECTION_BYPASS_ENV} is not a Vercel protection bypass secret. Copy it again from the project's Deployment Protection settings.`);
  }
  return { "x-vercel-protection-bypass": secret };
}

/**
 * A refusal from the API, as one sentence the caller can act on and an exit code that
 * says which kind of act. Two rules, from two sides of one table (protocol errors.ts):
 *
 * Credential refusals are worded HERE from the shared table, never from the server's
 * prose, so a revoked token says "revoked" and names itself, a removed tester is not
 * told to log in again, and a 401 says which credential to replace (the environment's,
 * the piped one, or the saved login).
 *
 * Everything else carries the server's own code and sentence, cleaned of terminal
 * controls. Those are written for the agent: "This upload expired. Start a new deploy."
 * is the instruction, and replacing it with "Try again" is what kept agents resuming a
 * dead upload for ever. A 500 the server says not to retry is reported with its request
 * id so a person can find the log line.
 */
function credentialMessage(code: PlatformAuthErrorCode | null, status: number, data: Record<string, unknown>, source?: TokenSource): string {
  if (code === "token_revoked" || code === "token_invalid" || (code === null && status === 401)) {
    const token = data.token as { id?: unknown; name?: unknown } | undefined;
    const hasName = typeof token?.name === "string" && typeof token.id === "string";
    /* token_invalid naming a token is a login the server issued and then let lapse after
       LIMITS.platform.device.inactiveDaysMax days unused (credentialRefusal in
       the platform access policy). A token nobody issued has no name to send. */
    const expired = code === "token_invalid" && hasName;
    const named = (code === "token_revoked" || expired) && hasName
      ? ` (${(token!.name as string).replace(/[\u0000-\u001f\u007f]/g, "").slice(0, LIMITS.platform.device.nameCharsMax)}, ${(token!.id as string).replace(/[^0-9a-f]/g, "")})` : "";
    const what = code === "token_revoked" ? "was revoked." : expired ? `expired after ${LIMITS.platform.device.inactiveDaysMax} days without use.`
      : code === "token_invalid" ? "is not valid." : "is not valid or was revoked.";
    return source === "env" ? `OPENGAME_TOKEN${named} ${what} Replace it with a token from OpenGame settings.`
      : source === "stdin" ? `The piped token${named} ${what} Supply a current token from OpenGame settings.`
      : source === "stored" ? `Your saved login${named} ${what} Run opengame login to sign in again.`
      : expired ? `This login${named} ${what} Run opengame login to sign in again.`
      : code ? platformAuthError(code).message.replace(/^This token/, `This token${named}`)
      : platformAuthError("token_invalid").message;
  }
  return platformAuthError(code ?? "insufficient_scope").message;
}

export class ApiError extends CliError {
  constructor(readonly status: number, readonly reason: string, readonly data: Record<string, unknown>, origin = "", source?: TokenSource, retryAfter?: number) {
    const own = typeof data.message === "string" ? terminalText(data.message).replace(/\s+/g, " ").trim().slice(0, 400) : "";
    const credential = isPlatformAuthErrorCode(reason) ? reason : null;
    const code = credential ?? (status === 401 ? "unauthorized" : status === 404 && reason === "not_found" ? "api_unavailable"
      : /^[a-z][a-z0-9_]{1,63}$/.test(reason) && reason !== "unknown" ? reason : status === 429 ? "rate_limited" : "api_error");
    const fatal = status === 500 && data.retry === "never" && typeof data.requestId === "string" && /^[0-9a-f-]{36}$/.test(data.requestId);
    const message = credential || status === 401 ? credentialMessage(credential, status, data, source)
      // A 403 the server sent without a sentence still has one in the shared table, and that
      // names the real reason (a missing QA grant is not a token's permissions).
      : status === 403 ? (own || errorSentence(code, "cli") || "This token does not have access to this action or game. Check its permissions in OpenGame settings.")
      : code === "api_unavailable" ? `The OpenGame API is not available at ${origin || "the configured origin"}. Check OPENGAME_API_URL${origin && origin !== DEFAULT_ORIGIN ? `, or unset it to use ${DEFAULT_ORIGIN}` : ""}.`
      : fatal ? `The server hit an error that retrying will not fix. Report request ${data.requestId} to team@opengame.io.`
      : own || (status === 429 ? "Too many requests. Wait before trying again." : "The server could not complete this request. Try again shortly.");
    const row = errorExit(code, status);
    const serverRetry = row.exit === 5 && (data.retry === "never" || data.retry === "after-fix") ? data.retry : undefined;
    const wait = retryAfter ?? (typeof data.retryAfterSeconds === "number" && Number.isFinite(data.retryAfterSeconds) && data.retryAfterSeconds >= 0 ? Math.ceil(data.retryAfterSeconds) : undefined);
    // A 403 is about this account, exit 3, except "not launched", whose row has its own exit.
    super(code, message, status === 401 || (status === 403 && row.exit !== EXIT.notLaunched) ? 3 : row.exit,
      fatal ? { retry: "never" } : serverRetry ? { retry: serverRetry } : wait !== undefined && row.retry === "later" ? { retry: "later", retryAfterSeconds: wait } : {});
  }
}

function retryAfterHeader(value: string | null): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value.trim())) return Math.min(Number(value.trim()), 86_400);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, Math.min(86_400, Math.ceil((date - Date.now()) / 1000))) : undefined;
}

/** The bounds a gzip-capable route reads a body to: `sentMax` on the wire, `decodedMax`
 * once inflated (incrementalUpload.bodyBytesMax and assetPlanBodyBytesMax for the start
 * of a large-asset deploy). */
export type GzipBody = { sentMax: number; decodedMax: number };

/**
 * A JSON body as it goes on the wire: exactly as it always was while it fits `sentMax`,
 * and gzip-encoded only past it. The plain case is kept byte for byte so that this CLI
 * still deploys an ordinary-sized plan to a server that has never heard of
 * Content-Encoding, which is every server before the large-game lane. A body the server
 * would refuse either way is refused here, before a request is made, in words that say
 * what to change: a 413 after a minute of hashing says nothing about why.
 */
export function encodeJsonBody(value: unknown, gzip?: GzipBody): { body: string | Buffer; encoding?: "gzip" } {
  const text = JSON.stringify(value);
  const bytes = Buffer.byteLength(text);
  if (!gzip || bytes <= gzip.sentMax) return { body: text };
  const tooLarge = (size: number, limit: number) => new CliError("unity_assets_limit", `The file list for this deploy is ${readableBytes(size, "up")}${size === bytes ? "" : " compressed"}, and the server accepts at most ${readableBytes(limit)}. Send fewer, larger files (combine small ones into packs) or use shorter paths, then deploy again.`, 1);
  if (bytes > gzip.decodedMax) throw tooLarge(bytes, gzip.decodedMax);
  const compressed = gzipSync(text);
  if (compressed.byteLength > gzip.sentMax) throw tooLarge(compressed.byteLength, gzip.sentMax);
  return { body: compressed, encoding: "gzip" };
}

/**
 * What this process says about itself on every API request: which tool it is and, for a
 * command that acts on the person's account, that command's name (packages/protocol
 * client-usage.ts has the vocabulary and the reasons). The server counts requests per
 * token, tool, version and command per day, and nothing else: no argument, path, game or
 * flag value is ever in these headers, because the entrypoint passes a name from a fixed
 * list or nothing.
 *
 * Set once, by the entrypoint, before the first request. A command that runs on the
 * machine alone leaves the command out.
 */
let usage: Record<string, string> = { [CLIENT_USAGE_HEADERS.client]: "cli" };
export function setClientUsage(command: string | null, client: "cli" | "mcp" = "cli", version?: string): void {
  usage = { [CLIENT_USAGE_HEADERS.client]: client, ...(command ? { [CLIENT_USAGE_HEADERS.command]: command } : {}),
    ...(version ? { [CLIENT_USAGE_HEADERS.version]: version } : {}) };
}

/**
 * How long an upload PUT may go without storage taking another piece of its body before the PUT
 * is given up as stalled, and the piece it is handed in.
 *
 * A connection that is reset fails at once and the deploy sends the file again. One that goes
 * quiet does not fail: nothing arrives to say so, and the PUT waited for its whole deadline,
 * ten minutes at least (deploy.uploadTimeoutMs), three times over, before the deploy said
 * anything. Nobody waits half an hour, so the command was stopped and run again, and met the
 * same quiet connection. In the two weeks to 9 Dec 2026, 12 of the 19 deploys left unfinished
 * had every small file verified and only their largest files, the ones sent straight to
 * storage, never arriving, each signed once and never asked for again.
 *
 * So a PUT watches its own body. The body is handed over in small pieces, and each is asked for
 * only when the socket has taken the one before, so a piece not asked for in this long while
 * some are left means the connection has stopped moving. At the slowest rate the platform plans
 * for, shared between every stream (deploy.minimumUploadBytesPerSecond over
 * incrementalUpload.concurrency, about 9 kB a second each), a piece goes every two seconds; this
 * is fifteen times that. It does not shorten the wait for storage's answer once the whole body
 * is handed over, which the deadline still bounds: by then what is left is in buffers this
 * process cannot see, and a slow link is still draining them.
 */
export const UPLOAD_STALL_MS = 30_000;
const UPLOAD_PIECE_BYTES = 16 * 1024;

export class Api {
  private readonly dispatcher = new EnvHttpProxyAgent();
  /** UPLOAD_STALL_MS, as a field so this package's tests can stall a PUT without waiting for it. */
  private readonly stallMs: number = UPLOAD_STALL_MS;
  /** Where the token in use came from, so a 401 names the right remedy. */
  tokenSource?: TokenSource;
  /** Read once, so a bad value stops the command before its first request. */
  private readonly bypass: Record<string, string>;
  constructor(readonly origin = apiOrigin()) { this.bypass = protectionBypassHeader(origin); }
  async close() { await this.dispatcher.close(); }
  private async send(path: string, options: { token?: string; body?: unknown; method?: string; idempotencyKey?: string; signal?: AbortSignal; gzip?: GzipBody;
    headers?: UploadHeaders; timeoutMs?: number; bytes?: Uint8Array } = {}) {
    // A funnel step can legitimately contain ../assets or a backslash. Only the
    // route can traverse; query values must remain ordinary encoded data.
    const pathname = path.split("?", 1)[0]!;
    if (!pathname.startsWith("/api/v1/") || pathname.includes("..") || pathname.includes("\\")) throw new CliError("api_path", "The CLI made an invalid API path, so nothing was sent. That is a fault in the CLI, so write to team@opengame.io with the command you ran.");
    const encoded = options.bytes ? { body: options.bytes, encoding: undefined, contentType: "application/octet-stream" }
      : options.body === undefined ? undefined : { ...encodeJsonBody(options.body, options.gzip), contentType: "application/json" };
    // Every request answers inside http.timeoutMs, except one the caller knows takes longer: verifying a large file
    // sent in parts hashes the joined object on the server, inside its own lease (transport.ts).
    const timeout = AbortSignal.timeout(Math.max(LIMITS.platform.http.timeoutMs, options.timeoutMs ?? 0));
    return await fetch(this.origin + path, { method: options.method ?? (options.body === undefined && !options.bytes ? "GET" : "POST"),
        dispatcher: this.dispatcher, redirect: "error", signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
        headers: { accept: "application/json", "x-opengame-cli-version": CLI_VERSION, ...usage, ...this.bypass, ...options.headers,
          ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
          ...(options.idempotencyKey ? { "idempotency-key": options.idempotencyKey } : {}),
          ...(encoded ? { "content-type": encoded.contentType } : {}), ...(encoded?.encoding ? { "content-encoding": encoded.encoding } : {}) },
        body: encoded?.body });
  }
  private async refuseOld(response: Awaited<ReturnType<typeof fetch>>) {
    const minimum = response.headers.get("x-opengame-min-cli")?.trim();
    if (!minimum || !/^\d+\.\d+\.\d+$/.test(minimum) || !olderThan(CLI_VERSION, minimum)) return;
    await response.body?.cancel();
    throw new CliError("upgrade_required", `This is CLI ${CLI_VERSION} and the server needs ${minimum} or newer. Run opengame upgrade; if you are signed out, run opengame login first, which works on this version.`, 6, { next: "opengame upgrade" });
  }
  /**
   * A file with no size known beforehand, such as an export of every save in a game: each piece goes to
   * `write` as it arrives, so nothing here holds the whole of it. Answers how many bytes there were. A
   * download that stops part way throws, and what was written by then is the caller's to remove. What
   * `write` throws comes back as it was, because a full disk is not the network.
   */
  async download(path: string, options: { token?: string; body?: unknown; method?: string }, write: (piece: Uint8Array) => Promise<unknown>): Promise<number> {
    let bytes = 0, unwritten = false;
    try {
      const response = await this.send(path, { ...options, timeoutMs: LIMITS.platform.deploy.uploadTimeoutMs });
      await this.refuseOld(response);
      if (!response.ok) {
        const text = await response.text();
        let value: Record<string, unknown> = {};
        try { const data: unknown = JSON.parse(text); if (data && typeof data === "object" && !Array.isArray(data)) value = data as Record<string, unknown>; } catch { /* An error page is still an answer with a status. */ }
        throw new ApiError(response.status, typeof value.error === "string" ? value.error : "unknown", value, this.origin, this.tokenSource, retryAfterHeader(response.headers.get("retry-after")));
      }
      if (response.body) for await (const piece of response.body as AsyncIterable<Uint8Array>) {
        try { await write(piece); } catch (error) { unwritten = true; throw error; }
        bytes += piece.byteLength;
      }
      return bytes;
    } catch (error) {
      if (unwritten || error instanceof CliError) throw error;
      throw new CliError("network", bytes ? `The download from ${this.origin} stopped before the end. Check your connection, then run the command again.`
        : `Could not reach the OpenGame API at ${this.origin}. Check your connection, HTTPS_PROXY and OPENGAME_API_URL, then retry.`, 5);
    }
  }
  /**
   * `anyVersion` is for `opengame upgrade` alone. Every other command stops with
   * exit 6 when the server says this CLI is too old, but upgrade is the fix for
   * exactly that, and refusing it there left "run opengame upgrade" as the
   * answer to running opengame upgrade.
   */
  async json(path: string, options: { token?: string; body?: unknown; method?: string; idempotencyKey?: string; anyVersion?: boolean; signal?: AbortSignal; gzip?: GzipBody;
    /** What the upload routes read beside the request (transport.ts TRANSPORT_HEADERS). Never a credential. */
    headers?: UploadHeaders; timeoutMs?: number;
    /** A raw body, sent as application/octet-stream: a pack of small files (transport.ts). */
    bytes?: Uint8Array;
    /** A larger answer than http.responseBytesMax, for the one request whose answer can be: an upload's plan. */
    responseBytesMax?: number;
    /** Read a non-JSON success body of this content type, answered as `{ text }`. Refusals are still JSON. */
    text?: string } = {}): Promise<Record<string, unknown>> {
    let answered = false;
    try {
      const response = await this.send(path, options);
      // Every platform response names the oldest CLI it serves, so the check runs
      // on whatever command a person happens to use, not only on deploy.
      if (!options.anyVersion) await this.refuseOld(response);
      const reader = response.body?.getReader();
      let bytes = 0; const chunks: Uint8Array[] = [];
      if (reader) while (true) {
        const next = await reader.read(); if (next.done) break;
        bytes += next.value.byteLength;
        if (bytes > (options.responseBytesMax ?? LIMITS.platform.http.responseBytesMax)) { await reader.cancel(); throw new Error(); }
        chunks.push(next.value);
      }
      // Only a body that arrived whole is an answer; a reset or a timeout mid-body is
      // still "could not reach".
      answered = true;
      const body = Buffer.concat(chunks).toString("utf8");
      let data: unknown;
      try { data = JSON.parse(body); } catch { data = undefined; }
      // An error page from a proxy is still an answer with a status.
      if (!response.ok) {
        const value = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
        throw new ApiError(response.status, typeof value.error === "string" ? value.error : "unknown", value, this.origin, this.tokenSource, retryAfterHeader(response.headers.get("retry-after")));
      }
      /* A file the server writes, such as the stats CSV: the same checks as JSON on the way
         in, the version, the size and a refusal read as JSON, and the text handed back. */
      if (options.text) {
        if (!response.headers.get("content-type")?.toLowerCase().startsWith(options.text)) throw new Error();
        return { text: body };
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
      const value = data as Record<string, unknown>;
      if (!options.anyVersion && value.apiVersion !== undefined && value.apiVersion !== LIMITS.platform.apiVersion && value.apiVersion !== Number(LIMITS.platform.apiVersion)) {
        throw new CliError("upgrade_required", `This server speaks a different API version than CLI ${CLI_VERSION}. Run opengame upgrade.`, 6, { next: "opengame upgrade" });
      }
      return value;
    } catch (error) {
      if (error instanceof CliError) throw error;
      // Transport errors may include proxy passwords or request headers. Never echo them.
      // The origin is safe to name (URL.origin carries no credentials), and naming it is
      // what turns "check your API origin" into something a person can check. Something
      // that answered with a body this CLI cannot read is not "could not reach": a proxy's
      // sign-in page or a wrong origin answers, and the fix is the same two settings.
      throw new CliError("network", answered
        ? `The OpenGame API at ${this.origin} sent an answer this CLI could not read. Check OPENGAME_API_URL and HTTPS_PROXY, then retry.`
        : `Could not reach the OpenGame API at ${this.origin}. Check your connection, HTTPS_PROXY and OPENGAME_API_URL, then retry.`, 5);
    }
  }

  /** The upload capability supplies its own authority. Never send the account token
   * or follow a redirect from object storage. Its URL must also stay out of errors. */
  async upload(value: unknown, bytes: Uint8Array, progress?: (sent: number, total: number) => void): Promise<void> {
    return this.uploadObject(value, bytes, "application/zip", progress);
  }

  /** `sha256` is the file's own hash. A server that signed the PUT with that checksum (x-amz-checksum-sha256) has
   * storage refuse any other bytes, so verifying it is a HEAD; the header must name exactly this file. */
  async uploadFile(value: unknown, bytes: Uint8Array, progress?: (sent: number, total: number) => void, sha256?: string, streams = 1): Promise<void> {
    return this.uploadObject(value, bytes, "application/octet-stream", progress, sha256, streams);
  }

  /**
   * One part of an archive sent in parts (packages/protocol archive-parts.ts). The URL names
   * the upload and the part number and signs the length, so the only header is the length;
   * there is no create-only condition on a part, and a part sent twice replaces itself.
   *
   * Answers the part's ETag, which game page media's uploads hand back to complete them
   * (media.ts); the deploy's parts are confirmed by the server listing them instead.
   */
  async uploadPart(value: unknown, bytes: Uint8Array, progress?: (sent: number, total: number) => void, streams = 1): Promise<string | null> {
    const upload = value as { url?: unknown; headers?: Record<string, unknown> } | undefined;
    const url = this.uploadUrl(upload, upload?.headers?.["content-length"] === String(bytes.byteLength)
      && Object.keys(upload?.headers ?? {}).length === 1);
    return this.put(url, bytes, { "content-length": String(bytes.byteLength) }, progress, streams);
  }

  /** A storage URL this CLI will send bytes to: HTTPS, or plain HTTP to a local server
   * from a CLI already talking to one, never with credentials or a fragment in it. */
  private uploadUrl(upload: { url?: unknown } | undefined, headersMatch: boolean): URL {
    try {
      const url = new URL(String(upload?.url));
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      if (url.username || url.password || url.hash || (url.protocol !== "https:" && !(local && url.protocol === "http:" && this.origin.startsWith("http:")))) throw new Error();
      if (!headersMatch) throw new Error();
      return url;
    } catch { throw new CliError("invalid_upload", "The server returned an invalid upload. Run opengame deploy again.", 5); }
  }

  private async uploadObject(value: unknown, bytes: Uint8Array, contentType: "application/zip" | "application/octet-stream", progress?: (sent: number, total: number) => void,
    sha256?: string, streams = 1): Promise<void> {
    const upload = value as { url?: unknown; headers?: Record<string, unknown> } | undefined;
    const checksum = upload?.headers?.["x-amz-checksum-sha256"];
    const expected = sha256 && /^[0-9a-f]{64}$/.test(sha256) ? Buffer.from(sha256, "hex").toString("base64") : undefined;
    const url = this.uploadUrl(upload, upload?.headers?.["content-type"] === contentType && upload.headers["if-none-match"] === "*" &&
      upload.headers["content-length"] === String(bytes.byteLength) && (checksum === undefined || (expected !== undefined && checksum === expected)));
    await this.put(url, bytes, { "content-type": contentType, "content-length": String(bytes.byteLength), "if-none-match": "*",
      ...(checksum !== undefined ? { "x-amz-checksum-sha256": String(checksum) } : {}) }, progress, streams);
  }

  /** Answers the stored object's ETag, when storage sent one. */
  private async put(url: URL, bytes: Uint8Array, headers: Record<string, string>, progress?: (sent: number, total: number) => void, streams = 1): Promise<string | null> {
    // One PUT, so the deadline scales with the archive: the fixed limit, or
    // 64 KiB a second, whichever is longer. A slow link can finish a large build.
    // A PUT that shares the link with `streams` others (transport.ts) gets its share of the slowest
    // rate the platform supports, so sixteen parts at once do not time out where one would have landed.
    const timeout = Math.max(LIMITS.platform.deploy.uploadTimeoutMs, Math.ceil(bytes.byteLength / 65_536) * 1000,
      streams > 1 ? Math.ceil(bytes.byteLength * streams / LIMITS.platform.deploy.minimumUploadBytesPerSecond) * 1000 : 0);
    let sent = 0, movedAt = Date.now();
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        movedAt = Date.now();
        if (sent >= bytes.byteLength) { controller.close(); return; }
        const end = Math.min(sent + UPLOAD_PIECE_BYTES, bytes.byteLength);
        controller.enqueue(bytes.subarray(sent, end));
        sent = end;
        progress?.(sent, bytes.byteLength);
      },
    });
    // A PUT whose body has stopped moving is ended here, long before its deadline (UPLOAD_STALL_MS).
    const stallMs = this.stallMs, stalled = new AbortController();
    const watch = setInterval(() => {
      if (sent < bytes.byteLength && Date.now() - movedAt >= stallMs) stalled.abort();
    }, Math.max(10, Math.min(1000, Math.floor(stallMs / 4))));
    // What stopped it, in words that name no URL, header or credential: the deploy
    // retries on its own, and its last message says which of these it kept meeting.
    try {
      progress?.(0, bytes.byteLength);
      const response = await fetch(url, { method: "PUT", dispatcher: this.dispatcher, redirect: "error", duplex: "half",
        signal: AbortSignal.any([AbortSignal.timeout(timeout), stalled.signal]), body, headers });
      await response.body?.cancel();
      // A lost successful response is indistinguishable from a completed retry.
      // The API verifies the stored size and the scanner verifies the digest. A part
      // has no create-only condition, so it never answers 412.
      if (!response.ok && !(response.status === 412 && headers["if-none-match"] === "*")) throw new UploadInterrupted(`storage answered ${response.status}`);
      return response.headers.get("etag");
    } catch (error) {
      if (error instanceof UploadInterrupted) throw error;
      if (stalled.signal.aborted) throw new UploadInterrupted(`it stalled, with nothing moving for ${Math.max(1, Math.round(stallMs / 1000))} s`);
      throw new UploadInterrupted(uploadFailureCause(error));
    } finally { clearInterval(watch); }
  }
}

/* Node and undici error codes, by what a person can do about them. A cause is chosen from
   this table and never from the error's message, which carries the host, the port and
   OpenSSL's text and could carry the signed URL. */
const CAUSES: Array<[RegExp, string]> = [
  [/^(ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT)$/, "it timed out"],
  [/^(ENOTFOUND|EAI_AGAIN|EAI_NONAME|EAI_NODATA)$/, "the address could not be found"],
  [/^ECONNREFUSED$/, "the server refused the connection"],
  [/^(CERT_|UNABLE_TO_|DEPTH_ZERO_SELF_SIGNED_CERT$|SELF_SIGNED_CERT_IN_CHAIN$|ERR_TLS_CERT_ALTNAME_INVALID$|HOSTNAME_MISMATCH$)/, "the secure connection could not be verified"],
  [/^(ERR_SSL_|ERR_TLS_|EPROTO$)/, "the secure connection broke"],
];

/**
 * Why one upload PUT failed, in a few words. Every network failure used to read "the
 * connection dropped", and the ones met on a real machine were TLS "bad record mac"
 * resets, DNS failures and refused connections, each with a different fix. undici throws
 * `TypeError("fetch failed")` and puts the system error in `cause`, and a refused
 * connection to a name with two addresses is an AggregateError with one per address, so
 * the whole chain is read. Anything unrecognised is still "the connection dropped".
 */
export function uploadFailureCause(error: unknown): string {
  const seen = new Set<unknown>();
  const pending = [error];
  while (pending.length && seen.size < 16) {
    const item = pending.shift();
    if (!item || typeof item !== "object" || seen.has(item)) continue;
    seen.add(item);
    const { name, code, cause, errors } = item as { name?: unknown; code?: unknown; cause?: unknown; errors?: unknown };
    // Only the outer error: the upload's own deadline rejects fetch with its reason, a
    // TimeoutError. An AbortError deeper in the chain is undici giving up on a proxy that
    // refused the tunnel (407, 403), and "it timed out" would send the person the wrong way.
    if (item === error && (name === "TimeoutError" || name === "AbortError")) return "it timed out";
    if (typeof code === "string") for (const [pattern, words] of CAUSES) if (pattern.test(code)) return words;
    pending.push(cause, ...(Array.isArray(errors) ? errors : []));
  }
  return "the connection dropped";
}

/** Headers the upload routes read: the transport's capabilities, never a credential. */
export type UploadHeaders = Record<"x-opengame-upload-checksum" | "x-opengame-upload-page-files", string>;

/**
 * The pause before an interrupted upload's next try: 1 s, doubling, at most 8 s. It was written
 * out four times (the archive's parts, the whole archive, a whole file, the incremental pages),
 * and is here so the four cannot drift apart. OPENGAME_TEST_RETRY_PAUSE_MS replaces the 1 s
 * and can only shorten it, for this package's own tests, which retried dropped uploads on the
 * real schedule: 1, 2, 4 and 8 s a run, much of the CLI rows' idle time (round 66A, 21 Nov
 * 2026). Kept out of the public list for the reason cli.ts gives beside ENV.
 */
export function uploadRetryPauseMs(attempt: number): number {
  const asked = Number(process.env.OPENGAME_TEST_RETRY_PAUSE_MS);
  const first = Number.isInteger(asked) && asked > 0 ? Math.min(asked, 1000) : 1000;
  return Math.min(8 * first, first * 2 ** (attempt - 1));
}

/** One PUT that did not land. The deploy asks for a fresh URL and tries again, and
 * only the last one reaches the person, so the cause travels with it. */
export class UploadInterrupted extends CliError {
  constructor(readonly cause: string) {
    super("upload_interrupted", `The upload did not finish: ${cause}. Run opengame deploy again to resume the same operation.`, 5, { next: "opengame deploy" });
  }
}
