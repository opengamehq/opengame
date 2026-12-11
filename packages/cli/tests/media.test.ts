import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { measureMedia, sniffFormat } from "@opengame/shared/gallery-measure";
import { videoFrameRate, probeVideo } from "@opengame/shared/video";
import { galleryProblem } from "@opengame/shared/gallery";
import type { GalleryItem, PageMedia } from "@opengame/protocol/gallery";
import { cleanEnv, fakeApi, manifest, reply, spawnCli, tempDir, token } from "./shell";
import { jpeg, mp4, png, webm } from "./media-fixtures";

/**
 * `opengame media`, `banner` and `share-image` against a stand-in for the media routes: what
 * each sends, what each prints, and the exits the plan sets (0 live, 3 refused, 75 still
 * checking, 1 for a file stopped before upload). Who may do any of it, and what the review
 * decides, are the server's, and its own route tests hold them.
 */

const GAME = "44444444-4444-4444-8444-444444444444";
const PUBLIC_ID = "qmy4y64v5u";
const read = (bytes: Uint8Array) => async (offset: number, length: number) => bytes.subarray(offset, offset + length);

/* ------------------------------------------------------------------ measuring */

test("an MP4 measures the same with its index in front of the samples or behind them", async () => {
  for (const moovLast of [false, true]) {
    const file = mp4({ width: 1920, height: 1080, seconds: 58, fps: 60, moovLast, padBytes: (1 << 20) + 4096 });
    const facts = await measureMedia(read(file), file.byteLength);
    assert.deepEqual(facts, { format: "mp4", bytes: file.byteLength, width: 1920, height: 1080, durationMs: 58_000, fps: 60 }, `moovLast ${moovLast}`);
  }
});

test("the frame rate is the video track's when the sound track comes first, and 23.976 stays 23.976", async () => {
  const file = mp4({ width: 1920, height: 1080, seconds: 10, fps: 24000 / 1001, timescale: 24000, audioFirst: true });
  const probe = probeVideo(file);
  assert.equal(probe?.kind, "meta");
  assert.equal(videoFrameRate(file), 23.976);
  /* And the shape probeVideo answers is unchanged, which the creator upload and the console store as it is. */
  assert.deepEqual(probe?.kind === "meta" && Object.keys(probe.meta).sort(), ["durationMs", "height", "mime", "width"]);
});

test("a WebM gives its frame rate from DefaultDuration, a QuickTime brand reads as MOV, and images read their headers", async () => {
  const clip = webm({ width: 1920, height: 1080, seconds: 12, fps: 30 });
  assert.deepEqual(await measureMedia(read(clip), clip.byteLength), { format: "webm", bytes: clip.byteLength, width: 1920, height: 1080, durationMs: 12_000, fps: 30 });
  const mov = mp4({ width: 2560, height: 1440, seconds: 6, fps: 30, brand: "qt  " });
  assert.equal(sniffFormat(mov), "mov");
  assert.deepEqual(await measureMedia(read(png(2560, 1440)), 4096), { format: "png", bytes: 4096, width: 2560, height: 1440 });
  assert.deepEqual(await measureMedia(read(jpeg(1280, 720)), 4096), { format: "jpeg", bytes: 4096, width: 1280, height: 720 });
  /* A renamed file is what its bytes say; an unknown one is "", which the spec words as "could not tell". */
  assert.equal(sniffFormat(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), "gif");
  assert.equal(sniffFormat(new Uint8Array(32)), "");
});

