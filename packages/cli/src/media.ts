import { createReadStream } from "node:fs";
import { open, stat, type FileHandle } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { EXIT, type RepairFinding } from "@opengame/protocol";
import { galleryRoutes, type EditRequest, type FeaturableRecording, type GalleryItem, type PageMedia, type ReserveResponse } from "@opengame/protocol/gallery";
import { GALLERY, LIMITS } from "@opengame/shared";
import { FRAME_SAFE_CODES, checkMedia, clock, formatList, megabytes, specLine, type GallerySlot, type GalleryProblem, type MediaFacts, type ReviewCode } from "@opengame/shared/gallery";
import { FORMAT_MIME, gallerySlotFor, measureMedia } from "@opengame/shared/gallery-measure";
import { activeToken } from "./credentials";
import { linkedGameId } from "./games";
import { Api, ApiError, UploadInterrupted, uploadRetryPauseMs } from "./http";
import { CliError, Output, agentMode, terminalText } from "./output";
import { loadManifest } from "./files";
import { confirm } from "./prompt";

/**
 * Game page media from the command line: `opengame media`, and the machinery `opengame
 * banner` and `opengame share-image` share with it (banner.ts, share-image.ts).
 *
 * Everything here is a client of the one route tree the Page tab uses (galleryRoutes in
 * packages/protocol/src/gallery.ts), and every number and sentence about the spec comes from
 * packages/shared/src/gallery.ts. A file is measured on this machine with the parser the
 * browser uses (gallery-measure.ts) before anything is sent, so a file outside the spec costs
 * nothing: no upload, no check, no place in the day's count.
 *
 * Exits, as the plan sets them for --wait: 0 live, 3 refused (with the code, the message and
 * the fix), 75 still checking when the wait ended. A file stopped here before upload exits 1,
 * as a game a check refused does: the file needs a change.
 */

type Flags = Record<string, string | boolean>;
type Words = { title?: string; description?: string; trailer?: boolean; mainTrailer?: boolean };

/** The plan's exits: a review still running when --wait gave up (protocol EXIT, EX_TEMPFAIL),
 * and a review that refused the file, which shares 3 with sign-in and is told apart by its
 * `review.` code (cli.ts EXIT_CODES says so to every agent). */
const EXIT_STILL_CHECKING = EXIT.stillChecking;
const EXIT_REFUSED = EXIT.auth;

export interface Target { api: Api; token: string; game: string }

/** Signed in, and which game: --game, or the folder's link. */
export async function mediaTarget(root: string, flags: Flags, usage: string): Promise<Target> {
  const api = new Api();
  const active = await activeToken(api.origin, Boolean(flags["token-stdin"]));
  if (!active) { await api.close(); throw new CliError("not_signed_in", "Run opengame login, or supply OPENGAME_TOKEN.", 3, { next: "opengame login" }); }
  api.tokenSource = active.source;
  try {
    const game = typeof flags.game === "string" ? flags.game : await linkedGameId(api, active.token, root);
    if (!game) throw new CliError("not_linked", `Run this in a linked folder, or name the game with ${usage} --game <id>.`, EXIT.input, { next: "opengame games" });
    return { api, token: active.token, game: game.toLowerCase() };
  } catch (error) { await api.close(); throw error; }
}

/* ------------------------------------------------------------------ reading files */

export interface Prepared { path: string; name: string; slot: GallerySlot; facts: MediaFacts; problem: GalleryProblem | null }

/** A file on this machine, opened for reading, with a sentence for each way it cannot be. */
async function openFile(path: string): Promise<{ handle: FileHandle; size: number }> {
  const name = basename(path);
  try {
    const info = await stat(path);
    if (info.isDirectory()) throw new CliError("media_file", `${terminalText(name)} is a folder. Name the image or video file in it.`, EXIT.input);
    if (!info.isFile()) throw new CliError("media_file", `${terminalText(name)} is not a file. Name an image or a video.`, EXIT.input);
    return { handle: await open(path, "r"), size: info.size };
  } catch (error) {
    if (error instanceof CliError) throw error;
    const code = (error as NodeJS.ErrnoException)?.code;
    throw new CliError("media_file", code === "ENOENT" ? `There is no file at ${terminalText(path)}. Check the name and the folder.`
      : `${terminalText(name)} could not be read (${code ?? "unknown"}). Check its permissions.`, EXIT.input);
  }
}

/**
 * Measure a file and hold it to the spec for `slot` (or, when none is named, the gallery
 * slot its format fills). Reads one or two windows of the file, never the whole of it.
 */
export async function prepareFile(path: string, slot?: GallerySlot): Promise<Prepared> {
  const { handle, size } = await openFile(path);
  try {
    const facts = await measureMedia(async (offset, length) => {
      const buffer = new Uint8Array(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return buffer.subarray(0, bytesRead);
    }, size);
    const chosen = slot ?? gallerySlotFor(facts.format);
    return { path, name: basename(path), slot: chosen, facts, problem: checkMedia(chosen, facts) };
  } finally { await handle.close(); }
}

/** The file's SHA-256, streamed: a 100 MB video is hashed in about a tenth of a second and never held whole. */
export function sha256File(path: string): Promise<string> {
  return new Promise((done, fail) => {
    const hash = createHash("sha256");
    createReadStream(path).on("data", chunk => hash.update(chunk)).on("error", fail).on("end", () => done(hash.digest("hex")));
  });
}

/** "1920×1080, 60 fps, 0:58, 86.3 MB", or "2560×1440 PNG, 6.1 MB": the facts as the design prints them. */
export function factsLine(facts: MediaFacts): string {
  const size = facts.width && facts.height ? `${facts.width}×${facts.height}` : "size unknown";
  if (facts.durationMs !== undefined) {
    const fps = facts.fps ? `${Math.round(facts.fps * 100) / 100} fps` : "frame rate unknown";
    return `${size}, ${fps}, ${facts.durationMs ? clock(facts.durationMs) : "length unknown"}, ${megabytes(facts.bytes)}`;
  }
  return `${size} ${formatList([facts.format]) || "file"}, ${megabytes(facts.bytes)}`;
}

/** A file outside the spec, as the check command's finding: grouped under its name, Blocker and Fix. */
function finding(prepared: Prepared): RepairFinding {
  const problem = prepared.problem!;
  /* `verify` repeats the fix, so the block ends on the fix and no "Then run" line is added
     under it: the command's own Try line names what to run next. */
  return { release: null, check: "media-spec", checkVersion: "gallery@1", state: "failed", certainty: "certain", fault: "game",
    evidence: { observed: problem.message, file: prepared.name }, fix: problem.fix, verify: problem.fix, retry: "after-fix" };
}

/**
 * A problem with one file, as the error a command ends on. In a terminal the code and the fix
 * sit under the sentence, as the design's refusal does; an agent gets `code`, `message` and
 * `fix` as fields, with the fix as `next` too.
 */
export function mediaError(output: Output, problem: { code: string; message: string; fix: string }, exit: number,
  details: { command: string; mediaId?: string; url?: string; emailed?: boolean; retry?: RepairFinding["retry"]; retryAfterSeconds?: number }): CliError {
  const emailed = details.emailed ? FRAME_SAFE_CODES.has(problem.code as ReviewCode)
    ? "\n  We emailed you the frame we judged by. If we got this wrong, reply to that email."
    : "\n  We emailed you the reason. If we got this wrong, reply to that email." : "";
  const message = output.json ? problem.message : `${problem.message}\n  Code: ${problem.code}\n  Fix: ${problem.fix}${emailed}`;
  return new CliError(problem.code, message, exit, { next: problem.fix, retry: details.retry ?? "after-fix",
    ...(details.retryAfterSeconds !== undefined ? { retryAfterSeconds: details.retryAfterSeconds } : {}),
    details: { command: details.command, fix: problem.fix, ...(details.mediaId ? { mediaId: details.mediaId } : {}), ...(details.url ? { url: details.url } : {}) } });
}

/* ------------------------------------------------------------------ talking to the API */

const invalid = () => new CliError("invalid_response", "The game's page media could not be read. Try again.", 5);

function isItem(value: unknown): value is GalleryItem {
  return !!value && typeof value === "object" && typeof (value as GalleryItem).id === "string" && typeof (value as GalleryItem).state === "string";
}
/** An item from a route that answers `{ item }`, or the item itself. */
function readItem(raw: Record<string, unknown>): GalleryItem {
  const item = isItem(raw.item) ? raw.item : isItem(raw) ? raw : null;
  if (!item) throw invalid();
  return item;
}
function readPage(raw: Record<string, unknown>): PageMedia {
  const page = raw as unknown as PageMedia;
  if (!page.game || typeof page.game.publicId !== "string" || !Array.isArray(page.items) || !page.banner || !page.share || !page.caps) throw invalid();
  return page;
}

/** Where a person sees and changes all of this. */
export const pageTab = (api: Api, publicId: string) => `${api.origin}/settings/games/${encodeURIComponent(publicId)}?tab=page`;

/**
 * A refusal from a media route, in the spec's words when the server sent them (`code` and
 * `fix` beside the platform's own fields), otherwise as the client's ApiError says it.
 */
export function mediaRefusal(error: unknown, output: Output, command: string, url: string): unknown {
  if (!(error instanceof ApiError)) return error;
  /* A server from before these routes answers the API's catch-all 404, which the client
     names as the whole API being absent. It is only these routes, and the website has them. */
  if (error.code === "api_unavailable") return new CliError("media_unavailable", `This OpenGame server cannot change game page media from the CLI yet. Use the Page tab: ${url}`, 5, { retry: "after-fix" });
  if (error.reason === "game_not_found") return new CliError("game_not_found", "This game is not available to your account or token. Run opengame games to see available games.", 3, { next: "opengame games" });
  const code = typeof error.data.code === "string" ? error.data.code : null;
  const fix = typeof error.data.fix === "string" ? terminalText(error.data.fix) : null;
  /* The routes' own refusals with a dotted code and no fix (recording.too_long): keep the code. */
  if ((!code || !fix) && /^[a-z_]+\.[a-z_0-9]+$/.test(error.reason)) return new CliError(error.reason, error.message, error.exitCode, { ...(error.retry ? { retry: error.retry } : {}), details: { command, url } });
  if (!code || !fix || !/^[a-z_]+\.[a-z_0-9]+$/.test(code)) return error;
  return mediaError(output, { code, message: error.message, fix }, error.exitCode,
    { command, url, ...(error.retry ? { retry: error.retry } : {}), ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}) });
}

