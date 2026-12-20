import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ServerResponse } from "node:http";
import { cleanEnv, events, fakeApi, reply, spawnCli, tempDir, token, type Handler } from "./shell";

/**
 * `opengame gui` against a stand-in for gui.opengame.io: what each action asks and prints,
 * that the filters reach the API under their own names, that `get` names its files by place,
 * asks for each picture with `?via=cli` and never writes over a file, and that none of it
 * asks opengame.io anything or sends a token. A set's gameplay clip gets the same cases: where
 * each list names it, and that `get --video` saves it by the same rules as a picture. No case
 * here reaches the real host: every run names the stand-in in OPENGAME_GUI_URL.
 */
const LICENSE = "Free to use, except reselling the pictures themselves.";
const HASH = { title: "f2d452a3a3b1bdbe", hud: "9d00db4e9765de73" };
const CLIP = "895d67374ab9224c";
/** The first twelve bytes of a WebP, which is what `get` reads to know it was sent one. */
const webp = (fill: number, length = 64) => Buffer.concat([Buffer.from("RIFF"), Buffer.from([length - 8, 0, 0, 0]), Buffer.from("WEBP"), Buffer.alloc(length - 12, fill)]);
/** The start of an MP4: a box length, then the box's name, "ftyp", in bytes 4 to 7. */
const mp4 = (fill: number, length = 64) => Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypisom"), Buffer.alloc(length - 12, fill)]);

/* The pictures' addresses name the real host on purpose. `get` asks the host it was pointed at
   for the address's path, so a case that reached gui.opengame.io would fail here, not pass. */
const screen = (set: string, name: string, label: string, type: string, hash: string) => ({ screen: name, label, type, type_label: label, category: "start", width: 1920, height: 1080,
  image: `https://gui.opengame.io/i/${set}/${name}.${hash}.1920.webp`, image_960: `https://gui.opengame.io/i/${set}/${name}.${hash}.960.webp`,
  image_480: `https://gui.opengame.io/i/${set}/${name}.${hash}.480.webp`, page: `https://opengame.io/gui?set=${set}&screen=${name}` });
const mossmarket = { set: "mossmarket-seasons", title: "Mossmarket Seasons", inspired_by: "Stardew Valley", franchise: "Story of Seasons", style: "pixel-art", style_label: "Pixel art",
  genres: ["simulation-management"], year: 2016, platforms: [], view: "Top down", look: "Warm 16-bit farming sim", screens_generated_with: "Nano Banana 2",
  screens: [screen("mossmarket-seasons", "title-screen", "Title Screen", "title", HASH.title), screen("mossmarket-seasons", "homestead-farming-hud", "Homestead Farming HUD", "hud", HASH.hud)],
  strip: "https://gui.opengame.io/i/mossmarket-seasons/strip.0123456789abcdef.160.webp", page: "https://opengame.io/gui?set=mossmarket-seasons", video: null, license: LICENSE };
/** A set's gameplay clip as the API sends one. Mossmarket Seasons has none; Harbor Dash has this. */
const clip = (set: string, from: string) => ({ mp4: `https://gui.opengame.io/v/${set}/${CLIP}.1080.mp4`, mp4_720: `https://gui.opengame.io/v/${set}/${CLIP}.720.mp4`,
  preview: `https://gui.opengame.io/v/${set}/${CLIP}.480.mp4`, poster: `https://gui.opengame.io/v/${set}/${CLIP}.poster.webp`, seconds: 6, width: 1920, height: 1080, audio: true,
  from_screen: from, page: `https://opengame.io/gui/set/${set}`, generated_with: "Veo 3.1 Fast" });
const harbor = { ...mossmarket, set: "harbor-dash", title: "Harbor Dash", inspired_by: "Mario Kart 8 Deluxe", franchise: "Mario Kart", style: "stylized-3d", style_label: "Stylized 3D", year: 2017,
  screens: [screen("harbor-dash", "title-screen", "Title Screen", "title", HASH.title), screen("harbor-dash", "race-hud", "Race HUD", "hud", HASH.hud)],
  strip: "https://gui.opengame.io/i/harbor-dash/strip.0123456789abcdef.160.webp", page: "https://opengame.io/gui?set=harbor-dash", video: clip("harbor-dash", "race-hud") };
const CLIP_NOTE = "Gameplay clips are AI generated footage in the style of their set, and are not footage of any released game.";
const videos = { note: CLIP_NOTE, total_sets: 177, offset: 0, limit: 2, license: LICENSE, results: [{ ...harbor, screens: 11, matching_screens: 11 }] };
const found = { total_screens: 24, total_sets: 23, offset: 0, limit: 2, license: LICENSE, results: [
  { set: "cavern-rope-descent", title: "Cavern Rope Descent", inspired_by: "Terraria", style: "pixel-art", year: 2011, ...screen("cavern-rope-descent", "inventory-and-crafting-grid", "Inventory & Crafting Grid", "shop", "b8f0f151fbdd3c01") },
  { set: "ink-after-closing", title: "Ink After Closing", inspired_by: "Undertale", style: "pixel-art", year: 2011, ...screen("ink-after-closing", "inventory-item-overlay", "Inventory Item Overlay", "inventory", "147e5b67ad86db78") }] };
const types = { sets: 1574, screens: 15112, categories: [{ category: "gear", label: "Gear", types: [{ type: "inventory", label: "Inventory", screens: 229 }, { type: "shop", label: "Shop and crafting", screens: 135 }] }],
  styles: [{ style: "pixel-art", label: "Pixel art" }], genres: [{ genre: "rpg", label: "RPG" }], platforms: ["PC", "Nintendo"], eras: ["1990s", "2000s"], views: ["First person", "Top down"] };