test("an animated AVIF, WebP or PNG reads as animated, so the review's still-image refusal is said before the upload", () => {
  const chars = (text: string) => [...text].map(char => char.charCodeAt(0));
  const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const le32 = (n: number) => be32(n).reverse();
  const zeros = (n: number) => new Array<number>(n).fill(0);
  const box = (type: string, body: number[]) => [...be32(8 + body.length), ...chars(type), ...body];
  /* Pillow's animated AVIF: major brand avis. A still has avif, or mif1 with avif among its brands. */
  assert.equal(sniffFormat(Uint8Array.from(box("ftyp", [...chars("avis"), 0, 0, 0, 0, ...chars("avifavismsf1iso8mif1miaf")]))), "avif_animated");
  assert.equal(sniffFormat(Uint8Array.from(box("ftyp", [...chars("msf1"), 0, 0, 0, 0, ...chars("avismsf1")]))), "avif_animated");
  assert.equal(sniffFormat(Uint8Array.from(box("ftyp", [...chars("avif"), 0, 0, 0, 0, ...chars("avifmif1miaf")]))), "avif");
  assert.equal(sniffFormat(Uint8Array.from(box("ftyp", [...chars("mif1"), 0, 0, 0, 0, ...chars("mif1avif")]))), "avif");
  const vp8x = (flags: number) => Uint8Array.from([...chars("RIFF"), 0, 0, 0, 0, ...chars("WEBPVP8X"), ...le32(10), flags, ...zeros(9)]);
  assert.equal(sniffFormat(vp8x(0x02)), "webp_animated");
  assert.equal(sniffFormat(vp8x(0x10)), "webp");
  const ihdr = [0x89, ...chars("PNG"), 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...chars("IHDR"), ...be32(1920), ...be32(1080), 8, 6, 0, 0, 0, ...zeros(4)];
  assert.equal(sniffFormat(Uint8Array.from([...ihdr, ...be32(8), ...chars("acTL"), ...be32(3), ...zeros(4), ...zeros(4)])), "apng");
  assert.equal(sniffFormat(Uint8Array.from([...ihdr, ...be32(0), ...chars("IDAT"), ...zeros(4), ...be32(8), ...chars("acTL")])), "png");
  assert.equal(sniffFormat(png(1920, 1080)), "png");
});

/* ------------------------------------------------------------------ the stand-in */

type Verdict = "live" | "refused" | "checking" | "unavailable";

function item(over: Partial<GalleryItem> & Pick<GalleryItem, "id" | "slot">): GalleryItem {
  return { kind: over.slot === "video" ? "gameplay_video" : over.slot === "banner" ? "cover" : over.slot === "share_image" ? "og_image" : "screenshot",
    state: "live", stripNumber: null, joinsAt: null, position: 0, title: null, description: null, trailer: false, stillUrl: null, videoUrl: null,
    videoSmallUrl: null, hoverUrl: null, width: 1920, height: 1080, durationMs: null, fps: null, hasAudio: false, recordingId: null, hover: null,
    posterMs: null, refusal: null, upload: null, attempts: 0, sha256: null, checks: null, createdAt: "2026-12-02T10:00:00Z", updatedAt: "2026-12-02T10:00:00Z", ...over };
}