export async function readPageMedia(target: Target): Promise<PageMedia> {
  return readPage(await target.api.json(galleryRoutes.page(target.game), { token: target.token }));
}

/** The page, with a refusal worded as the media routes word theirs. */
export function pageFor(target: Target, output: Output, command: string): Promise<PageMedia> {
  return readPageMedia(target).catch(error => { throw mediaRefusal(error, output, command, pageTab(target.api, target.game)); });
}

const ORDINAL = new Intl.PluralRules("en", { type: "ordinal" });
const SUFFIX: Record<string, string> = { one: "st", two: "nd", few: "rd", other: "th" };
export const ordinal = (n: number) => `${n}${SUFFIX[ORDINAL.select(n)]}`;
export const shortId = (id: string) => id.slice(0, 8);
const waiting = (flags: Flags) => Boolean(flags.wait) || flags.timeout !== undefined;
/** A stage starting. Plain output prints only the finished line (Output.finished), since a log
 * that reads "Reading trailer.mp4" and then "Read trailer.mp4: ..." says one thing twice. */
export function begin(output: Output, stage: string, message: string) {
  if (output.style !== "plain") output.emit({ type: "progress", stage, message });
}

/* ------------------------------------------------------------------ uploading */

type SignedPart = { part: number; url: string };
interface Plan { item: GalleryItem; partBytes: number; partCount: number; urls: Map<number, string>; etags: Map<number, string>; known: boolean; resumed: boolean }

const CLOUD = LIMITS.play.recording.cloud;

/** A run before this one that stopped part-way left this file's item uploading on the page. */
function unfinishedUpload(page: PageMedia | null, prepared: Prepared, sha256: string): GalleryItem | null {
  if (!page) return null;
  return [...page.items, page.banner.own, page.share.own].find(entry => entry?.state === "uploading" && entry.sha256 === sha256 && entry.slot === prepared.slot) ?? null;
}

function signedParts(value: unknown): SignedPart[] {
  if (!Array.isArray(value) || !value.every(row => Number.isInteger(row?.part) && typeof row?.url === "string")) throw invalid();
  return value as SignedPart[];
}

/** Reserve the file's place: the server checks the facts, counts it, and signs the first batch of part URLs. */
async function reserve(target: Target, prepared: Prepared, sha256: string, words: Words): Promise<Plan> {
  const reserved = await target.api.json(galleryRoutes.uploads(target.game), { token: target.token, method: "POST", body: {
    slot: prepared.slot, ...(words.trailer || words.mainTrailer ? { trailer: true } : {}), ...(words.mainTrailer ? { mainTrailer: true } : {}), mime: FORMAT_MIME[prepared.facts.format] ?? "application/octet-stream", sha256,
    facts: prepared.facts, fileName: prepared.name, ...(words.title ? { title: words.title } : {}), ...(words.description ? { description: words.description } : {}) } }) as unknown as ReserveResponse;
  if (!isItem(reserved?.item)) throw invalid();
  const upload = reserved.item.state === "uploading" ? reserved.upload : null;
  const urls = new Map(upload?.parts ? signedParts(upload.parts).map(({ part, url }) => [part, url]) : []);
  return { item: reserved.item, partBytes: upload?.partBytes ?? 0, partCount: upload?.partCount ?? 0, urls, etags: new Map(), known: Boolean(reserved.known), resumed: false };
}

/**
 * Pick up an unfinished upload where it stopped: the parts route lists what storage already
 * holds, and only the rest is sent. The part size is the one the server cuts every media
 * upload into (play.recording.cloud.partBytes, store.ts mediaPartPlan).
 */
async function resume(target: Target, item: GalleryItem, bytes: number): Promise<Plan> {
  const answer = await target.api.json(galleryRoutes.parts(target.game, item.id), { token: target.token });
  if (!Array.isArray(answer.uploaded)) throw invalid();
  const etags = new Map((answer.uploaded as { part: number; etag: string }[]).map(({ part, etag }) => [part, etag]));
  return { item, partBytes: CLOUD.partBytes, partCount: Math.ceil(bytes / CLOUD.partBytes), urls: new Map(), etags, known: false, resumed: etags.size > 0 };
}

/**
 * Send one prepared file: reserve its place, send its parts in parallel lanes, and confirm.
 *
 * A run that stopped part-way (a dropped connection, a closed laptop) leaves the item
 * uploading, and the next run of the same command finds it on the page by the file's SHA-256
 * and sends only the parts storage does not hold, the way a recording picks up. If that
 * upload has gone (finished, or cleared), the file is reserved afresh. Within one run a part
 * that fails is signed again and resent, up to deploy.uploadAttemptsMax times.
 */
export async function sendFile(target: Target, prepared: Prepared, sha256: string, words: Words, output: Output, label: string,
  page: PageMedia | null = null): Promise<{ item: GalleryItem; known: boolean; sentMs: number | null; resumed: boolean }> {
  const unfinished = unfinishedUpload(page, prepared, sha256);
  if (unfinished) {
    try { return await sendParts(target, prepared, await resume(target, unfinished, prepared.facts.bytes), output, label); }
    catch (error) {
      /* Gone since the page was read: finished by another run, or cleared by a newer one. */
      if (!(error instanceof ApiError && ["media_review_finished", "media_upload_incomplete", "media_not_found"].includes(error.reason))) throw error;
    }
  }
  return sendParts(target, prepared, await reserve(target, prepared, sha256, words), output, label);
}