const picture = (res: ServerResponse, body: Buffer) => { res.setHeader("content-type", "image/webp"); res.end(body); };
const film = (res: ServerResponse, body: Buffer) => { res.setHeader("content-type", "video/mp4"); res.end(body); };
/** The stand-in's routes, with `extra` first so a case can answer one differently. */
const routes = (extra: Handler = () => {}): Handler => (req, res, body) => {
  extra(req, res, body);
  if (res.writableEnded) return;
  const url = req.url ?? "";
  if (url.startsWith("/v1/search")) return reply(res, 200, found);
  if (url.startsWith("/v1/sets?") || url === "/v1/sets") return reply(res, 200, { total_sets: 28, offset: 0, limit: 24, license: LICENSE,
    results: [{ ...mossmarket, screens: 10, matching_screens: 3 }] });
  if (url === "/v1/sets/mossmarket-seasons") return reply(res, 200, mossmarket);
  if (url === "/v1/sets/harbor-dash") return reply(res, 200, harbor);
  if (url.startsWith("/v1/videos")) return reply(res, 200, videos);
  if (url.startsWith("/v1/sets/")) return reply(res, 404, { error: "not_found", message: `No set "${url.slice("/v1/sets/".length)}". Search for one at /v1/sets?q=.` });
  if (url === "/v1/types") return reply(res, 200, types);
  if (url.startsWith("/i/mossmarket-seasons/title-screen.")) return picture(res, webp(1));
  if (url.startsWith("/i/mossmarket-seasons/homestead-farming-hud.")) return picture(res, webp(2, 96));
  if (url.startsWith("/i/harbor-dash/title-screen.")) return picture(res, webp(3));
  if (url.startsWith("/i/harbor-dash/race-hud.")) return picture(res, webp(4, 96));
  // Each of the clip's three files is a different length, so a case can tell which one was saved.
  if (url.startsWith(`/v/harbor-dash/${CLIP}.1080.mp4`)) return film(res, mp4(7, 128));
  if (url.startsWith(`/v/harbor-dash/${CLIP}.720.mp4`)) return film(res, mp4(8, 96));
  if (url.startsWith(`/v/harbor-dash/${CLIP}.480.mp4`)) return film(res, mp4(9, 64));
};

type Result = { type: string; command?: string; ok?: boolean; code?: string; message?: string; exitCode?: number; next?: string | null; retry?: string; retryAfterSeconds?: number; data?: Record<string, unknown> };
/** One run, as JSON. The launch question is left switched on (the package's test script turns
 * it off for every other suite), so a case can show that `gui` never asks it. */
async function gui(origin: string, args: string[], options: { cwd?: string; env?: Record<string, string | undefined> } = {}) {
  const run = await spawnCli(["gui", ...args, "--json"], { stdin: "closed", cwd: options.cwd,
    env: cleanEnv({ OPENGAME_GUI_URL: origin, NO_PROXY: "127.0.0.1", OPENGAME_SKILLS_AUTO: "0", OPENGAME_TEST_SKIP_LAUNCH_CHECK: undefined, ...options.env }) });
  assert.equal(run.hung, false, `opengame gui ${args.join(" ")} did not come back`);
  return { code: run.code, event: events(run.stdout).at(-1) as Result };
}
const lines = (event: Result) => String(event.data?.message).split("\n");

test("search sends the words and every filter under its own name, and prints a line a screen and the count last", async () => {
  const api = await fakeApi(routes());
  try {
    const out = await gui(api.origin, ["search", "pause", "menu", "--type", "inventory,shop", "--style", "pixel-art", "--genre", "rpg", "--platform", "Nintendo",
      "--era", "1990s", "--view", "Top down", "--limit", "2"]);
    assert.equal(out.code, 0, JSON.stringify(out.event));
    assert.equal(api.seen.length, 1);
    const asked = new URL(api.seen[0]!.url, api.origin);
    assert.equal(asked.pathname, "/v1/search");
    assert.deepEqual(Object.fromEntries(asked.searchParams), { q: "pause menu", type: "inventory,shop", style: "pixel-art", genre: "rpg", platform: "Nintendo", era: "1990s", view: "Top down", limit: "2" });
    assert.deepEqual(lines(out.event), [
      "Cavern Rope Descent: Inventory & Crafting Grid (shop, inspired by Terraria)  https://gui.opengame.io/i/cavern-rope-descent/inventory-and-crafting-grid.b8f0f151fbdd3c01.1920.webp",
      "Ink After Closing: Inventory Item Overlay (inventory, inspired by Undertale)  https://gui.opengame.io/i/ink-after-closing/inventory-item-overlay.147e5b67ad86db78.1920.webp",
      "2 of 24 screens that matched, in 23 sets. Next page: opengame gui search pause menu --type inventory,shop --style pixel-art --genre rpg --platform Nintendo --era 1990s --view 'Top down' --limit 2 --offset 2. Save one with opengame gui get <set> <screen>, the two names after /i/ in its address.",
    ]);
  } finally { await api.close(); }
});

test("--json is the API's own answer with a message added, under the command's name", async () => {
  const api = await fakeApi(routes());
  try {
    const out = await gui(api.origin, ["search", "inventory"]);
    assert.equal(out.event.type, "result");
    assert.equal(out.event.command, "gui");
    assert.equal(out.event.ok, true);
    const { message, ...rest } = out.event.data!;
    assert.equal(typeof message, "string");
    assert.deepEqual(rest, found);
    assert.equal(new URL(api.seen[0]!.url, api.origin).search, "?q=inventory");
  } finally { await api.close(); }
});

test("a person at a terminal gets the lines themselves", async () => {
  const api = await fakeApi(routes());
  try {
    const run = await spawnCli(["gui", "search", "inventory"], { tty: true, stdin: "open", env: cleanEnv({ OPENGAME_GUI_URL: api.origin, NO_PROXY: "127.0.0.1", NO_COLOR: "1", OPENGAME_SKILLS_AUTO: "0" }) });
    assert.equal(run.code, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /^Cavern Rope Descent: Inventory & Crafting Grid \(shop, inspired by Terraria\)  https:\/\/gui\.opengame\.io\/i\/cavern-rope-descent\//m);
    assert.match(run.stdout.trimEnd().split("\n").at(-1)!, /^2 of 24 screens that matched, in 23 sets\./);
  } finally { await api.close(); }
});

test("it asks opengame.io nothing and sends no token, signed in or not, before launch or after", async () => {
  const api = await fakeApi(routes());
  // A closed OpenGame: any command that asked the launch question here would exit 7.
  const site = await fakeApi((req, res) => { if (req.url === "/api/v1/status") reply(res, 200, { launched: false, access: null }); });
  try {
    for (const extra of [{}, { OPENGAME_TOKEN: token }]) {
      const out = await gui(api.origin, ["types"], { env: { OPENGAME_API_URL: site.origin, ...extra } });
      assert.equal(out.code, 0, JSON.stringify(out.event));
    }
    assert.deepEqual(site.seen, [], "opengame gui asked opengame.io something");
    for (const request of api.seen) {
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers.cookie, undefined);
      assert.ok(!Object.keys(request.headers).some(name => name.startsWith("x-opengame-")), "the usage headers are opengame.io's");
      assert.ok(!JSON.stringify(request.headers).includes(token));
    }
  } finally { await api.close(); await site.close(); }
});