async function mediaApi(options: { verdict?: Verdict; items?: GalleryItem[]; bannerStyle?: "directed" | "classic" | "own"; partBytes?: number; retry?: boolean } = {}) {
  const items = new Map<string, GalleryItem>((options.items ?? []).map(entry => [entry.id, entry]));
  const stored = new Map<string, number>();
  let bannerStyle = options.bannerStyle ?? "directed";
  let next = 1;
  let origin = "";
  const page = (): PageMedia => {
    const all = [...items.values()];
    const gallery = all.filter(entry => entry.slot === "image" || entry.slot === "video");
    const count = (slot: string) => gallery.filter(entry => entry.slot === slot).length;
    return { game: { id: GAME, publicId: PUBLIC_ID, title: "Der Koloss", handle: "fate", slug: "der-koloss", url: "https://opengame.io/@fate/der-koloss", kind: "game" },
      banner: { style: bannerStyle, house: { style: "classic", stillUrl: null, ready: true }, own: all.find(entry => entry.slot === "banner") ?? null, shownUrl: null },
      share: { own: all.find(entry => entry.slot === "share_image") ?? null, cardUrl: "", builtCardUrl: "" }, items: gallery,
      caps: { videos: { held: count("video"), live: count("video"), max: 4 }, images: { held: count("image"), live: count("image"), max: 10 } },
      daily: { videos: { used: 3, max: 20 }, images: { used: 2, max: 60 }, resetsAt: "2026-12-03T00:00:00Z" },
      cards: { mediaId: null, title: null, hover: null, loopUrl: null, stillUrl: null } };
  };
  const base = `/api/v1/games/${GAME}/media`;
  const api = await fakeApi((req: IncomingMessage, res: ServerResponse, body: string) => {
    const url = new URL(req.url!, "http://x");
    const json = body && url.pathname.startsWith("/api/") ? JSON.parse(body) : null;
    if (url.pathname === "/api/v1/status") return reply(res, 200, { launched: true });
    if (url.pathname === "/api/v1/media/spec") return reply(res, 200, { apiVersion: "1", gallery: {}, lines: {}, daily: page().daily });
    if (url.pathname === base && req.method === "GET") return reply(res, 200, page());
    if (url.pathname === `${base}/uploads` && req.method === "POST") {
      const id = `7f3c2a91-0b6e-4d1a-9a52-3c1e8f0d2b${String(next++).padStart(2, "0")}`;
      const made = item({ id, slot: json.slot, state: "uploading", title: json.title ?? null, trailer: Boolean(json.trailer), sha256: json.sha256, durationMs: json.facts.durationMs ?? null });
      items.set(id, made);
      const partBytes = options.partBytes ?? 64 * 1024;
      const partCount = Math.ceil(json.facts.bytes / partBytes);
      /* As the server does: the first batch of URLs comes with the reservation. */
      const first = Array.from({ length: Math.min(8, partCount) }, (_, i) => ({ part: i + 1, url: `${origin}/storage/${id}/${i + 1}` }));
      return reply(res, 201, { item: made, upload: { id, partBytes, partCount, parts: first } });
    }
    if (url.pathname === `${base}/order` && req.method === "PUT") {
      const order: string[] = json.ids;
      const before = new Map(items);
      items.clear();
      for (const id of order) { const found = before.get(id); if (found) items.set(id, found); }
      for (const entry of before.values()) if (!items.has(entry.id)) items.set(entry.id, entry);
      return reply(res, 200, { ordered: true, ids: order });
    }
    if (url.pathname === `${base}/banner-style` && req.method === "PUT") { bannerStyle = json.style; return reply(res, 200, { style: json.style, restyling: false }); }
    const parts = /^\/api\/v1\/games\/[^/]+\/media\/([^/]+)\/parts$/.exec(url.pathname);
    if (parts && req.method === "POST") {
      if (json.count > 8) return reply(res, 400, { error: "invalid_request", message: "Too many parts at once." });
      return reply(res, 200, { parts: Array.from({ length: json.count }, (_, i) => ({ part: json.from + i, url: `${origin}/storage/${parts[1]}/${json.from + i}` })), uploaded: [] });
    }
    if (parts && req.method === "GET") {
      const held = [...stored.keys()].filter(key => key.startsWith(`${parts[1]}:`)).map(key => Number(key.split(":")[1]));
      return reply(res, 200, { parts: [], uploaded: held.map(part => ({ part, etag: `"etag-${part}"` })) });
    }
    const complete = /^\/api\/v1\/games\/[^/]+\/media\/([^/]+)\/complete$/.exec(url.pathname);
    if (complete && req.method === "POST") {
      const found = items.get(complete[1]!)!;
      found.state = "checking";
      found.joinsAt = page().items.length;
      return reply(res, 200, { item: found });
    }
    const retry = /^\/api\/v1\/games\/[^/]+\/media\/([^/]+)\/retry$/.exec(url.pathname);
    if (retry && req.method === "POST") {
      const found = items.get(retry[1]!);
      if (!found) return reply(res, 404, { error: "media_not_found", message: "This item is not on the game's page." });
      if (found.state !== "unavailable" || options.retry === false) return reply(res, 409, { error: "media_not_unavailable", message: "This item is not waiting to be checked again." });
      found.state = "checking"; found.refusal = null;
      return reply(res, 200, { item: found });
    }
    const one = /^\/api\/v1\/games\/[^/]+\/media\/([^/]+)$/.exec(url.pathname);
    if (one) {
      const found = items.get(one[1]!);
      if (!found) return reply(res, 404, { error: "media_not_found", message: "This item is not on the game's page." });
      if (req.method === "GET") {
        const verdict = options.verdict ?? "live";
        if (found.state === "checking" && verdict !== "checking") {
          found.state = verdict;
          found.checks = { file: 2900, encode: found.slot === "video" ? 34_100 : null, content: 46_700 };
          if (verdict === "live") { found.stripNumber = 8; if (found.slot === "video") found.hover = { fromMs: 21_000, toMs: 26_000, ourPick: true }; }
          if (verdict === "refused") found.refusal = { ...galleryProblem("review.not_this_game", found.slot, {}, "Der Koloss"), at: "2026-12-02T10:01:00Z" };
        }
        return reply(res, 200, { item: found });
      }
      if (req.method === "PATCH") { Object.assign(found, json); return reply(res, 200, { item: found }); }
      if (req.method === "DELETE") { items.delete(found.id); return reply(res, 200, { removed: true }); }
    }
    const storage = /^\/storage\/([^/]+)\/(\d+)$/.exec(url.pathname);
    if (storage && req.method === "PUT") {
      stored.set(`${storage[1]}:${storage[2]}`, Number(req.headers["content-length"]));
      res.setHeader("etag", `"etag-${storage[2]}"`);
      res.statusCode = 200; res.end(); return;
    }
  });
  origin = api.origin;
  return { ...api, items, stored, bannerStyle: () => bannerStyle, page };
}