async function sendParts(target: Target, prepared: Prepared, plan: Plan, output: Output, label: string) {
  if (plan.item.state !== "uploading") return { item: plan.item, known: plan.known, sentMs: null, resumed: false };
  const { partBytes, partCount, urls, etags } = plan;
  if (!(Number.isInteger(partBytes) && partBytes > 0 && Number.isInteger(partCount) && partCount === Math.ceil(prepared.facts.bytes / partBytes))) throw invalid();
  const id = plan.item.id;
  const started = performance.now();
  const { handle } = await openFile(prepared.path);
  try {
    /* URLs a request's worth at a time (the route signs at most play.recording.cloud.partsPerRequestMax),
       for the parts next in line that have none, so a lane never waits on a request per part. */
    const signing = new Map<number, Promise<void>>();
    const sign = (part: number): Promise<void> => {
      const pending = signing.get(part);
      if (pending) return pending;
      const count = Math.min(CLOUD.partsPerRequestMax, partCount - part + 1);
      const batch = Array.from({ length: count }, (_, index) => part + index).filter(n => n === part || !signing.has(n));
      const job = target.api.json(galleryRoutes.parts(target.game, id), { token: target.token, method: "POST", body: { from: part, count } })
        .then(answer => { for (const row of signedParts(answer.parts)) urls.set(row.part, row.url); })
        .finally(() => { for (const n of batch) signing.delete(n); });
      for (const n of batch) signing.set(n, job);
      return job;
    };
    const size = (part: number) => Math.min(partBytes, prepared.facts.bytes - (part - 1) * partBytes);
    const queue = Array.from({ length: partCount }, (_, index) => index + 1).filter(part => !etags.has(part));
    const inFlight = new Map<number, number>();
    let landed = [...etags.keys()].reduce((sum, part) => sum + size(part), 0);
    let shown = -1, shownAt = 0;
    const total = prepared.facts.bytes;
    const report = () => {
      const sent = Math.min(total, landed + [...inFlight.values()].reduce((sum, value) => sum + value, 0));
      const percent = Math.floor(sent / total * 100), now = Date.now();
      if (output.json ? percent === shown || percent % 10 !== 0 : percent === shown && now - shownAt < 1000) return;
      shown = percent; shownAt = now;
      output.emit({ type: "progress", stage: "upload", message: `Sending ${label}`, bytes: sent, total });
    };
    report();
    const lanes = Math.min(LIMITS.platform.deploy.multipart.concurrency, Math.max(1, queue.length));
    const tries = LIMITS.platform.deploy.uploadAttemptsMax;
    let next = 0, failed = false;
    const sendPart = async (part: number) => {
      const bytes = new Uint8Array(size(part));
      const { bytesRead } = await handle.read(bytes, 0, bytes.byteLength, (part - 1) * partBytes);
      if (bytesRead !== bytes.byteLength) throw new CliError("media_file", `${terminalText(prepared.name)} changed while it was being sent. Add it again.`, EXIT.input);
      for (let attempt = 1; ; attempt++) {
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        if (!urls.has(part)) await sign(part);
        const url = urls.get(part);
        if (!url) throw invalid();
        try {
          // react-doctor-disable-next-line react-doctor/async-await-in-loop
          const etag = await target.api.uploadPart({ url, headers: { "content-length": String(bytes.byteLength) } }, bytes, sent => { inFlight.set(part, sent); report(); }, lanes);
          /* The server joins the parts storage lists, so an ETag is a courtesy, not a proof. */
          etags.set(part, etag ?? "");
          inFlight.delete(part);
          landed += bytes.byteLength;
          report();
          return;
        } catch (error) {
          inFlight.delete(part);
          urls.delete(part);
          if (!(error instanceof UploadInterrupted) || attempt >= tries) throw error;
          // react-doctor-disable-next-line react-doctor/async-await-in-loop
          await sleep(uploadRetryPauseMs(attempt));
        }
      }
    };
    const worker = async () => {
      while (!failed && next < queue.length) {
        try { await sendPart(queue[next++]!); } catch (error) { failed = true; throw error; }
      }
    };
    const settled = await Promise.allSettled(Array.from({ length: lanes }, worker));
    const rejected = settled.find(result => result.status === "rejected") as PromiseRejectedResult | undefined;
    if (rejected) {
      if (rejected.reason instanceof UploadInterrupted) {
        throw new CliError("upload_interrupted", `${terminalText(prepared.name)} did not finish sending; the last time ${rejected.reason.cause}. The parts already sent are kept: run the same command again to send the rest.`, 5, { retry: "later" });
      }
      throw rejected.reason;
    }
    const parts = [...etags].map(([part, etag]) => ({ part, etag })).sort((a, b) => a.part - b.part);
    const done = readItem(await target.api.json(galleryRoutes.complete(target.game, id), { token: target.token, method: "POST", body: { parts } }));
    return { item: done, known: plan.known, sentMs: performance.now() - started, resumed: plan.resumed };
  } finally { await handle.close(); }
}

/** How long a check usually takes, as the tile says it. */
const checkingWords = (slot: GallerySlot) => slot === "video" ? "Checking, about a minute" : "Checking, about 15 seconds";

/**
 * Long-poll an item until it is decided or `timeoutMs` passes, then print the review's stages
 * with the times the server measured. The route holds each request up to a minute (?wait=60),
 * so a ninety-second video check is two requests, not ninety.
 */
export async function waitForVerdict(target: Target, item: GalleryItem, timeoutMs: number, output: Output): Promise<GalleryItem> {
  const deadline = Date.now() + timeoutMs;
  const started = performance.now();
  const slot = item.slot;
  begin(output, "review", checkingWords(slot));
  let current = item;
  while ((current.state === "checking" || current.state === "uploading") && Date.now() < deadline) {
    const wait = Math.max(1, Math.min(60, Math.ceil((deadline - Date.now()) / 1000)));
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    current = readItem(await target.api.json(`${galleryRoutes.item(target.game, current.id)}?wait=${wait}`, { token: target.token, timeoutMs: (wait + 15) * 1000 }));
  }
  if (current.state === "checking" || current.state === "uploading") return current;
  const checks = current.checks;
  const thing = slot === "banner" ? "the banner" : slot === "share_image" ? "the share image" : null;
  if (thing || !checks) {
    const ms = checks ? (checks.file ?? 0) + (checks.encode ?? 0) + (checks.content ?? 0) : performance.now() - started;
    output.finished("review", `Checked ${thing ?? "the file"}`, ms);
  } else {
    output.finished("review-file", "Checked the file", checks.file);
    if (slot === "video") output.finished("review-encode", "Encoded 1080p and 720p, the hover loop and the poster", checks.encode);
    output.finished("review-content", slot === "video" ? "Checked what it shows and how it sounds" : "Checked what it shows", checks.content);
  }
  return current;
}

/** --timeout, in seconds, with --wait's own default and ceiling. */
export function waitTimeoutMs(flags: Flags): number {
  const most = LIMITS.platform.operations.watchTimeoutMs;
  if (flags.timeout === undefined) return most;
  const seconds = Number(flags.timeout);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new CliError("invalid_flag", `Give --timeout as a number of seconds, up to ${most / 1000}.`, EXIT.input);
  return Math.min(most, seconds * 1000);
}

/** The error for an item the review refused (exit 3) or could not check (exit 5); null for any other state. */
export function verdictError(item: GalleryItem, output: Output, command: string, url: string): unknown {
  if (item.state === "refused" && item.refusal) {
    const { code, message, fix } = item.refusal;
    return mediaError(output, { code, message: terminalText(message), fix: terminalText(fix) }, EXIT_REFUSED, { command, mediaId: item.id, url, emailed: true });
  }
  if (item.state === "unavailable") {
    const refusal = item.refusal;
    return mediaError(output, { code: refusal?.code ?? "review.unavailable", message: terminalText(refusal?.message ?? "We could not check this file in time."),
      fix: terminalText(refusal?.fix ?? "Nothing was wrong with it as far as we know. Try again and it is checked again.") }, 5, { command, mediaId: item.id, url, retry: "later" });
  }
  return null;
}

/**
 * The end of a wait: the item if it went live, otherwise the error the command exits on.
 * Refused exits 3 with the code, message and fix; still checking exits 75.
 */
export function verdictOrThrow(item: GalleryItem, output: Output, command: string, url: string, waitedMs: number): GalleryItem {
  if (item.state === "live") return item;
  const failed = verdictError(item, output, command, url);
  if (failed) throw failed;
  const minutes = Math.round(waitedMs / 60_000);
  throw new CliError("media_checking", `Still checking after ${minutes >= 1 ? `${minutes} minute${minutes === 1 ? "" : "s"}` : `${Math.max(1, Math.round(waitedMs / 1000))} seconds`}. The check carries on without you. Run opengame media list to see where it is.`,
    EXIT_STILL_CHECKING, { retry: "later", next: "opengame media list", details: { command, mediaId: item.id, url } });
}

/* ------------------------------------------------------------------ media spec and check */