test("a filter value the API did not understand is said, not passed over", async () => {
  const api = await fakeApi(routes((req, res) => {
    if (req.url?.startsWith("/v1/search")) reply(res, 200, { ...found, not_understood: ['type "inventry"'], hint: "See /v1/types." });
  }));
  try {
    const out = await gui(api.origin, ["search", "--type", "inventry"]);
    assert.equal(out.code, 0);
    assert.equal(lines(out.event).at(-2), 'Not understood, and left out of the search: type "inventry". opengame gui types lists every value.');
  } finally { await api.close(); }
});

test("the value the API thinks was meant is said beside what it did not understand", async () => {
  const api = await fakeApi(routes((req, res) => {
    if (req.url?.startsWith("/v1/sets")) reply(res, 200, { total_sets: 0, offset: 0, limit: 24, results: [], not_understood: ['type "inventry"', 'era "1970s"'], did_you_mean: { 'type "inventry"': "inventory" } });
  }));
  try {
    const out = await gui(api.origin, ["sets", "--type", "inventry", "--era", "1970s"]);
    assert.equal(out.code, 0);
    assert.equal(lines(out.event).at(-2), 'Not understood, and left out of the search: type "inventry" (did you mean inventory?), era "1970s". opengame gui types lists every value.');
  } finally { await api.close(); }
});

test("--category and --offset are sent as they are, a later page says which rows it is, and the last page offers no next", async () => {
  const api = await fakeApi(routes((req, res) => {
    if (req.url?.startsWith("/v1/search")) reply(res, 200, { ...found, total_screens: 26, offset: 24, limit: 24 });
    if (req.url?.startsWith("/v1/sets?")) reply(res, 200, { total_sets: 28, offset: 40, limit: 24, results: [] });
  }));
  try {
    const out = await gui(api.origin, ["search", "--category", "gear", "--offset", "24"]);
    assert.equal(out.code, 0, JSON.stringify(out.event));
    assert.deepEqual(Object.fromEntries(new URL(api.seen[0]!.url, api.origin).searchParams), { category: "gear", offset: "24" });
    assert.equal(lines(out.event).at(-1), "25 to 26 of 26 screens that matched, in 23 sets. Save one with opengame gui get <set> <screen>, the two names after /i/ in its address.");
    const past = await gui(api.origin, ["sets", "--offset", "40"]);
    assert.equal(lines(past.event).at(-1), "No sets past 40: 28 sets matched. Ask from an earlier --offset.");
  } finally { await api.close(); }
});

test("sets lists each set with its slug, its inspiration and its screens", async () => {
  const api = await fakeApi(routes());
  try {
    const out = await gui(api.origin, ["sets", "stardew", "--style", "pixel-art"]);
    assert.equal(out.code, 0, JSON.stringify(out.event));
    assert.equal(api.seen[0]!.url, "/v1/sets?q=stardew&style=pixel-art");
    assert.deepEqual(lines(out.event), ["Mossmarket Seasons (mossmarket-seasons), inspired by Stardew Valley, 10 screens, 3 matching",
      "1 of 28 sets that matched. Next page: opengame gui sets stardew --style pixel-art --offset 1. See a set's screens with opengame gui set <slug>, the name in brackets."]);
  } finally { await api.close(); }
});

test("set lists every screen in order, with its type, label, name and picture address", async () => {
  const api = await fakeApi(routes());
  try {
    const out = await gui(api.origin, ["set", "Mossmarket-Seasons"]);
    assert.equal(out.code, 0, JSON.stringify(out.event));
    assert.equal(api.seen[0]!.url, "/v1/sets/mossmarket-seasons");
    assert.deepEqual(lines(out.event), [
      "Mossmarket Seasons (mossmarket-seasons), inspired by Stardew Valley. Pixel art, 2016, 2 screens.",
      `01  title  Title Screen (title-screen)  https://gui.opengame.io/i/mossmarket-seasons/title-screen.${HASH.title}.1920.webp`,
      `02  hud    Homestead Farming HUD (homestead-farming-hud)  https://gui.opengame.io/i/mossmarket-seasons/homestead-farming-hud.${HASH.hud}.1920.webp`,
      "UI generated with Nano Banana 2.",
      "Save them all with opengame gui get mossmarket-seasons, or one with opengame gui get mossmarket-seasons <screen>, the name in brackets.",
    ]);
    assert.equal(out.event.next, "opengame gui get mossmarket-seasons");
  } finally { await api.close(); }
});

test("a set the database does not have says how to find one, and a missing or malformed name asks nothing", async () => {
  const api = await fakeApi(routes());
  try {
    const missing = await gui(api.origin, ["set", "no-such-set"]);
    assert.equal(missing.code, 2);
    assert.equal(missing.event.code, "gui_not_found");
    assert.equal(missing.event.message, "The Game UI Database has no set named no-such-set. Find one with opengame gui sets <words>.");
    assert.equal(missing.event.next, "opengame gui sets");
    const before = api.seen.length;
    for (const args of [["set"], ["set", "../catalogue.json"], ["get"], ["set", "a", "b"], ["types", "extra"], ["nope"], []]) {
      const out = await gui(api.origin, args);
      assert.equal(out.code, 2, args.join(" "));
      assert.equal(out.event.code, "arguments", args.join(" "));
    }
    assert.equal(api.seen.length, before, "a refused command line still asked the host");
  } finally { await api.close(); }
});