async function setup(files: Record<string, Uint8Array>, page?: unknown) {
  const project = await tempDir("og-media-");
  const config = await tempDir("og-media-config-");
  await writeFile(join(project.dir, "opengame.json"), JSON.stringify({ ...manifest, ...(page ? { page } : {}) }));
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(project.dir, name), bytes);
  return { project, config, remove: async () => { await project.remove(); await config.remove(); } };
}

const run = (api: { origin: string }, cwd: string, config: string, args: string[]) => spawnCli(args, { cwd, stdin: "closed",
  env: cleanEnv({ OPENGAME_API_URL: api.origin, NO_PROXY: "127.0.0.1", OPENGAME_TOKEN: token, XDG_CONFIG_HOME: config, OPENGAME_CREDENTIAL_STORE: "file", OPENGAME_TEST_SKIP_LAUNCH_CHECK: "1" }) });

/* ------------------------------------------------------------------ commands */

test("media add --wait sends the file in parts, completes with every ETag, and exits 0 when it goes live", async () => {
  const trailer = mp4({ width: 1920, height: 1080, seconds: 58, fps: 60, padBytes: 700 * 1024 });
  const api = await mediaApi({ verdict: "live" });
  const env = await setup({ "trailer.mp4": trailer });
  try {
    const result = await run(api, env.project.dir, env.config.dir, ["media", "add", "trailer.mp4", "--game", GAME, "--title", "Der Koloss trailer", "--trailer", "--wait", "--json"]);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    const out = JSON.parse(result.stdout);
    assert.equal(out.data.state, "live");
    assert.match(out.data.message, /^Der Koloss trailer is live on your Der Koloss page, 8th in the strip\.\nHover preview: our pick, 0:21 to 0:26\. Change it with opengame media edit 7f3c2a91 --hover \d+-\d+\.\nhttps:\/\/opengame\.io\/@fate\/der-koloss$/);
    const reserve = JSON.parse(api.seen.find(request => request.url.endsWith("/media/uploads"))!.body);
    assert.deepEqual(reserve.facts, { format: "mp4", bytes: trailer.byteLength, width: 1920, height: 1080, durationMs: 58_000, fps: 60 });
    assert.equal(reserve.sha256, createHash("sha256").update(trailer).digest("hex"));
    assert.equal(reserve.mime, "video/mp4");
    assert.equal(reserve.trailer, true);
    const partCount = Math.ceil(trailer.byteLength / (64 * 1024));
    assert.equal([...api.stored.values()].reduce((sum, bytes) => sum + bytes, 0), trailer.byteLength, "every byte reached storage once");
    const complete = JSON.parse(api.seen.find(request => request.url.endsWith("/complete"))!.body);
    assert.deepEqual(complete.parts, Array.from({ length: partCount }, (_, i) => ({ part: i + 1, etag: `"etag-${i + 1}"` })));
    assert.ok(api.seen.some(request => /\/media\/[^/]+\?wait=\d+$/.test(request.url)), "the wait long-polls the item");
    assert.ok(!api.seen.some(request => request.url.startsWith("/storage") && request.headers.authorization), "the account token never goes to storage");
  } finally { await api.close(); await env.remove(); }
});