/** The rows `opengame media spec` prints, words from gallery.ts and numbers from limits.json. */
function specRows(lines: Partial<Record<GallerySlot, string>>): [string, string][] {
  const v = GALLERY.video, i = GALLERY.image, h = GALLERY.hover, t = GALLERY.text, r = GALLERY.recording;
  const trim = Math.round(GALLERY.banner.cardTrimFraction * 1000) / 10;
  return [
    ["Banner", `${lines.banner ?? specLine("banner")} Keep the title in the safe area: the share card trims ${trim}% top and bottom.`],
    ["Share image", `${lines.share_image ?? specLine("share_image")} Built from the banner when you have none.`],
    ["Gallery", `Up to ${v.max} videos and ${i.max} images, in your order, after the banner.`],
    ["Images", lines.image ?? specLine("image")],
    ["Videos", `${lines.video ?? specLine("video")} Sound optional.`],
    ["Recordings", `Your own clips of this game, recorded at ${r.shortEdgeMin}p or more, up to ${r.secondsMax} seconds.`],
    ["Hover preview", `${h.secondsMin} to ${h.secondsMax} seconds of any gallery video. We pick the busiest stretch until you do.`],
    ["Words", `A title up to ${t.titleMax} characters, a description up to ${t.descriptionMax}. Both optional.`],
  ];
}

/** A two-column row, the description wrapped under itself to the terminal's width. */
function tableRow(label: string, text: string, width: number): string[] {
  const lead = width + 4;
  const room = process.stdout.isTTY && process.stdout.columns ? Math.max(30, process.stdout.columns - 1 - lead) : Infinity;
  const rows: string[] = [];
  let row = "";
  for (const word of text.split(" ")) {
    if (row && row.length + 1 + word.length > room) { rows.push(row); row = word; } else row = row ? `${row} ${word}` : word;
  }
  if (row) rows.push(row);
  return rows.map((line, index) => `${index ? " ".repeat(lead) : `  ${label.padEnd(width)}  `}${line}`);
}

/**
 * The spec as the server's route publishes it, from this CLI's own copy, for a server from
 * before the route. Named part by part: the rest of `gallery` (the review's holds and
 * batches, the encode ladder, the daily caps) is the platform's and stays off npm
 * (limits-allowlist.json).
 */
function publicSpec() {
  const { aspect, banner, shareImage, image, video, recording, hover, text } = GALLERY;
  return { aspect, banner, shareImage, image, video, recording, hover, text };
}

function dailyLine(daily: PageMedia["daily"] | undefined): string | null {
  if (!daily) return null;
  const at = new Date(daily.resetsAt);
  const time = Number.isNaN(at.getTime()) ? "midnight UTC" : `${String(at.getUTCHours()).padStart(2, "0")}:${String(at.getUTCMinutes()).padStart(2, "0")} UTC`;
  return `Checks today: ${daily.videos.used} of ${daily.videos.max} videos and ${daily.images.used} of ${daily.images.max} images, across your games. More from ${time}.`;
}

async function specCommand(flags: Flags, output: Output) {
  const api = new Api();
  try {
    /* A token is optional here: the route answers anybody, and with one it adds the day's
       checks. A server from before the route still has the rules, in this CLI's own copy. */
    const active = await activeToken(api.origin, Boolean(flags["token-stdin"])).catch(() => null);
    if (active) api.tokenSource = active.source;
    let served: Record<string, unknown> | null = null;
    try { served = await api.json(galleryRoutes.spec(), { token: active?.token }); }
    catch (error) { if (!(error instanceof ApiError && (error.code === "api_unavailable" || error.status === 401 || error.status === 403))) throw error; }
    const lines = (served?.lines && typeof served.lines === "object" ? served.lines : {}) as Partial<Record<GallerySlot, string>>;
    const daily = served?.daily as PageMedia["daily"] | undefined;
    const rows = specRows(lines);
    const width = Math.max(...rows.map(([label]) => label.length));
    const local = { banner: specLine("banner"), share_image: specLine("share_image"), image: specLine("image"), video: specLine("video") };
    const today = dailyLine(daily);
    output.emit({ type: "result", command: "media spec", data: {
      gallery: served?.gallery ?? publicSpec(), lines: { ...local, ...lines }, ...(daily ? { daily } : {}), source: served ? "server" : "cli",
      message: [output.style === "rich" ? "\x1b[1mGame page media\x1b[0m" : "Game page media", ...rows.flatMap(([label, text]) => tableRow(label, text, width)), "",
        ...(today ? [today] : []), "Run opengame media check <files> first. It reads them here; nothing is sent or counted."].join("\n") } });
  } finally { await api.close(); }
}

const SLOT_FLAG: Record<string, GallerySlot> = { banner: "banner", "share-image": "share_image", image: "image", video: "video" };

/** A file name as a shell argument: bare when it is safe, quoted otherwise. */
const quoteArg = (name: string) => /^[\w./@:+-]+$/.test(name) ? name : `"${name.replace(/(["\\$`])/g, "\\$1")}"`;

async function checkCommand(files: string[], flags: Flags, output: Output) {
  if (!files.length) throw new CliError("arguments", "Name the files to check, as in opengame media check trailer.mp4 shots/*.png.", EXIT.input, { next: "opengame media check <files>" });
  const as = typeof flags.as === "string" ? SLOT_FLAG[flags.as] : undefined;
  if (flags.as !== undefined && !as) throw new CliError("invalid_flag", "Use --as banner, share-image, image or video.", EXIT.input);
  const started = performance.now();
  const what = files.length === 1 ? terminalText(basename(files[0]!)) : `${files.length} files`;
  begin(output, "read", `Reading ${what}`);
  const prepared = await Promise.all(files.map(file => prepareFile(resolve(file), as)));
  output.finished("read", `Read ${what}`, performance.now() - started);
  const ok = prepared.filter(file => !file.problem), blocked = prepared.filter(file => file.problem);
  const rows = prepared.map(file => ({ file: file.path, name: file.name, slot: file.slot, facts: file.facts, problem: file.problem }));
  for (const file of ok) output.emit({ type: "notice", code: "media_meets_spec", paths: [file.path], message: `${terminalText(file.name)}: ${factsLine(file.facts)}. It meets the spec.` });
  /* The next command for the first file that passed, in the command that takes its slot. */
  const first = ok[0];
  const add = first ? `opengame ${first.slot === "banner" ? "banner set" : first.slot === "share_image" ? "share-image set" : "media add"} ${quoteArg(first.name)}` : undefined;
  if (!blocked.length) {
    output.emit({ type: "result", command: "media check", data: { ok: true, files: rows, next: add ?? null,
      message: `Nothing was uploaded and nothing was counted.${add ? ` Next: ${add}` : ""}` } });
    return;
  }
  for (const file of blocked) output.emit({ type: "finding", finding: finding(file) });
  const lead = prepared.length === 1 ? "This file is" : `${blocked.length} of ${prepared.length} files ${blocked.length === 1 ? "is" : "are"}`;
  throw new CliError("media_outside_spec", `${lead} outside the spec. Nothing was uploaded and nothing was counted.`, EXIT.check, add ? { next: add } : {});
}

/* ------------------------------------------------------------------ media add */

/** The words a person reads for an item: its title, or what it is. */
export const itemName = (item: Pick<GalleryItem, "title" | "slot" | "trailer">) =>
  item.title ? terminalText(item.title) : item.slot === "video" ? (item.trailer ? "Your trailer" : "Your video") : item.slot === "banner" ? "Your banner" : item.slot === "share_image" ? "Your share image" : "Your image";

/** --title, --description, --trailer and --main-trailer, held to the spec's lengths before anything is sent. */
function wordsFrom(flags: Flags): Words {
  const title = typeof flags.title === "string" ? flags.title.trim() : undefined;
  const description = typeof flags.description === "string" ? flags.description.trim() : undefined;
  const t = GALLERY.text;
  if (title !== undefined && ([...title].length < t.titleMin || [...title].length > t.titleMax)) throw new CliError("invalid_flag", `Give --title ${t.titleMin} to ${t.titleMax} characters.`, EXIT.input);
  if (description !== undefined && ([...description].length < t.descriptionMin || [...description].length > t.descriptionMax)) throw new CliError("invalid_flag", `Give --description ${t.descriptionMin} to ${t.descriptionMax} characters.`, EXIT.input);
  return { ...(title ? { title } : {}), ...(description ? { description } : {}), ...(flags.trailer ? { trailer: true } : {}),
    ...(flags["main-trailer"] ? { mainTrailer: true } : {}) };
}