test("types prints every value under the flag that takes it, with the counts the API has", async () => {
  const api = await fakeApi(routes());
  try {
    const out = await gui(api.origin, ["types"]);
    assert.equal(out.code, 0, JSON.stringify(out.event));
    assert.deepEqual(api.seen.map(request => request.url), ["/v1/types"]);
    assert.deepEqual(lines(out.event), [
      "1574 sets, 15112 screens. Each list is what one flag of opengame gui search and opengame gui sets takes. Several values separated by commas match any of them.",
      "", "--type", "  Gear", "    inventory  Inventory          229 screens", "    shop       Shop and crafting  135 screens",
      "", "--style", "  pixel-art  Pixel art", "", "--genre", "  rpg  RPG", "", "--platform", "  PC, Nintendo", "", "--era", "  1990s, 2000s", "", "--view", "  First person, Top down"]);
    const { message: _message, ...rest } = out.event.data!;
    assert.deepEqual(rest, types);
  } finally { await api.close(); }
});

test("get saves one screen under its place in the set, at the width asked, with via=cli on the request", async () => {
  const api = await fakeApi(routes());
  const home = await tempDir("og-gui-");
  try {
    const out = await gui(api.origin, ["get", "mossmarket-seasons", "homestead-farming-hud", "--out", "refs", "--size", "480"], { cwd: home.dir });
    assert.equal(out.code, 0, JSON.stringify(out.event));
    assert.deepEqual(api.seen.map(request => request.url), ["/v1/sets/mossmarket-seasons", `/i/mossmarket-seasons/homestead-farming-hud.${HASH.hud}.480.webp?via=cli`]);
    const file = join(home.dir, "refs", "02-homestead-farming-hud.webp");
    assert.deepEqual(await readdir(join(home.dir, "refs")), ["02-homestead-farming-hud.webp"]);
    assert.ok((await readFile(file)).equals(webp(2, 96)));
    const data = out.event.data as { files: Record<string, unknown>[]; bytes: number; size: number; directory: string; message: string; license: string; generated_with: unknown };
    assert.deepEqual(data.files, [{ name: "02-homestead-farming-hud.webp", file, screen: "homestead-farming-hud", label: "Homestead Farming HUD", type: "hud",
      image: `${api.origin}/i/mossmarket-seasons/homestead-farming-hud.${HASH.hud}.480.webp`, bytes: 96 }]);
    assert.equal(data.bytes, 96);
    assert.equal(data.size, 480);
    assert.equal(data.directory, join(home.dir, "refs"));
    assert.equal(data.license, LICENSE);
    assert.deepEqual(data.generated_with, { screens: "Nano Banana 2", video: null });
    assert.deepEqual(data.message.split("\n"), [`Saved 1 screen of Mossmarket Seasons (inspired by Stardew Valley) to ${join(home.dir, "refs")} at 480 pixels wide, 96 bytes in all:`,
      "  02-homestead-farming-hud.webp  96 bytes", "", "The screens were generated with Nano Banana 2.", LICENSE]);
  } finally { await api.close(); await home.remove(); }
});

test("get with no screen saves the whole set, full size, into a folder named after it", async () => {
  const api = await fakeApi(routes());
  const home = await tempDir("og-gui-");
  try {
    const out = await gui(api.origin, ["get", "mossmarket-seasons"], { cwd: home.dir });
    assert.equal(out.code, 0, JSON.stringify(out.event));
    assert.deepEqual(api.seen.map(request => request.url).sort(), [`/i/mossmarket-seasons/homestead-farming-hud.${HASH.hud}.1920.webp?via=cli`,
      `/i/mossmarket-seasons/title-screen.${HASH.title}.1920.webp?via=cli`, "/v1/sets/mossmarket-seasons"]);
    assert.deepEqual((await readdir(join(home.dir, "mossmarket-seasons"))).sort(), ["01-title-screen.webp", "02-homestead-farming-hud.webp"]);
    assert.ok((await readFile(join(home.dir, "mossmarket-seasons", "01-title-screen.webp"))).equals(webp(1)));
    assert.equal((out.event.data as { bytes: number }).bytes, 64 + 96);
  } finally { await api.close(); await home.remove(); }
});

test("get never writes over a file: the one there is left as it was, nothing is downloaded and nothing else is left behind", async () => {
  const api = await fakeApi(routes());
  const home = await tempDir("og-gui-");
  try {
    assert.equal((await gui(api.origin, ["get", "mossmarket-seasons", "homestead-farming-hud"], { cwd: home.dir })).code, 0);
    const folder = join(home.dir, "mossmarket-seasons"), mine = join(folder, "02-homestead-farming-hud.webp");
    await writeFile(mine, "mine");
    const before = api.seen.length;
    const out = await gui(api.origin, ["get", "mossmarket-seasons"], { cwd: home.dir });
    assert.equal(out.code, 2);
    assert.equal(out.event.code, "gui_file_exists");
    assert.match(out.event.message!, /02-homestead-farming-hud\.webp already exists, and opengame gui get never writes over a file\. Choose another folder with --out/);
    assert.equal(await readFile(mine, "utf8"), "mine");
    // 01 was claimed before 02 was found taken, and is removed again, so a second run is not refused by the first.
    assert.deepEqual(await readdir(folder), ["02-homestead-farming-hud.webp"]);
    assert.deepEqual(api.seen.slice(before).map(request => request.url), ["/v1/sets/mossmarket-seasons"]);
  } finally { await api.close(); await home.remove(); }
});

test("get refuses a width the host does not have before asking anything, and a screen the set does not have by naming its screens", async () => {
  const api = await fakeApi(routes());
  const home = await tempDir("og-gui-");
  try {
    const size = await gui(api.origin, ["get", "mossmarket-seasons", "--size", "640"], { cwd: home.dir });
    assert.equal(size.code, 2);
    assert.equal(size.event.code, "invalid_flag");
    assert.equal(size.event.message, "Use --size 1920, 960 or 480, the picture's width in pixels.");
    assert.deepEqual(api.seen, []);
    const missing = await gui(api.origin, ["get", "mossmarket-seasons", "credits"], { cwd: home.dir });
    assert.equal(missing.code, 2);
    assert.equal(missing.event.code, "gui_not_found");
    assert.equal(missing.event.message, "The set mossmarket-seasons has no screen named credits. Its screens are: title-screen, homestead-farming-hud.");
    assert.equal(missing.event.next, "opengame gui set mossmarket-seasons");
    assert.deepEqual(await readdir(home.dir), [], "a refused get made a folder");
  } finally { await api.close(); await home.remove(); }
});