test("a refusal exits 3 with the code, the message and the fix, in a terminal and for an agent", async () => {
  const api = await mediaApi({ verdict: "refused" });
  const env = await setup({ "trailer.mp4": mp4({ width: 1920, height: 1080, seconds: 58, fps: 60 }) });
  try {
    const agent = await run(api, env.project.dir, env.config.dir, ["media", "add", "trailer.mp4", "--game", GAME, "--wait", "--json"]);
    assert.equal(agent.code, 3, agent.stdout);
    const error = JSON.parse(agent.stdout);
    const words = galleryProblem("review.not_this_game", "video", {}, "Der Koloss");
    assert.equal(error.type, "error");
    assert.equal(error.command, "media add");
    assert.equal(error.code, "review.not_this_game");
    assert.equal(error.message, words.message);
    assert.equal(error.fix, words.fix);
    assert.equal(error.next, words.fix);
    assert.match(error.mediaId, /^7f3c2a91-/);
    assert.equal(error.url, `${api.origin}/settings/games/${PUBLIC_ID}?tab=page`);
    const person = await run(api, env.project.dir, env.config.dir, ["media", "add", "trailer.mp4", "--game", GAME, "--wait", "--human"]);
    assert.equal(person.code, 3);
    const text = person.stdout + person.stderr;
    assert.match(text, /Checked the file\nEncoded 1080p and 720p, the hover loop and the poster\nChecked what it shows and how it sounds/);
    assert.ok(text.includes(`${words.message}\n  Code: review.not_this_game\n  Fix: ${words.fix}\n  We emailed you the frame we judged by. If we got this wrong, reply to that email.`), text);
    assert.doesNotMatch(text, /Try:/, "the fix is not printed a second time as a command");
  } finally { await api.close(); await env.remove(); }
});

test("a check still running when --timeout ends exits 75 and says it carries on", async () => {
  const api = await mediaApi({ verdict: "checking" });
  const env = await setup({ "shot.png": png(2560, 1440) });
  try {
    const result = await run(api, env.project.dir, env.config.dir, ["media", "add", "shot.png", "--game", GAME, "--timeout", "1", "--json"]);
    assert.equal(result.code, 75, result.stdout);
    const error = JSON.parse(result.stdout);
    assert.equal(error.code, "media_checking");
    assert.equal(error.next, "opengame media list");
  } finally { await api.close(); await env.remove(); }
});

test("a file outside the spec is stopped before anything is sent, with the spec's own sentence", async () => {
  const api = await mediaApi();
  const env = await setup({ "boss-rush-12fps.mp4": mp4({ width: 1920, height: 1080, seconds: 20, fps: 12 }), "courtyard.png": png(2560, 1440) });
  try {
    const add = await run(api, env.project.dir, env.config.dir, ["media", "add", "boss-rush-12fps.mp4", "--game", GAME, "--json"]);
    assert.equal(add.code, 1, add.stdout);
    assert.equal(JSON.parse(add.stdout).code, "media.fps");
    assert.ok(!api.seen.some(request => request.url.includes("/uploads")), "nothing was reserved");
    const before = api.seen.length;
    const check = await run(api, env.project.dir, env.config.dir, ["media", "check", "boss-rush-12fps.mp4", "courtyard.png", "--json"]);
    assert.equal(check.code, 1);
    const out = JSON.parse(check.stdout);
    assert.equal(out.code, "media_outside_spec");
    assert.equal(out.findings.length, 1);
    assert.equal(out.findings[0].evidence.file, "boss-rush-12fps.mp4");
    assert.equal(out.next, "opengame media add courtyard.png");
    assert.equal(api.seen.length, before, "media check asks the server nothing");
  } finally { await api.close(); await env.remove(); }
});

test("media sync sends only what the page does not have, updates words by hash, and applies the block's order", async () => {
  const shot = png(1920, 1080), key = png(3840, 2160, 8192), trailer = mp4({ width: 1920, height: 1080, seconds: 30, fps: 30 });
  const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const existing = item({ id: "aaaaaaaa-0000-4000-8000-000000000001", slot: "image", title: "Old title", sha256: sha(shot), stripNumber: 2 });
  const other = item({ id: "bbbbbbbb-0000-4000-8000-000000000002", slot: "image", title: "From the website", sha256: "f".repeat(64), stripNumber: 3 });
  const api = await mediaApi({ verdict: "live", items: [other, existing] });
  const env = await setup({ "shot.png": shot, "key.png": key, "trailer.mp4": trailer }, {
    banner: "key.png", gallery: [{ file: "trailer.mp4", title: "Launch trailer", trailer: true }, { file: "shot.png", title: "Courtyard" }] });
  try {
    const result = await run(api, env.project.dir, env.config.dir, ["media", "sync", "--game", GAME, "--wait", "--json"]);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    const reserved = api.seen.filter(request => request.url.endsWith("/media/uploads")).map(request => JSON.parse(request.body));
    assert.deepEqual(reserved.map(body => body.slot).sort(), ["banner", "video"], "the shot already on the page is not sent again");
    const patch = api.seen.find(request => request.method === "PATCH");
    assert.ok(patch?.url.endsWith(existing.id));
    assert.deepEqual(JSON.parse(patch!.body), { title: "Courtyard" });
    const order = JSON.parse(api.seen.find(request => request.url.endsWith("/media/order"))!.body).ids;
    assert.equal(order[1], existing.id);
    assert.equal(order[2], other.id, "an item the block does not list stays, after the listed ones");
    const out = JSON.parse(result.stdout);
    assert.equal(out.data.unlisted, 1);
    assert.match(out.data.message, /1 gallery item is on the page and not in opengame\.json/);
  } finally { await api.close(); await env.remove(); }
});