/**
 * Read, reserve, send, and with --wait follow the check: the one path `media add`,
 * `banner set` and `share-image set` all take. Returns the item and the page as read first.
 */
export async function addFile(target: Target, file: string, slot: GallerySlot | undefined, flags: Flags, output: Output, command: string) {
  const path = resolve(file);
  const name = basename(path);
  const said = wordsFrom(flags);
  if ((said.trailer || said.mainTrailer) && slot && slot !== "video") throw new CliError("invalid_flag", "--trailer and --main-trailer label a video. Leave them off for an image.", EXIT.input);
  const readStarted = performance.now();
  begin(output, "read", `Reading ${terminalText(name)}`);
  /* The page is read while the file is measured and hashed: it names the game and the
     gallery's counts for the lines below, and costs no time the hashing was not taking. */
  const pageRead = pageFor(target, output, command);
  pageRead.catch(() => {});
  const prepared = await prepareFile(path, slot);
  if (prepared.problem) {
    const page = await pageRead.catch(() => null);
    throw mediaError(output, prepared.problem, EXIT.check, { command, url: pageTab(target.api, page?.game.publicId ?? target.game) });
  }
  if ((said.trailer || said.mainTrailer) && prepared.slot !== "video") throw new CliError("invalid_flag", "--trailer and --main-trailer label a video. Leave them off for an image.", EXIT.input);
  const [sha256, page] = await Promise.all([sha256File(path), pageRead]);
  const settings = pageTab(target.api, page.game.publicId);
  output.finished("read", `Read ${terminalText(name)}: ${factsLine(prepared.facts)}`, performance.now() - readStarted);

  const label = megabytes(prepared.facts.bytes);
  const gallery = prepared.slot === "video" || prepared.slot === "image";
  const reserveStarted = performance.now();
  if (gallery) begin(output, "reserve", `Reserving a place in the ${terminalText(page.game.title)} gallery`);
  let sent: Awaited<ReturnType<typeof sendFile>>;
  try {
    sent = await sendFile(target, prepared, sha256, said, output, label, page);
  } catch (error) { throw mediaRefusal(error, output, command, settings); }
  if (gallery) {
    const caps = prepared.slot === "video" ? page.caps.videos : page.caps.images;
    const held = page.items.some(item => item.id === sent.item.id) ? caps.held : caps.held + 1;
    output.finished("reserve", `Reserved a place in the ${terminalText(page.game.title)} gallery, ${held} of ${caps.max} ${prepared.slot === "video" ? "videos" : "images"}`, performance.now() - reserveStarted);
  }
  if (sent.sentMs !== null) output.finished("upload", `Sent ${label}${sent.resumed ? ", picking up where the last run stopped" : ""}`, sent.sentMs);
  else if (sent.known) output.finished("upload", "Approved before, so it goes straight through", null);

  if (!waiting(flags)) return { item: sent.item, page, settings, waited: false };
  const timeout = waitTimeoutMs(flags);
  const waitStarted = Date.now();
  const decided = await waitForVerdict(target, sent.item, timeout, output);
  return { item: verdictOrThrow(decided, output, command, settings, Date.now() - waitStarted), page, settings, waited: true };
}

/** "Hover preview: our pick, 0:21 to 0:26. Change it with opengame media edit 7f3c2a91 --hover 30-35." */
function hoverLine(item: GalleryItem): string | null {
  if (item.slot !== "video" || !item.hover) return null;
  const { fromMs, toMs, ourPick } = item.hover;
  /* An example window that is not the one already chosen, inside the video, a length the spec allows. */
  const length = GALLERY.hover.secondsMax - 1;
  const total = Math.floor((item.durationMs ?? toMs + length * 1000) / 1000);
  const start = Math.max(0, Math.min(Math.round(toMs / 1000) + 4, total - length));
  return `Hover preview: ${ourPick ? "our pick, " : ""}${clock(fromMs)} to ${clock(toMs)}. Change it with opengame media edit ${shortId(item.id)} --hover ${start}-${start + length}.`;
}

/** The sentence an item that went live ends a command on. */
export function liveMessage(item: GalleryItem, page: PageMedia): string {
  const strip = item.stripNumber ? `, ${ordinal(item.stripNumber)} in the strip` : "";
  return [`${itemName(item)} is live on your ${terminalText(page.game.title)} page${strip}.`, hoverLine(item), page.game.url].filter(Boolean).join("\n");
}

/** The sentence for an item sent and not waited for. */
function checkingMessage(item: GalleryItem, settings: string): string {
  const joins = item.joinsAt ? `, and if it passes it shows ${ordinal(item.joinsAt)} in the strip` : "";
  return `${itemName(item)} is in. We are checking it now, which takes about ${item.slot === "video" ? "a minute" : "15 seconds"}${joins}.\n`
    + `See it with opengame media list, or add --wait to stay until it is decided.\n${settings}`;
}

async function addCommand(root: string, files: string[], flags: Flags, output: Output) {
  if (files.length !== 1) {
    throw new CliError("arguments", files.length ? "Add one file at a time, or list them in opengame.json's page block and run opengame media sync." : "Name the file to add, as in opengame media add trailer.mp4 --wait.",
      EXIT.input, { next: files.length ? "opengame media sync" : "opengame media add <file> --wait" });
  }
  const target = await mediaTarget(root, flags, "opengame media add");
  try {
    const { item, page, settings } = await addFile(target, files[0]!, undefined, flags, output, "media add");
    const live = item.state === "live";
    output.emit({ type: "result", command: "media add", data: { mediaId: item.id, state: item.state, item, url: live ? page.game.url : settings,
      next: live ? null : "opengame media list", message: live ? liveMessage(item, page) : checkingMessage(item, settings) } });
  } finally { await target.api.close(); }
}

/* ------------------------------------------------------------------ add-recording */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function addRecordingCommand(root: string, clip: string | undefined, flags: Flags, output: Output) {
  const target = await mediaTarget(root, flags, "opengame media add-recording");
  try {
    const page = await pageFor(target, output, "media add-recording");
    const settings = pageTab(target.api, page.game.publicId);
    const listed = async () => {
      let raw: Record<string, unknown>;
      try { raw = await target.api.json(galleryRoutes.recordings(target.game), { token: target.token }); }
      catch (error) { throw mediaRefusal(error, output, "media add-recording", settings); }
      if (!Array.isArray(raw.recordings)) throw invalid();
      return raw.recordings as FeaturableRecording[];
    };
    /* With no clip named, the list is the answer: which clips can be featured, and why not the rest. */
    if (!clip) {
      const recordings = await listed();
      const lines = recordings.map(row => `  ${shortId(row.id)}  ${terminalText(row.title)}, ${clock(row.durationMs)}, ${row.width}×${row.height}${row.blocked ? `. ${terminalText(row.blocked.message)}` : row.featuredAs ? ". Featured already." : ""}`);
      output.emit({ type: "result", command: "media add-recording", data: { recordings, url: settings,
        message: recordings.length ? [`Your recordings of ${terminalText(page.game.title)}:`, ...lines, "", 'Feature one with opengame media add-recording <id> --title "..." --wait.'].join("\n")
          : `You have no recordings of ${terminalText(page.game.title)} yet. Record one while you play it on OpenGame.` } });
      return;
    }
    let recordingId = clip;
    if (!UUID.test(clip)) {
      const matches = (await listed()).filter(row => row.id.startsWith(clip.toLowerCase()));
      if (!matches.length) throw new CliError("media_not_found", `None of your recordings of ${terminalText(page.game.title)} has an id starting ${terminalText(clip)}. Run opengame media add-recording to list them.`, EXIT.input, { next: "opengame media add-recording" });
      if (matches.length > 1) throw new CliError("media_ambiguous", `${matches.length} recordings start ${terminalText(clip)}. Give more of the id.`, EXIT.input, { next: "opengame media add-recording" });
      recordingId = matches[0]!.id;
    }
    const said = wordsFrom(flags);
    if (said.trailer || said.mainTrailer) throw new CliError("invalid_flag", "A featured recording is not labelled a trailer. Leave --trailer and --main-trailer off.", EXIT.input);
    begin(output, "reserve", "Featuring the recording");
    const started = performance.now();
    let item: GalleryItem;
    try {
      item = readItem(await target.api.json(galleryRoutes.fromRecording(target.game), { token: target.token, method: "POST",
        body: { recordingId, ...(said.title ? { title: said.title } : {}), ...(said.description ? { description: said.description } : {}) } }));
    } catch (error) { throw mediaRefusal(error, output, "media add-recording", settings); }
    output.finished("reserve", `Copied the recording into the ${terminalText(page.game.title)} gallery, ${page.caps.videos.held + 1} of ${page.caps.videos.max} videos`, performance.now() - started);
    if (waiting(flags)) {
      const waitStarted = Date.now();
      item = verdictOrThrow(await waitForVerdict(target, item, waitTimeoutMs(flags), output), output, "media add-recording", settings, Date.now() - waitStarted);
    }
    const live = item.state === "live";
    output.emit({ type: "result", command: "media add-recording", data: { mediaId: item.id, state: item.state, item, url: live ? page.game.url : settings,
      next: live ? null : "opengame media list", message: live ? liveMessage(item, page) : checkingMessage(item, settings) } });
  } finally { await target.api.close(); }
}