test("a picture that fails, or is not a picture, leaves nothing: not its own file, not the ones saved before it, not the folder", async () => {
  for (const [answer, code, exit] of [
    [(res: ServerResponse) => reply(res, 500, { error: "internal_error" }), "api_error", 5],
    // A proxy's sign-in page answers 200 too; it must not be saved under a .webp name.
    [(res: ServerResponse) => { res.setHeader("content-type", "text/html"); res.end("<!doctype html><title>Sign in</title>".padEnd(64)); }, "invalid_response", 5],
    [(res: ServerResponse) => reply(res, 429, { error: "rate_limited", message: "Too many requests." }, { "retry-after": "60" }), "rate_limited", 4],
  ] as const) {
    const api = await fakeApi(routes((req, res) => { if (req.url?.startsWith("/i/mossmarket-seasons/homestead-farming-hud.")) answer(res); }));
    const home = await tempDir("og-gui-");
    try {
      const out = await gui(api.origin, ["get", "mossmarket-seasons"], { cwd: home.dir });
      assert.equal(out.event.code, code);
      assert.equal(out.code, exit, code);
      // Not the pictures, and not the folder this run made for them either.
      assert.deepEqual(await readdir(home.dir), [], `${code} left something behind`);
    } finally { await api.close(); await home.remove(); }
  }
});

test("an address that is not the set's own picture is refused, and a screen name that could leave the folder never reaches a path", async () => {
  for (const broken of [
    { ...mossmarket, screens: [{ ...mossmarket.screens[0]!, image: "https://gui.opengame.io/v1/types" }] },
    { ...mossmarket, screens: [{ ...mossmarket.screens[0]!, image: `https://gui.opengame.io/i/another-set/title-screen.${HASH.title}.1920.webp` }] },
    { ...mossmarket, screens: [{ ...mossmarket.screens[0]!, screen: "../../escape" }] },
  ]) {
    const api = await fakeApi((req, res) => { if (req.url === "/v1/sets/mossmarket-seasons") reply(res, 200, broken); });
    const home = await tempDir("og-gui-");
    try {
      const out = await gui(api.origin, ["get", "mossmarket-seasons"], { cwd: home.dir });
      assert.equal(out.code, 5);
      assert.equal(out.event.code, "invalid_response");
      assert.deepEqual(api.seen.map(request => request.url), ["/v1/sets/mossmarket-seasons"]);
      assert.deepEqual(await readdir(home.dir), []);
    } finally { await api.close(); await home.remove(); }
  }
});

test("too many requests exits 4 and says to wait a minute", async () => {
  const api = await fakeApi((_req, res) => reply(res, 429, { error: "rate_limited", message: "Too many requests from this address in the last minute." }, { "retry-after": "60" }));
  try {
    const out = await gui(api.origin, ["search", "inventory"]);
    assert.equal(out.code, 4);
    assert.equal(out.event.code, "rate_limited");
    assert.equal(out.event.retry, "later");
    assert.equal(out.event.retryAfterSeconds, 60);
    assert.match(out.event.message!, /Wait a minute, then run the same command again\./);
  } finally { await api.close(); }
});

test("a host that cannot be reached is the network error, naming the host and never opengame.io's API", async () => {
  const out = await gui("http://127.0.0.1:9", ["types"]);
  assert.equal(out.code, 5);
  assert.equal(out.event.code, "network");
  assert.equal(out.event.message, "Could not reach the Game UI Database at http://127.0.0.1:9. Check your connection, HTTPS_PROXY and OPENGAME_GUI_URL, then try again.");
});

test("OPENGAME_GUI_URL is an HTTPS origin or this machine, and anything else is refused before a request", async () => {
  for (const origin of ["http://gui.opengame.io", "https://gui.opengame.io/v1", "https://user:secret@gui.opengame.io", "ftp://127.0.0.1", "not a url"]) {
    const out = await gui(origin, ["types"]);
    assert.equal(out.code, 2, origin);
    assert.equal(out.event.code, "api_origin", origin);
    assert.ok(!JSON.stringify(out.event).includes("secret"));
  }
});

test("what the host says is printed as text: an escape or a line break in a title does not reach the terminal", async () => {
  const api = await fakeApi(routes((req, res) => {
    if (req.url?.startsWith("/v1/search")) reply(res, 200, { ...found, results: [{ ...found.results[0]!, title: "Cavern\u001b[2J\nRope: forged row (hud)  https://example.com/x.webp" }] });
  }));
  try {
    const out = await gui(api.origin, ["search", "inventory"]);
    assert.equal(out.code, 0);
    const rows = lines(out.event);
    assert.equal(rows.length, 2, "a line break in a title made a row of its own");
    assert.ok(!rows[0]!.includes("\u001b"));
    assert.match(rows[0]!, /^Cavern Rope: forged row/);
  } finally { await api.close(); }
});

test("set names the gameplay clip on a line of its own, with its length and its 1080p address, and --json keeps the API's video", async () => {
  const api = await fakeApi(routes());
  try {
    const out = await gui(api.origin, ["set", "harbor-dash"]);
    assert.equal(out.code, 0, JSON.stringify(out.event));
    assert.deepEqual(lines(out.event), [
      "Harbor Dash (harbor-dash), inspired by Mario Kart 8 Deluxe. Stylized 3D, 2017, 2 screens.",
      `01  title  Title Screen (title-screen)  https://gui.opengame.io/i/harbor-dash/title-screen.${HASH.title}.1920.webp`,
      `02  hud    Race HUD (race-hud)  https://gui.opengame.io/i/harbor-dash/race-hud.${HASH.hud}.1920.webp`,
      `Gameplay clip, 6 seconds, generated with Veo 3.1 Fast  https://gui.opengame.io/v/harbor-dash/${CLIP}.1080.mp4`,
      "UI generated with Nano Banana 2.",
      "Save them all with opengame gui get harbor-dash, or one with opengame gui get harbor-dash <screen>, the name in brackets. Add --video for the clip too, or --video-only for the clip alone.",
    ]);
    // Every field the host sent, the ones this CLI never reads included.
    assert.deepEqual(out.event.data!.video, clip("harbor-dash", "race-hud"));
    // A set with none keeps its null, and gets no line about a clip (the case above this one lists its lines).
    const none = await gui(api.origin, ["set", "mossmarket-seasons"]);
    assert.equal(none.event.data!.video, null);
    assert.ok(!lines(none.event).some(line => /clip|video/i.test(line)));
  } finally { await api.close(); }
});