test("media sync picks up a file a run before it left uploading, rather than waiting on it for ever", async () => {
  const CLOUD_PART = 8 * 1024 * 1024;
  const trailer = mp4({ width: 1920, height: 1080, seconds: 30, fps: 30, padBytes: CLOUD_PART + 4096 });
  const sha256 = createHash("sha256").update(trailer).digest("hex");
  const id = "eeeeeeee-0000-4000-8000-000000000005";
  const api = await mediaApi({ verdict: "live", items: [item({ id, slot: "video", state: "uploading", sha256, title: "Old" })] });
  api.stored.set(`${id}:1`, CLOUD_PART);
  const env = await setup({ "trailer.mp4": trailer }, { gallery: [{ file: "trailer.mp4", title: "Launch trailer" }] });
  try {
    const result = await run(api, env.project.dir, env.config.dir, ["media", "sync", "--game", GAME, "--wait", "--timeout", "20", "--json"]);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.ok(!api.seen.some(request => request.url.endsWith("/media/uploads")), "the item on the page is the one finished, not a second");
    const puts = api.seen.filter(request => request.method === "PUT" && request.url.startsWith("/storage/"));
    assert.deepEqual(puts.map(request => request.url), [`/storage/${id}/2`], "only the part storage does not hold is sent");
    assert.ok(api.seen.some(request => request.url.endsWith(`/media/${id}/complete`)));
    assert.equal(api.items.get(id)!.state, "live");
    assert.equal(api.items.get(id)!.title, "Launch trailer", "the block's words still win");
    const out = JSON.parse(result.stdout);
    assert.equal(out.data.files.find((row: { mediaId: string }) => row.mediaId === id).action, "live");
  } finally { await api.close(); await env.remove(); }
});

test("media sync exits on a file the page holds and does not show: refused 3, not checked 5, before or during the wait", async () => {
  const shot = png(1920, 1080);
  const sha256 = createHash("sha256").update(shot).digest("hex");
  const id = "cccccccc-0000-4000-8000-000000000003";
  const refusal = { ...galleryProblem("review.not_this_game", "image", {}, "Der Koloss"), at: "2026-12-02T10:01:00Z" };
  const cases: { name: string; items: GalleryItem[]; verdict: Verdict; retry?: boolean; args: string[]; code: number; error: string }[] = [
    { name: "refused before", items: [item({ id, slot: "image", state: "refused", sha256, refusal })], verdict: "live", args: [], code: 3, error: "review.not_this_game" },
    { name: "not checked before, and the server will not check it again", items: [item({ id, slot: "image", state: "unavailable", sha256 })], verdict: "live", retry: false, args: ["--wait"], code: 5, error: "review.unavailable" },
    { name: "not checked before, and not checked again", items: [item({ id, slot: "image", state: "unavailable", sha256 })], verdict: "unavailable", args: ["--wait", "--timeout", "20"], code: 5, error: "review.unavailable" },
    { name: "not checked in the wait", items: [], verdict: "unavailable", args: ["--wait", "--timeout", "20"], code: 5, error: "review.unavailable" },
  ];
  for (const row of cases) {
    const api = await mediaApi({ verdict: row.verdict, items: row.items, ...(row.retry === undefined ? {} : { retry: row.retry }) });
    const env = await setup({ "shot.png": shot }, { gallery: [{ file: "shot.png" }] });
    try {
      const result = await run(api, env.project.dir, env.config.dir, ["media", "sync", "--game", GAME, ...row.args, "--json"]);
      assert.equal(result.code, row.code, `${row.name}: ${result.stdout}${result.stderr}`);
      const error = JSON.parse(result.stdout);
      assert.equal(error.code, row.error, `${row.name}: ${result.stdout}`);
      assert.equal(error.data, undefined, `${row.name}: no result is printed for a block that was not applied`);
      if (row.code === 5) assert.equal(error.retry, "later", row.name);
      if (row.items.length) assert.ok(!api.seen.some(request => request.url.endsWith("/media/uploads")), `${row.name}: not sent again`);
    } finally { await api.close(); await env.remove(); }
  }
});