/* ------------------------------------------------------------------ list, order, edit, rm */

const STATE_WORDS: Record<string, string> = { uploading: "Uploading", checking: "Checking", live: "Live", refused: "Refused", unavailable: "Not checked" };
const kindWord = (item: GalleryItem) => item.recordingId ? "Recording" : item.slot === "video" ? (item.mainTrailer ? "Showcase video" : item.trailer ? "Trailer" : "Video") : "Image";

function itemLine(item: GalleryItem): string {
  const number = item.stripNumber ? String(item.stripNumber) : "-";
  const detail = [item.durationMs ? clock(item.durationMs) : null,
    item.hover ? `hover ${clock(item.hover.fromMs)} to ${clock(item.hover.toMs)}${item.hover.ourPick ? " (our pick)" : ""}` : null,
    (item.state === "refused" || item.state === "unavailable") && item.refusal ? terminalText(item.refusal.message) : null].filter(Boolean).join(", ");
  return `  ${number.padStart(2)}  ${shortId(item.id)}  ${kindWord(item).padEnd(12)}  ${(STATE_WORDS[item.state] ?? item.state).padEnd(11)}  ${itemName(item)}${detail ? `: ${detail}` : ""}`;
}

/** What players see as the banner, and where the creator's own one stands. */
export function bannerWords(page: PageMedia): string {
  const own = page.banner.own;
  if (page.banner.style === "own" && own?.state === "live") return "Your own, live";
  const house = page.banner.house.style === "classic" ? "Classic" : "Directed";
  const ownState = own ? ` Your own: ${(STATE_WORDS[own.state] ?? own.state).toLowerCase()}${own.refusal && own.state !== "live" ? `. ${terminalText(own.refusal.message)}` : ""}.` : "";
  return `${house}, drawn by OpenGame.${ownState}`;
}

async function listCommand(root: string, flags: Flags, output: Output) {
  const target = await mediaTarget(root, flags, "opengame media list");
  try {
    const page = await pageFor(target, output, "media list");
    const settings = pageTab(target.api, page.game.publicId);
    const share = page.share.own ? `Uploaded, ${(STATE_WORDS[page.share.own.state] ?? page.share.own.state).toLowerCase()}` : "Built from the banner";
    const { videos, images } = page.caps;
    const today = dailyLine(page.daily);
    output.emit({ type: "result", command: "media list", data: { ...page, url: settings, message: [
      `${terminalText(page.game.title)}: page media`,
      `  Banner       ${bannerWords(page)}`,
      `  Share image  ${share}`,
      `  Gallery      ${videos.held} of ${videos.max} videos, ${images.held} of ${images.max} images`,
      ...(page.items.length ? ["", ...page.items.map(itemLine)] : ["", "  Nothing in the gallery yet. Add a file with opengame media add <file> --wait."]),
      "", ...(today ? [today] : []), settings].join("\n") } });
  } finally { await target.api.close(); }
}

/** Ids as typed, whole or the first eight characters `media list` prints, matched against the page. */
function resolveIds(page: PageMedia, typed: string[]): GalleryItem[] {
  const pool = [...page.items, ...(page.banner.own ? [page.banner.own] : []), ...(page.share.own ? [page.share.own] : [])];
  return typed.map(id => {
    const matches = pool.filter(item => item.id.toLowerCase().startsWith(id.toLowerCase()));
    if (!matches.length) throw new CliError("media_not_found", `Nothing on the ${terminalText(page.game.title)} page has an id starting ${terminalText(id)}. Run opengame media list to see them.`, EXIT.input, { next: "opengame media list" });
    if (matches.length > 1) throw new CliError("media_ambiguous", `${matches.length} items start ${terminalText(id)}. Give more of the id.`, EXIT.input, { next: "opengame media list" });
    return matches[0]!;
  });
}

async function orderCommand(root: string, ids: string[], flags: Flags, output: Output) {
  if (!ids.length) throw new CliError("arguments", "Name the gallery items in the order you want them, as in opengame media order 7f3c2a91 1a2b3c4d. Any you leave out keep their order after them.", EXIT.input, { next: "opengame media list" });
  const target = await mediaTarget(root, flags, "opengame media order");
  try {
    const page = await pageFor(target, output, "media order");
    const settings = pageTab(target.api, page.game.publicId);
    const named = resolveIds(page, ids);
    if (named.some(item => item.slot === "banner" || item.slot === "share_image")) throw new CliError("invalid_flag", "The banner always leads the page and the share image is not in the strip. Order only gallery items.", EXIT.input);
    if (new Set(named.map(item => item.id)).size !== named.length) throw new CliError("arguments", "Name each item once.", EXIT.input);
    const order = [...named, ...page.items.filter(item => !named.some(chosen => chosen.id === item.id))].map(item => item.id);
    let after: PageMedia;
    try {
      const raw = await target.api.json(galleryRoutes.order(target.game), { token: target.token, method: "PUT", body: { ids: order } });
      after = Array.isArray(raw.items) && raw.game ? readPage(raw) : await readPageMedia(target);
    } catch (error) { throw mediaRefusal(error, output, "media order", settings); }
    output.emit({ type: "result", command: "media order", data: { ids: after.items.map(item => item.id), items: after.items, url: settings,
      message: ["Saved. After the banner, the gallery now runs:", ...after.items.map(itemLine)].join("\n") } });
  } finally { await target.api.close(); }
}

/** "12.5-17", "0:21-0:26" or "auto": a hover window in milliseconds, or null for our pick. */
export function parseHover(value: string, durationMs: number | null): { fromMs: number; toMs: number } | null {
  if (value === "auto") return null;
  const seconds = (part: string) => {
    const clockMatch = /^(\d+):([0-5]?\d(?:\.\d+)?)$/.exec(part);
    return clockMatch ? Number(clockMatch[1]) * 60 + Number(clockMatch[2]) : /^\d+(?:\.\d+)?$/.test(part) ? Number(part) : NaN;
  };
  const [from, to, ...rest] = value.split("-");
  const h = GALLERY.hover;
  const start = seconds(from ?? ""), end = seconds(to ?? "");
  if (rest.length || !Number.isFinite(start) || !Number.isFinite(end)) throw new CliError("invalid_flag", "Give --hover as start-end in seconds, as in --hover 12.5-17, or auto for our pick.", EXIT.input);
  const length = end - start;
  if (length < h.secondsMin || length > h.secondsMax) throw new CliError("invalid_flag", `The hover preview is ${h.secondsMin} to ${h.secondsMax} seconds of the video, and ${start} to ${end} is ${Math.round(length * 10) / 10}. Pick a window that long.`, EXIT.input);
  if (durationMs !== null && end * 1000 > durationMs + 499) throw new CliError("invalid_flag", `This video runs ${clock(durationMs)}, so the hover preview has to end by then.`, EXIT.input);
  return { fromMs: Math.round(start * 1000), toMs: Math.round(end * 1000) };
}