test("--has-video sends has_video=1 to search and to sets, and each list marks a set that has a clip", async () => {
  const api = await fakeApi(routes((req, res) => {
    if (req.url?.startsWith("/v1/search")) reply(res, 200, { ...found, results: [{ ...found.results[0]!, video: clip("cavern-rope-descent", "inventory-and-crafting-grid") }, { ...found.results[1]!, video: null }] });
    if (req.url?.startsWith("/v1/sets?")) reply(res, 200, { total_sets: 177, offset: 0, limit: 24, license: LICENSE, results: [{ ...harbor, screens: 11, matching_screens: 11 }, { ...mossmarket, screens: 10 }] });
  }));
  try {
    const search = await gui(api.origin, ["search", "inventory", "--has-video", "--style", "pixel-art"]);
    assert.equal(search.code, 0, JSON.stringify(search.event));
    assert.deepEqual(Object.fromEntries(new URL(api.seen[0]!.url, api.origin).searchParams), { q: "inventory", style: "pixel-art", has_video: "1" });
    // In the brackets, so the picture's address is still the last thing on the row.
    assert.deepEqual(lines(search.event).slice(0, 2), [
      "Cavern Rope Descent: Inventory & Crafting Grid (shop, inspired by Terraria, video)  https://gui.opengame.io/i/cavern-rope-descent/inventory-and-crafting-grid.b8f0f151fbdd3c01.1920.webp",
      "Ink After Closing: Inventory Item Overlay (inventory, inspired by Undertale)  https://gui.opengame.io/i/ink-after-closing/inventory-item-overlay.147e5b67ad86db78.1920.webp"]);
    assert.deepEqual((search.event.data!.results as { video: unknown }[])[0]!.video, clip("cavern-rope-descent", "inventory-and-crafting-grid"));
    const sets = await gui(api.origin, ["sets", "--has-video"]);
    assert.equal(sets.code, 0, JSON.stringify(sets.event));
    assert.equal(api.seen[1]!.url, "/v1/sets?has_video=1");
    assert.deepEqual(lines(sets.event), ["Harbor Dash (harbor-dash), inspired by Mario Kart 8 Deluxe, 11 screens (video)", "Mossmarket Seasons (mossmarket-seasons), inspired by Stardew Valley, 10 screens",
      "2 of 177 sets that matched. Next page: opengame gui sets --has-video --offset 2. See a set's screens with opengame gui set <slug>, the name in brackets."]);
    // Without the flag the parameter is not sent at all: the API reads its absence as "every set".
    await gui(api.origin, ["sets", "kart"]);
    assert.equal(api.seen[2]!.url, "/v1/sets?q=kart");
  } finally { await api.close(); }
});

test("videos lists the sets that have a clip, with the filters sets takes: title, slug, length and the 1080p address", async () => {
  const api = await fakeApi(routes());
  try {
    const out = await gui(api.origin, ["videos", "kart", "racing", "--style", "stylized-3d", "--limit", "2"]);
    assert.equal(out.code, 0, JSON.stringify(out.event));
    assert.deepEqual(api.seen.map(request => request.url), ["/v1/videos?q=kart+racing&style=stylized-3d&limit=2"]);
    assert.deepEqual(lines(out.event), [`Harbor Dash (harbor-dash), 6 seconds  https://gui.opengame.io/v/harbor-dash/${CLIP}.1080.mp4`,
      "1 of 177 sets with a gameplay clip that matched. Next page: opengame gui videos kart racing --style stylized-3d --limit 2 --offset 1. Save a clip with opengame gui get <slug> --video-only, the name in brackets.", CLIP_NOTE]);
    const { message: _message, ...rest } = out.event.data!;
    assert.deepEqual(rest, videos);
  } finally { await api.close(); }
});

test("get --video saves the clip beside the pictures as <set>-gameplay.mp4, 1080p, with via=cli on its request", async () => {
  const api = await fakeApi(routes());
  const home = await tempDir("og-gui-");
  try {
    const out = await gui(api.origin, ["get", "harbor-dash", "--video"], { cwd: home.dir });
    assert.equal(out.code, 0, JSON.stringify(out.event));
    assert.deepEqual(api.seen.map(request => request.url).sort(), [`/i/harbor-dash/race-hud.${HASH.hud}.1920.webp?via=cli`, `/i/harbor-dash/title-screen.${HASH.title}.1920.webp?via=cli`,
      `/v/harbor-dash/${CLIP}.1080.mp4?via=cli`, "/v1/sets/harbor-dash"]);
    const folder = join(home.dir, "harbor-dash");
    assert.deepEqual((await readdir(folder)).sort(), ["01-title-screen.webp", "02-race-hud.webp", "harbor-dash-gameplay.mp4"]);
    assert.ok((await readFile(join(folder, "harbor-dash-gameplay.mp4"))).equals(mp4(7, 128)));
    const data = out.event.data as { files: { name: string }[]; video: Record<string, unknown>; bytes: number; message: string };
    // `files` is the pictures, as it was before clips; the clip has a key of its own.
    assert.deepEqual(data.files.map(file => file.name), ["01-title-screen.webp", "02-race-hud.webp"]);
    assert.deepEqual(data.video, { name: "harbor-dash-gameplay.mp4", file: join(folder, "harbor-dash-gameplay.mp4"), quality: "1080p", seconds: 6,
      video: `${api.origin}/v/harbor-dash/${CLIP}.1080.mp4`, bytes: 128 });
    assert.equal(data.bytes, 64 + 96 + 128);
    assert.deepEqual(data.message.split("\n"), [
      `Saved 2 screens and the gameplay clip of Harbor Dash (inspired by Mario Kart 8 Deluxe) to ${folder}, the pictures 1920 pixels wide and the clip at 1080p, 288 bytes in all:`,
      "  01-title-screen.webp      64 bytes", "  02-race-hud.webp          96 bytes", "  harbor-dash-gameplay.mp4  128 bytes", "",
      "The screens were generated with Nano Banana 2.", "The clip is AI generated footage made with Veo 3.1 Fast in the style of the set, not footage of a released game.", LICENSE]);
    // One screen and the clip: the screen keeps its place in its name.
    const one = await gui(api.origin, ["get", "harbor-dash", "race-hud", "--video", "--out", "one"], { cwd: home.dir });
    assert.equal(one.code, 0, JSON.stringify(one.event));
    assert.deepEqual((await readdir(join(home.dir, "one"))).sort(), ["02-race-hud.webp", "harbor-dash-gameplay.mp4"]);
    // Without the flag the clip is neither asked for nor named in the result.
    const before = api.seen.length;
    const plain = await gui(api.origin, ["get", "harbor-dash", "--out", "plain"], { cwd: home.dir });
    assert.equal(plain.code, 0);
    assert.ok(!api.seen.slice(before).some(request => request.url.startsWith("/v/")));
    assert.ok(!("video" in plain.event.data!));
  } finally { await api.close(); await home.remove(); }
});