test("media sync asks for a file that was not checked to be checked again, on the same item", async () => {
  /* The exit-5 error says to try again. A second run finds the file on the page by its hash, so
     sending it again cannot be what trying again means: sync asks the server to check that item. */
  const shot = png(1920, 1080);
  const sha256 = createHash("sha256").update(shot).digest("hex");
  const id = "cccccccc-0000-4000-8000-000000000003";
  for (const wait of [true, false]) {
    const api = await mediaApi({ items: [item({ id, slot: "image", state: "unavailable", sha256, title: "Old words" })] });
    const env = await setup({ "shot.png": shot }, { gallery: [{ file: "shot.png", title: "Courtyard" }] });
    try {
      const result = await run(api, env.project.dir, env.config.dir, ["media", "sync", "--game", GAME, ...(wait ? ["--wait", "--timeout", "20"] : []), "--json"]);
      assert.equal(result.code, 0, result.stdout + result.stderr);
      assert.ok(api.seen.some(request => request.method === "POST" && request.url.endsWith(`/media/${id}/retry`)), "the item is queued for another check");
      assert.ok(!api.seen.some(request => request.url.endsWith("/media/uploads")), "and not sent again");
      /* The check reads the words the item holds when it starts, so the block's words are saved first. */
      const order = api.seen.filter(request => request.method === "PATCH" || request.url.endsWith("/retry")).map(request => request.method);
      assert.deepEqual(order, ["PATCH", "POST"], "the words are saved before the check is asked for");
      const data = JSON.parse(result.stdout).data;
      assert.deepEqual(data.files.map((file: { mediaId: string; action: string }) => [file.mediaId, file.action]), [[id, wait ? "live" : "updated"]]);
      assert.equal(data.next, wait ? null : "opengame media list");
    } finally { await api.close(); await env.remove(); }
  }
});

test("edit takes a hover window in seconds or minutes, and refuses one the spec does not allow before sending", async () => {
  const video = item({ id: "cccccccc-0000-4000-8000-000000000003", slot: "video", durationMs: 58_000, stripNumber: 2 });
  const api = await mediaApi({ items: [video] });
  const env = await setup({});
  try {
    const ok = await run(api, env.project.dir, env.config.dir, ["media", "edit", "cccccccc", "--game", GAME, "--hover", "0:12.5-0:17", "--json"]);
    assert.equal(ok.code, 0, ok.stdout);
    assert.deepEqual(JSON.parse(api.seen.find(request => request.method === "PATCH")!.body), { hover: { fromMs: 12_500, toMs: 17_000 } });
    const long = await run(api, env.project.dir, env.config.dir, ["media", "edit", "cccccccc", "--game", GAME, "--hover", "10-20", "--json"]);
    assert.equal(long.code, 2);
    assert.match(JSON.parse(long.stdout).message, /3 to 6 seconds/);
    const rm = await run(api, env.project.dir, env.config.dir, ["media", "rm", "cccccccc", "--game", GAME, "--json"]);
    assert.equal(rm.code, 2, "an agent is asked for --yes before anything is removed");
    assert.equal(JSON.parse(rm.stdout).next, "opengame media rm cccccccc --yes");
    assert.ok(!api.seen.some(request => request.method === "DELETE"));
  } finally { await api.close(); await env.remove(); }
});