async function editCommand(root: string, id: string | undefined, flags: Flags, output: Output) {
  if (!id) throw new CliError("arguments", "Name the item to change, as in opengame media edit 7f3c2a91 --hover 12.5-17.", EXIT.input, { next: "opengame media list" });
  for (const [set, clear] of [["title", "clear-title"], ["description", "clear-description"], ["trailer", "clear-trailer"]] as const) {
    if (flags[set] !== undefined && flags[clear]) throw new CliError("conflicting_flags", `Use --${set} or --${clear}, not both.`, EXIT.input);
  }
  const target = await mediaTarget(root, flags, "opengame media edit");
  try {
    const page = await pageFor(target, output, "media edit");
    const settings = pageTab(target.api, page.game.publicId);
    const item = resolveIds(page, [id])[0]!;
    const video = item.slot === "video";
    const onlyVideo = (what: string) => { if (!video) throw new CliError("invalid_flag", `Only a video has ${what}.`, EXIT.input); };
    const said = wordsFrom({ ...(flags.title !== undefined ? { title: flags.title } : {}), ...(flags.description !== undefined ? { description: flags.description } : {}) });
    const body: EditRequest = { ...(said.title ? { title: said.title } : {}), ...(said.description ? { description: said.description } : {}) };
    if (flags["clear-title"]) body.title = null;
    if (flags["clear-description"]) body.description = null;
    if (flags.trailer || flags["clear-trailer"]) { onlyVideo("a trailer label"); body.trailer = Boolean(flags.trailer); }
    if (flags["main-trailer"]) {
      onlyVideo("a showcase video");
      if (flags["clear-trailer"]) throw new CliError("conflicting_flags", "A showcase video is a trailer. Use --main-trailer or --clear-trailer, not both.", EXIT.input);
      body.mainTrailer = true;
    }
    if (typeof flags.hover === "string") { onlyVideo("a hover preview"); body.hover = parseHover(flags.hover, item.durationMs); }
    if (typeof flags.poster === "string") {
      onlyVideo("a poster frame");
      const seconds = Number(flags.poster);
      if (!Number.isFinite(seconds) || seconds < 0 || (item.durationMs !== null && seconds * 1000 > item.durationMs)) throw new CliError("invalid_flag", "Give --poster as a time in seconds inside the video, as in --poster 12.", EXIT.input);
      body.posterMs = Math.round(seconds * 1000);
    }
    if (flags.cards) { onlyVideo("a hover preview for cards to play"); body.cardsPlay = true; }
    if (!Object.keys(body).length) throw new CliError("arguments", "Say what to change: --title, --description, --trailer, --main-trailer, --hover, --poster or --cards.", EXIT.input, { next: "opengame media --help" });
    let saved: GalleryItem;
    try { saved = readItem(await target.api.json(galleryRoutes.item(target.game, item.id), { token: target.token, method: "PATCH", body })); }
    catch (error) { throw mediaRefusal(error, output, "media edit", settings); }
    const hover = body.hover !== undefined && saved.hover ? ` Hover preview: ${saved.hover.ourPick ? "our pick, " : ""}${clock(saved.hover.fromMs)} to ${clock(saved.hover.toMs)}.` : "";
    output.emit({ type: "result", command: "media edit", data: { mediaId: saved.id, item: saved, url: settings,
      message: `Saved ${itemName(saved)}.${hover}${saved.state === "live" ? " Players see the change now." : ""}` } });
  } finally { await target.api.close(); }
}

async function removeCommand(root: string, id: string | undefined, flags: Flags, output: Output) {
  if (!id) throw new CliError("arguments", "Name the item to remove, as in opengame media rm 7f3c2a91.", EXIT.input, { next: "opengame media list" });
  const target = await mediaTarget(root, flags, "opengame media rm");
  try {
    const page = await pageFor(target, output, "media rm");
    const item = resolveIds(page, [id])[0]!;
    await removeItem(target, page, item, flags, output, { command: "media rm", again: `opengame media rm ${shortId(item.id)} --yes` });
  } finally { await target.api.close(); }
}

/** Remove one item, asked first: a person answers the question, an agent passes --yes. */
export async function removeItem(target: Target, page: PageMedia, item: GalleryItem, flags: Flags, output: Output,
  how: { command: string; again: string; done?: string }) {
  const name = itemName(item);
  const settings = pageTab(target.api, page.game.publicId);
  if (!flags.yes) {
    if (output.json || agentMode() || !process.stdin.isTTY) {
      throw new CliError("confirmation_required", `Removing ${name} takes it off the ${terminalText(page.game.title)} page for every player. Add --yes to remove it.`, EXIT.input, { next: how.again });
    }
    output.stop(false);
    if (!await confirm(`Remove ${name} from the ${terminalText(page.game.title)} page?`)) {
      output.emit({ type: "result", command: how.command, data: { removed: false, url: settings, message: "Nothing was removed." } });
      return;
    }
  }
  try { await target.api.json(galleryRoutes.item(target.game, item.id), { token: target.token, method: "DELETE" }); }
  catch (error) { throw mediaRefusal(error, output, how.command, settings); }
  output.emit({ type: "result", command: how.command, data: { removed: true, mediaId: item.id, url: settings,
    message: how.done ?? `Removed ${name} from the ${terminalText(page.game.title)} page. Players no longer see it.` } });
}

/* ------------------------------------------------------------------ media sync */

interface SyncRow { file: string; slot: GallerySlot; action: "added" | "updated" | "unchanged" | "refused" | "unavailable" | "checking" | "live"; mediaId: string; note?: string }

/** The words opengame.json gives a file, as an edit of what the page holds: only what differs. */
function wordChanges(want: Words, have: GalleryItem): EditRequest {
  const edit: EditRequest = {};
  if (want.title && want.title !== have.title) edit.title = want.title;
  if (want.description && want.description !== have.description) edit.description = want.description;
  if (have.slot === "video" && Boolean(want.trailer) !== have.trailer) edit.trailer = Boolean(want.trailer);
  return edit;
}

/**
 * Apply opengame.json's page block: send each file the page does not have yet, matched by
 * SHA-256 so a file already there is never sent twice, update the words of the ones it has,
 * and put the gallery in the block's order. Nothing on the page is removed: an item the block
 * does not list may have come from the website, and the summary says how many there are.
 */