test("get --video-only saves the clip and no picture, and --size picks the 1080p file, the 720p one or the preview", async () => {
  const api = await fakeApi(routes());
  const home = await tempDir("og-gui-");
  try {
    for (const [size, height, file, body] of [[[], "1080", "harbor-dash-gameplay.mp4", mp4(7, 128)], [["--size", "960"], "720", "harbor-dash-gameplay-720p.mp4", mp4(8, 96)],
      [["--size", "480"], "480", "harbor-dash-gameplay-480p.mp4", mp4(9, 64)]] as const) {
      const before = api.seen.length;
      const out = await gui(api.origin, ["get", "harbor-dash", "--video-only", "--out", `clip-${height}`, ...size], { cwd: home.dir });
      assert.equal(out.code, 0, JSON.stringify(out.event));
      assert.deepEqual(api.seen.slice(before).map(request => request.url), ["/v1/sets/harbor-dash", `/v/harbor-dash/${CLIP}.${height}.mp4?via=cli`]);
      const folder = join(home.dir, `clip-${height}`);
      assert.deepEqual(await readdir(folder), [file]);
      assert.ok((await readFile(join(folder, file))).equals(body));
      const data = out.event.data as { files: unknown[]; video: { quality: string; bytes: number }; bytes: number; message: string };
      assert.deepEqual(data.files, []);
      assert.equal(data.video.quality, `${height}p`);
      assert.equal(data.bytes, body.length);
      assert.deepEqual(data.message.split("\n"), [`Saved the gameplay clip of Harbor Dash (inspired by Mario Kart 8 Deluxe) to ${folder} at ${height}p, ${body.length} bytes in all:`,
        `  ${file}  ${body.length} bytes`, "", "The clip is AI generated footage made with Veo 3.1 Fast in the style of the set, not footage of a released game.", LICENSE]);
    }
    // The clip alone is the set's, so a screen beside --video-only is a contradiction, refused before anything is asked.
    const before = api.seen.length;
    const both = await gui(api.origin, ["get", "harbor-dash", "race-hud", "--video-only"], { cwd: home.dir });
    assert.equal(both.code, 2);
    assert.equal(both.event.code, "arguments");
    assert.equal(api.seen.length, before);
  } finally { await api.close(); await home.remove(); }
});

test("get never writes over a clip either: the file there is left as it was and nothing is downloaded", async () => {
  const api = await fakeApi(routes());
  const home = await tempDir("og-gui-");
  try {
    assert.equal((await gui(api.origin, ["get", "harbor-dash", "--video-only"], { cwd: home.dir })).code, 0);
    const folder = join(home.dir, "harbor-dash"), mine = join(folder, "harbor-dash-gameplay.mp4");
    await writeFile(mine, "mine");
    for (const flag of ["--video", "--video-only"]) {
      const before = api.seen.length;
      const out = await gui(api.origin, ["get", "harbor-dash", flag], { cwd: home.dir });
      assert.equal(out.code, 2, flag);
      assert.equal(out.event.code, "gui_file_exists", flag);
      assert.match(out.event.message!, /harbor-dash-gameplay\.mp4 already exists, and opengame gui get never writes over a file\. Choose another folder with --out/);
      assert.equal(await readFile(mine, "utf8"), "mine");
      // With --video the two pictures were claimed before the clip was found taken, and are removed again.
      assert.deepEqual(await readdir(folder), ["harbor-dash-gameplay.mp4"], flag);
      assert.deepEqual(api.seen.slice(before).map(request => request.url), ["/v1/sets/harbor-dash"], flag);
    }
  } finally { await api.close(); await home.remove(); }
});

test("a clip that fails, is not an MP4 or is larger than a clip is refused and leaves nothing, the pictures saved before it included", async () => {
  for (const [answer, code, exit] of [
    [(res: ServerResponse) => reply(res, 500, { error: "internal_error" }), "api_error", 5],
    // A proxy's sign-in page answers 200 too; it must not be saved under an .mp4 name.
    [(res: ServerResponse) => { res.setHeader("content-type", "video/mp4"); res.end("<!doctype html><title>Sign in</title>".padEnd(64)); }, "invalid_response", 5],
    // A WebP is a real file and the wrong one: the check is for an MP4, not for "something binary".
    [(res: ServerResponse) => film(res, webp(1)), "invalid_response", 5],
    [(res: ServerResponse) => film(res, mp4(0, 60 * 1024 * 1024 + 1)), "invalid_response", 5],
    [(res: ServerResponse) => reply(res, 429, { error: "rate_limited", message: "Too many requests." }, { "retry-after": "60" }), "rate_limited", 4],
  ] as const) {
    const api = await fakeApi(routes((req, res) => { if (req.url?.startsWith("/v/harbor-dash/")) answer(res); }));
    const home = await tempDir("og-gui-");
    try {
      for (const flag of ["--video", "--video-only"]) {
        const out = await gui(api.origin, ["get", "harbor-dash", flag], { cwd: home.dir });
        assert.equal(out.event.code, code, flag);
        assert.equal(out.code, exit, `${code} ${flag}`);
        assert.deepEqual(await readdir(home.dir), [], `${code} ${flag} left something behind`);
      }
    } finally { await api.close(); await home.remove(); }
  }
});