test("--main-trailer goes with the reservation and the patch, as a trailer, and never on an image", async () => {
  const video = item({ id: "cccccccc-0000-4000-8000-000000000003", slot: "video", durationMs: 58_000, stripNumber: 2 });
  const api = await mediaApi({ items: [video], verdict: "live" });
  const env = await setup({ "launch.mp4": mp4({ width: 1920, height: 1080, seconds: 30, fps: 60 }), "shot.png": png(1920, 1080) });
  try {
    const added = await run(api, env.project.dir, env.config.dir, ["media", "add", "launch.mp4", "--game", GAME, "--main-trailer", "--json"]);
    assert.equal(added.code, 0, added.stdout + added.stderr);
    const reserve = JSON.parse(api.seen.find(request => request.url.endsWith("/media/uploads"))!.body);
    assert.deepEqual([reserve.mainTrailer, reserve.trailer], [true, true]);
    const image = await run(api, env.project.dir, env.config.dir, ["media", "add", "shot.png", "--game", GAME, "--main-trailer", "--json"]);
    assert.equal(image.code, 2, image.stdout);
    assert.match(JSON.parse(image.stdout).message, /--main-trailer label a video/);
    const edited = await run(api, env.project.dir, env.config.dir, ["media", "edit", "cccccccc", "--game", GAME, "--main-trailer", "--json"]);
    assert.equal(edited.code, 0, edited.stdout);
    assert.deepEqual(JSON.parse(api.seen.find(request => request.method === "PATCH")!.body), { mainTrailer: true });
    const both = await run(api, env.project.dir, env.config.dir, ["media", "edit", "cccccccc", "--game", GAME, "--main-trailer", "--clear-trailer", "--json"]);
    assert.equal(both.code, 2, both.stdout);
  } finally { await api.close(); await env.remove(); }
});

test("banner set --wait makes the banner style Your own once it passes", async () => {
  const api = await mediaApi({ verdict: "live", bannerStyle: "classic" });
  const env = await setup({ "key-art.png": png(3840, 2160) });
  try {
    const result = await run(api, env.project.dir, env.config.dir, ["banner", "set", "key-art.png", "--game", GAME, "--wait", "--json"]);
    assert.equal(result.code, 0, result.stdout);
    assert.equal(api.bannerStyle(), "own");
    assert.equal(JSON.parse(result.stdout).data.message, "Your own banner is live on Der Koloss, and its banner style is now Your own.\nLinks shared from now on show a card built from it.");
    const share = await run(api, env.project.dir, env.config.dir, ["share-image", "set", "key-art.png", "--game", GAME, "--json"]);
    assert.equal(share.code, 1, "a 16:9 picture is not a share image");
    assert.equal(JSON.parse(share.stdout).code, "media.share_size");
  } finally { await api.close(); await env.remove(); }
});

test("a server from before these routes is named as that, with the Page tab to use instead", async () => {
  const api = await fakeApi((req, res) => { if (req.url === "/api/v1/status") reply(res, 200, { launched: true }); });
  const env = await setup({});
  try {
    const result = await run(api, env.project.dir, env.config.dir, ["media", "list", "--game", GAME, "--json"]);
    assert.equal(result.code, 5);
    assert.equal(JSON.parse(result.stdout).code, "media_unavailable");
  } finally { await api.close(); await env.remove(); }
});

test("a run that stopped part-way is picked up: only the parts storage does not hold are sent", async () => {
  const CLOUD_PART = 8 * 1024 * 1024;
  const trailer = mp4({ width: 1920, height: 1080, seconds: 30, fps: 30, padBytes: CLOUD_PART + 4096 });
  const sha256 = createHash("sha256").update(trailer).digest("hex");
  const id = "dddddddd-0000-4000-8000-000000000004";
  const api = await mediaApi({ items: [item({ id, slot: "video", state: "uploading", sha256 })] });
  api.stored.set(`${id}:1`, CLOUD_PART);
  const env = await setup({ "trailer.mp4": trailer });
  try {
    const result = await run(api, env.project.dir, env.config.dir, ["media", "add", "trailer.mp4", "--game", GAME, "--json"]);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.ok(!api.seen.some(request => request.url.endsWith("/media/uploads")), "nothing was reserved again");
    const puts = api.seen.filter(request => request.method === "PUT" && request.url.startsWith("/storage/"));
    assert.deepEqual(puts.map(request => request.url), [`/storage/${id}/2`]);
    assert.equal(Number(puts[0]!.headers["content-length"]), trailer.byteLength - CLOUD_PART);
    assert.ok(api.seen.some(request => request.url.endsWith(`/media/${id}/complete`)));
    assert.equal(JSON.parse(result.stdout).data.state, "checking");
  } finally { await api.close(); await env.remove(); }
});