async function syncCommand(root: string, flags: Flags, output: Output) {
  const manifest = await loadManifest(root, output);
  const block = manifest.page;
  if (!block || (!block.banner && !block.shareImage && !block.gallery?.length)) {
    throw new CliError("page_block_missing", 'opengame.json has no page block to apply. Add one, as in "page": { "banner": "art/key-art.png", "gallery": [{ "file": "trailer.mp4", "title": "Launch trailer", "trailer": true }] }.', EXIT.input);
  }
  const wanted: { path: string; slot: GallerySlot | undefined; words: Words }[] = [
    ...(block.banner ? [{ path: resolve(root, block.banner), slot: "banner" as const, words: {} }] : []),
    ...(block.shareImage ? [{ path: resolve(root, block.shareImage), slot: "share_image" as const, words: {} }] : []),
    ...(block.gallery ?? []).map(entry => ({ path: resolve(root, entry.file), slot: undefined,
      words: { ...(entry.title ? { title: entry.title } : {}), ...(entry.description ? { description: entry.description } : {}), ...(entry.trailer ? { trailer: true } : {}) } })),
  ];
  const target = await mediaTarget(root, flags, "opengame media sync");
  try {
    const started = performance.now();
    const what = `${wanted.length} file${wanted.length === 1 ? "" : "s"}`;
    begin(output, "read", `Reading ${what}`);
    const pageRead = pageFor(target, output, "media sync");
    pageRead.catch(() => {});
    const prepared = await Promise.all(wanted.map(row => prepareFile(row.path, row.slot)));
    const blocked = prepared.filter(file => file.problem);
    if (blocked.length) {
      await pageRead.catch(() => null);
      for (const file of blocked) output.emit({ type: "finding", finding: finding(file) });
      throw new CliError("media_outside_spec", `${blocked.length} of ${prepared.length} files in the page block ${blocked.length === 1 ? "is" : "are"} outside the spec, so nothing was sent. Fix ${blocked.length === 1 ? "it" : "them"} and run opengame media sync again.`, EXIT.check);
    }
    const [hashes, page] = await Promise.all([Promise.all(prepared.map(file => sha256File(file.path))), pageRead]);
    const settings = pageTab(target.api, page.game.publicId);
    output.finished("read", `Read ${what}`, performance.now() - started);
    const rows: SyncRow[] = [];
    const pending: GalleryItem[] = [];
    const galleryIds: string[] = [];
    /* Files the page holds and does not show: the run exits on the first refused one, else the
       first that could not be checked, whether it was decided before this run or during its wait. */
    const hidden: GalleryItem[] = [];
    for (const [index, file] of prepared.entries()) {
      const want = wanted[index]!, sha256 = hashes[index]!;
      const found = file.slot === "banner" ? (page.banner.own?.sha256 === sha256 ? page.banner.own : null)
        : file.slot === "share_image" ? (page.share.own?.sha256 === sha256 ? page.share.own : null)
        : page.items.find(item => item.sha256 === sha256) ?? null;
      const inGallery = file.slot === "image" || file.slot === "video";
      /* An item still uploading is a run before this one that stopped part-way. Matching its hash
         is not having it: it goes through sendFile, which finds it on the page and sends only the
         parts storage does not hold, as media add does. Skipped here, it waited for a verdict that
         could never come, because nothing ever sent the rest of it or completed it. */
      let have = found;
      if (have && have.state !== "uploading") {
        if (inGallery) galleryIds.push(have.id);
        /* The block's words are saved before anything else is asked of the item: a check reads the
           words the item holds when it starts, so asking first could judge words this run replaces. */
        const edit = have.state === "refused" && have.refusal ? {} : wordChanges(want.words, have);
        if (Object.keys(edit).length) {
          // react-doctor-disable-next-line react-doctor/async-await-in-loop
          try { await target.api.json(galleryRoutes.item(target.game, have.id), { token: target.token, method: "PATCH", body: edit }); }
          catch (error) { throw mediaRefusal(error, output, "media sync", settings); }
          output.finished("edit", `Updated the words on ${terminalText(file.name)}`, null);
        }
        /* A file we could not check is asked to be checked again, which is what its error tells
           the caller a second run does: sending the same bytes would only find this item by its
           hash. If the server will not queue it, it stays not checked and the run exits on it. */
        if (have.state === "unavailable") {
          // react-doctor-disable-next-line react-doctor/async-await-in-loop
          const again = await target.api.json(galleryRoutes.retry(target.game, have.id), { token: target.token, method: "POST" })
            .then(readItem).catch((error: unknown) => { if (error instanceof CliError) return null; throw error; });
          if (again?.state === "checking") { have = again; output.finished("retry", `Asked for ${terminalText(file.name)} to be checked again`, null); }
        }
        /* A file refused before is refused again at once, so it is reported, not sent. */
        if ((have.state === "refused" && have.refusal) || have.state === "unavailable") {
          rows.push({ file: file.name, slot: file.slot, action: have.state, mediaId: have.id, ...(have.refusal ? { note: terminalText(have.refusal.message) } : {}) });
          hidden.push(have);
          continue;
        }
        rows.push({ file: file.name, slot: file.slot, action: Object.keys(edit).length ? "updated" : "unchanged", mediaId: have.id });
        if (have.state === "checking") pending.push(have);
        continue;
      }
      /* One file at a time, each in parallel parts: a page block of four videos is four
         uploads one after another, which uses the link as fully and reports one clearly. */
      let sent: Awaited<ReturnType<typeof sendFile>>;
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      try { sent = await sendFile(target, file, sha256, want.words, output, `${terminalText(file.name)}, ${megabytes(file.facts.bytes)}`, page); }
      catch (error) { throw mediaRefusal(error, output, "media sync", settings); }
      output.finished("upload", `Sent ${terminalText(file.name)}, ${megabytes(file.facts.bytes)}${sent.resumed ? ", picking up where the last run stopped" : ""}`, sent.sentMs);
      /* A resumed item kept the words its first run reserved it with; the block's words win. */
      const edit = have && sent.item.id === have.id ? wordChanges(want.words, sent.item) : {};
      if (Object.keys(edit).length) {
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        try { await target.api.json(galleryRoutes.item(target.game, sent.item.id), { token: target.token, method: "PATCH", body: edit }); }
        catch (error) { throw mediaRefusal(error, output, "media sync", settings); }
      }
      if (inGallery) galleryIds.push(sent.item.id);
      rows.push({ file: file.name, slot: file.slot, action: "added", mediaId: sent.item.id });
      if (sent.item.state === "checking" || sent.item.state === "uploading") pending.push(sent.item);
    }
    /* The block's order, with anything it does not list kept after it in the order it had. */
    const current = rows.some(row => row.action === "added") ? await pageFor(target, output, "media sync") : page;
    const order = [...galleryIds, ...current.items.map(item => item.id).filter(id => !galleryIds.includes(id))];
    const reordered = order.length === current.items.length && order.some((id, index) => current.items[index]!.id !== id);
    if (reordered) {
      try { await target.api.json(galleryRoutes.order(target.game), { token: target.token, method: "PUT", body: { ids: order } }); }
      catch (error) { throw mediaRefusal(error, output, "media sync", settings); }
      output.finished("order", "Put the gallery in the page block's order", null);
    }
    const unlisted = current.items.filter(item => !galleryIds.includes(item.id)).length;
    const undecided = new Set<string>();
    if (waiting(flags) && pending.length) {
      const deadline = Date.now() + waitTimeoutMs(flags);
      for (const item of pending) {
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        const decided = await waitForVerdict(target, item, Math.max(1000, deadline - Date.now()), output);
        const row = rows.find(entry => entry.mediaId === item.id)!;
        row.action = decided.state === "live" ? "live" : decided.state === "refused" || decided.state === "unavailable" ? decided.state : "checking";
        if (decided.refusal && decided.state !== "live") row.note = terminalText(decided.refusal.message);
        if (decided.state === "refused" || decided.state === "unavailable") hidden.push(decided);
        if (decided.state === "checking" || decided.state === "uploading") undecided.add(item.id);
      }
    }
    const count = (...actions: SyncRow["action"][]) => rows.filter(row => actions.includes(row.action)).length;
    const head = `Applied the page block to ${terminalText(page.game.title)}: ${count("added")} sent, ${count("updated")} updated, ${count("unchanged", "live")} already there.`;
    const summary = [head,
      ...rows.filter(row => row.action === "refused" || row.action === "unavailable")
        .map(row => `  ${terminalText(row.file)}: ${row.action === "refused" ? "refused" : "not checked"}. ${row.note ?? ""}`.trimEnd()),
      ...(unlisted ? [`${unlisted} gallery item${unlisted === 1 ? " is" : "s are"} on the page and not in opengame.json. They stay; remove one with opengame media rm <id>.`] : []),
      settings];
    for (const state of ["refused", "unavailable"] as const) {
      const first = hidden.find(item => item.state === state);
      const failed = first && verdictError(first, output, "media sync", settings);
      if (failed) throw failed;
    }
    if (undecided.size) {
      throw new CliError("media_checking", `${head} ${undecided.size} still being checked when the wait ended. The checks carry on without you. Run opengame media list to see them.`,
        EXIT_STILL_CHECKING, { retry: "later", next: "opengame media list", details: { command: "media sync", url: settings } });
    }
    output.emit({ type: "result", command: "media sync", data: { files: rows, reordered, unlisted, url: settings,
      next: pending.length && !waiting(flags) ? "opengame media list" : null, message: summary.join("\n") } });
  } finally { await target.api.close(); }
}

/* ------------------------------------------------------------------ dispatch */

export const MEDIA_SUBCOMMANDS = ["spec", "check", "add", "add-recording", "list", "order", "edit", "rm", "sync"] as const;

/** `opengame media <subcommand> [args]`. */
export async function mediaCommand(sub: string | undefined, args: string[], root: string, flags: Flags, output: Output) {
  switch (sub) {
    case "spec": return specCommand(flags, output);
    case "check": return checkCommand(args, flags, output);
    case "add": return addCommand(root, args, flags, output);
    case "add-recording": return addRecordingCommand(root, args[0], flags, output);
    case "list": return listCommand(root, flags, output);
    case "order": return orderCommand(root, args, flags, output);
    case "edit": return editCommand(root, args[0], flags, output);
    case "rm": return removeCommand(root, args[0], flags, output);
    case "sync": return syncCommand(root, flags, output);
    default:
      throw new CliError("arguments", `${sub ? `opengame media has no ${terminalText(sub)}. ` : ""}Choose one of ${MEDIA_SUBCOMMANDS.join(", ")}, as in opengame media spec.`, EXIT.input, { next: "opengame media --help" });
  }
}