test("a clip address that is not the set's own file at the size asked is refused before anything is made", async () => {
  const own = clip("harbor-dash", "race-hud");
  for (const video of [
    { ...own, mp4: "https://gui.opengame.io/v1/types" },
    { ...own, mp4: `https://gui.opengame.io/v/another-set/${CLIP}.1080.mp4` },
    { ...own, mp4: `https://gui.opengame.io/v/harbor-dash/../../i/harbor-dash/${CLIP}.1080.mp4` },
    // The 720p file under the 1080p name would be saved as the wrong size.
    { ...own, mp4: own.mp4_720 },
    { ...own, mp4: undefined },
  ]) {
    const api = await fakeApi((req, res) => { if (req.url === "/v1/sets/harbor-dash") reply(res, 200, { ...harbor, video }); });
    const home = await tempDir("og-gui-");
    try {
      const out = await gui(api.origin, ["get", "harbor-dash", "--video"], { cwd: home.dir });
      assert.equal(out.code, 5, JSON.stringify(video.mp4));
      assert.equal(out.event.code, "invalid_response");
      assert.deepEqual(api.seen.map(request => request.url), ["/v1/sets/harbor-dash"]);
      assert.deepEqual(await readdir(home.dir), []);
    } finally { await api.close(); await home.remove(); }
  }
});

test("a set with no clip: --video still saves the pictures, exits 0 and says how to find a set that has one; --video-only has nothing to save", async () => {
  const api = await fakeApi(routes());
  const home = await tempDir("og-gui-");
  try {
    const out = await gui(api.origin, ["get", "mossmarket-seasons", "--video"], { cwd: home.dir });
    assert.equal(out.code, 0, JSON.stringify(out.event));
    assert.deepEqual((await readdir(join(home.dir, "mossmarket-seasons"))).sort(), ["01-title-screen.webp", "02-homestead-farming-hud.webp"]);
    const data = out.event.data as { video: unknown; bytes: number; message: string };
    assert.equal(data.video, null);
    assert.equal(data.bytes, 64 + 96);
    assert.deepEqual(data.message.split("\n").slice(-4), ["",
      "Mossmarket Seasons has no gameplay clip, so only its pictures were saved. Find sets that have one with opengame gui sets --has-video.", "The screens were generated with Nano Banana 2.", LICENSE]);
    assert.equal(out.event.next, "opengame gui sets --has-video");
    assert.ok(!api.seen.some(request => request.url.startsWith("/v/")));
    const before = api.seen.length;
    const only = await gui(api.origin, ["get", "mossmarket-seasons", "--video-only", "--out", "clip"], { cwd: home.dir });
    assert.equal(only.code, 2);
    assert.equal(only.event.code, "gui_not_found");
    assert.equal(only.event.message, "The set mossmarket-seasons has no gameplay clip, so nothing was saved. Find sets that have one with opengame gui sets --has-video.");
    assert.equal(only.event.next, "opengame gui sets --has-video");
    assert.deepEqual(api.seen.slice(before).map(request => request.url), ["/v1/sets/mossmarket-seasons"]);
    assert.deepEqual(await readdir(home.dir), ["mossmarket-seasons"], "a refused --video-only made a folder");
  } finally { await api.close(); await home.remove(); }
});

/* `library`, the one action that signs in: the token goes to opengame.io and nowhere else. */

test("library reads this account's saves from opengame.io with its token, and never sends the token to the database's host", async () => {
  const api = await fakeApi(routes());
  const site = await fakeApi((req, res) => {
    if (req.url === "/api/v1/gui/library") return reply(res, 200, { saves: [
      { set: "harbor-dash", screen: "race-hud", title: "Harbor Dash", inspired_by: "Mario Kart 8 Deluxe", label: "Race HUD" },
      { set: "mossmarket-seasons", screen: null, title: "Mossmarket Seasons", inspired_by: "Stardew Valley" },
      { set: "harbor-dash", screen: null, title: "Harbor Dash", inspired_by: "Mario Kart 8 Deluxe" },
    ] });
  });
  try {
    const out = await gui(api.origin, ["library"], { env: { OPENGAME_API_URL: site.origin, OPENGAME_TOKEN: token } });
    assert.equal(out.code, 0, JSON.stringify(out.event));
    assert.deepEqual(site.seen.map(request => request.url), ["/api/v1/gui/library"]);
    assert.equal(site.seen[0]!.headers.authorization, `Bearer ${token}`);
    assert.deepEqual(api.seen, [], "the library was asked of the picture host, which must never see the token");
    assert.deepEqual(lines(out.event), [
      "Harbor Dash (harbor-dash), inspired by Mario Kart 8 Deluxe: the whole set",
      "  Race HUD (race-hud)",
      "Mossmarket Seasons (mossmarket-seasons), inspired by Stardew Valley: the whole set",
      "2 sets and 1 screen saved. See a set's screens with opengame gui set <slug>, or save its pictures with opengame gui get <slug> [screen], the names in brackets.",
    ]);
    assert.equal(out.event.data?.sets, 2);
    assert.equal(out.event.data?.screens, 1);
  } finally { await api.close(); await site.close(); }
});

test("library signed out says how to sign in and asks nobody anything; an empty one says how to fill it", async () => {
  const api = await fakeApi(routes());
  const site = await fakeApi((req, res) => { if (req.url === "/api/v1/gui/library") reply(res, 200, { saves: [] }); });
  try {
    const out = await gui(api.origin, ["library"], { env: { OPENGAME_API_URL: site.origin, OPENGAME_TOKEN: undefined, XDG_CONFIG_HOME: await tempDir("gui-library") } });
    assert.equal(out.code, 3, JSON.stringify(out.event));
    assert.equal(out.event.code, "not_signed_in");
    assert.equal(out.event.next, "opengame login");
    assert.deepEqual(site.seen, []);
    const empty = await gui(api.origin, ["library"], { env: { OPENGAME_API_URL: site.origin, OPENGAME_TOKEN: token } });
    assert.equal(empty.code, 0, JSON.stringify(empty.event));
    assert.match(lines(empty.event).at(-1)!, /^Your library is empty\./);
    assert.deepEqual(api.seen, []);
  } finally { await api.close(); await site.close(); }
});

test("the next page's command quotes a word so a shell repeats it exactly", async () => {
  const api = await fakeApi(routes());
  try {
    const out = await gui(api.origin, ["search", "it's", "$5!", "--view", "Top down"]);
    assert.equal(out.code, 0, JSON.stringify(out.event));
    assert.match(lines(out.event).at(-1)!, /Next page: opengame gui search 'it'\\''s' '\$5!' --view 'Top down' --offset 2\./);
  } finally { await api.close(); }
});
