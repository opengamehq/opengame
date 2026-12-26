import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cleanEnv, events, fakeApi, reply, spawnCli, tempDir, token, type Handler } from "./shell";

/**
 * `opengame characters` against a stand-in for characters.opengame.io. How the host is read and
 * how files are saved is shared with `opengame gui`, whose tests ask that at length
 * (open-database.ts, gui.test.ts), so this asks what is this command's own: what each action
 * sends and prints, that `get` saves the character it was asked for and nothing of another's,
 * and that only `library` signs in, and only to opengame.io.
 */
const HASH = "f2d452a3a3b1bdbe";
const HOST = "https://characters.opengame.io";
const glb = (fill: number, length = 64) => Buffer.concat([Buffer.from("glTF"), Buffer.alloc(length - 4, fill)]);
const zipped = Buffer.concat([Buffer.from("PK\u0003\u0004"), Buffer.alloc(40, 3)]);
const fbx = Buffer.concat([Buffer.from("Kaydara FBX Binary  \0"), Buffer.alloc(40, 4)]);
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([56, 0, 0, 0]), Buffer.from("WEBP"), Buffer.alloc(52, 1)]);
const sides = (pose: string) => Object.fromEntries(["front", "left", "back", "right"].map((side) => [side, { image: `${HOST}/i/moss-knight/${pose}-${side}.${HASH}.2048.webp?via=api` }]));
const knight = {
  id: "moss-knight", name: "Moss Knight", art_styles: ["Painterly realism"], genres: ["Dark fantasy"], roles: ["Knight"], body_types: ["Heavy biped"], page: "https://opengame.io/gcd/moss-knight",
  model: { glb: `${HOST}/p/moss-knight.${HASH}.glb?via=api`, bytes: 1_641_780, triangles: 44_999, bones: 52 }, model_with_animations: { glb: `${HOST}/p/moss-knight/animated.${HASH}.${HASH}.glb?via=api`, about_bytes: 12_161_780, animations: 168 },
  fbx: { zip: `${HOST}/f/moss-knight.${HASH}.zip?via=api`, bytes: 1_000_000 }, small: { glb: `${HOST}/m/moss-knight.${HASH}.glb?via=api`, bytes: 700_000, with_animations: { glb: `${HOST}/m/moss-knight/animated.${HASH}.${HASH}.glb?via=api`, animations: 168 } },
  pictures: { "t-pose": sides("t"), "a-pose": sides("a") }, note: "Plain glTF 2.0.", license: "Free to use in games.",
};
const run = { id: "standard_run", name: "Standard run", group: "Locomotion", loops: true, seconds: 0.73, glb: `${HOST}/a/standard_run.${HASH}.glb?via=api`, bytes: 50_620, fbx: `${HOST}/a/standard_run.${HASH}.fbx?via=api` };
const routes = (extra: Handler = () => {}): Handler => (req, res, body) => {
  extra(req, res, body);
  if (res.writableEnded) return;
  const url = req.url ?? "";
  if (url === "/v1/characters/moss-knight") return reply(res, 200, knight);
  if (url.startsWith("/v1/characters?")) return reply(res, 200, { total: 38, offset: 0, limit: 1, results: [{ ...knight, model: knight.model.glb }], not_understood: [{ field: "style", value: "animee", did_you_mean: "anime" }] });
  if (url === "/v1/animations/standard_run") return reply(res, 200, run);
  if (url.startsWith("/v1/animations?")) return reply(res, 200, { total: 1, offset: 0, groups: ["Locomotion"], results: [run] });
  if (url === "/v1/types") return reply(res, 200, { characters: 2385, animations: 168, sorts: ["best", "az"], style: [{ key: "anime", label: "Anime", characters: 365 }], genre: [], role: [{ key: "hero", label: "Hero", characters: 1 }], body: [] });
  if (/^\/(f\/|a\/.*\.fbx)/.test(url)) return void res.end(url.startsWith("/f/") ? zipped : fbx);
  if (/^\/[mpa]\//.test(url)) { res.setHeader("content-type", "model/gltf-binary"); return void res.end(glb(url.startsWith("/m/") ? 2 : 1, url.startsWith("/a/") ? 64 : 128)); }
  if (url.startsWith("/i/")) { res.setHeader("content-type", "image/webp"); return void res.end(webp); }
  return reply(res, 404, { error: "not_found", message: "No such thing." });
};

type Result = { ok?: boolean; code?: string; message?: string; next?: string | null; data?: Record<string, unknown> };
async function characters(origin: string, args: string[], options: { cwd?: string; env?: Record<string, string | undefined> } = {}) {
  const out = await spawnCli(["characters", ...args, "--json"], { stdin: "closed", cwd: options.cwd, env: cleanEnv({ OPENGAME_CHARACTERS_URL: origin, NO_PROXY: "127.0.0.1", OPENGAME_SKILLS_AUTO: "0", OPENGAME_TEST_SKIP_LAUNCH_CHECK: undefined, ...options.env }) });
  assert.equal(out.hung, false, `opengame characters ${args.join(" ")} did not come back`);
  return { code: out.code, event: events(out.stdout).at(-1) as Result };
}
const lines = (event: Result) => String(event.data?.message).split("\n");
async function against(handler: Handler, ask: (api: Awaited<ReturnType<typeof fakeApi>>) => Promise<void>) {
  const api = await fakeApi(handler);
  try { await ask(api); } finally { await api.close(); }
}

test("search sends each filter under its own name, says what was not understood, and gives the next page", () => against(routes(), async (api) => {
  const out = await characters(api.origin, ["search", "moss", "--style", "animee", "--role", "hero", "--istra", "--limit", "1"]);
  assert.equal(out.code, 0, JSON.stringify(out.event));
  assert.deepEqual(Object.fromEntries(new URL(api.seen[0]!.url, api.origin).searchParams), { q: "moss", style: "animee", role: "hero", limit: "1", istra: "1" });
  assert.deepEqual(lines(out.event), [
    "Moss Knight (moss-knight)  Painterly realism, Knight, Dark fantasy",
    "Not understood, and left out of the search: style animee (did you mean anime?). opengame characters types lists every value.",
    "1 of 38 characters that matched. Next page: opengame characters search moss --style animee --role hero --limit 1 --istra --offset 1. Save one with opengame characters get <slug>, the name in brackets.",
  ]);
  assert.equal(api.seen[0]!.headers.authorization, undefined, "no token goes to the database's host");
}));

test("show, animations and types print what the next command needs", () => against(routes(), async (api) => {
  const [show, moves, types] = await Promise.all([characters(api.origin, ["show", "MOSS-knight"]), characters(api.origin, ["animations", "run", "--group", "locomotion"]), characters(api.origin, ["types"])]);
  assert.equal(lines(show.event)[1], `Model (44,999 triangles, 52 bones, 1.5 MiB)  ${HOST}/p/moss-knight.${HASH}.glb?via=api`);
  assert.equal(lines(show.event).filter((line) => line.includes(".2048.webp")).length, 8);
  assert.equal(lines(moves.event)[0], "Standard run (standard_run)  Locomotion, 0.73 seconds, loops");
  assert.ok(lines(types.event).includes("  anime  Anime  365 characters"));
}));

test("get saves the model, its eight pictures and the animations asked for, each asked for as a use", () => against(routes(), async (api) => {
  const { dir: cwd } = await tempDir("og-characters-");
  const out = await characters(api.origin, ["get", "moss-knight", "--animation", "standard_run,standard_run"], { cwd });
  assert.equal(out.code, 0, JSON.stringify(out.event));
  assert.deepEqual((await readdir(join(cwd, "moss-knight"))).sort(), ["a-pose-back.webp", "a-pose-front.webp", "a-pose-left.webp", "a-pose-right.webp", "animation-standard_run.glb", "moss-knight.glb", "t-pose-back.webp", "t-pose-front.webp", "t-pose-left.webp", "t-pose-right.webp"]);
  assert.deepEqual(await readFile(join(cwd, "moss-knight", "moss-knight.glb")), glb(1, 128));
  const files = api.seen.map((one) => one.url).filter((url) => !url.startsWith("/v1/"));
  assert.equal(files.length, 10);
  assert.ok(files.every((url) => url.endsWith("?via=cli")), files.join(" "));
  assert.match(lines(out.event)[0]!, /^Saved the model, 8 pictures and 1 animation of Moss Knight to /);

  const alone = await characters(api.origin, ["get", "moss-knight", "--model-only", "--out", "models"], { cwd });
  assert.equal(alone.code, 0, JSON.stringify(alone.event));
  assert.deepEqual(await readdir(join(cwd, "models")), ["moss-knight.glb"]);
}));

test("get --animated saves the model with every animation inside it, and says so when there is none", () => against(routes(), async (api) => {
  const { dir: cwd } = await tempDir("og-characters-");
  const out = await characters(api.origin, ["get", "moss-knight", "--animated", "--model-only"], { cwd });
  assert.equal(out.code, 0, JSON.stringify(out.event));
  assert.deepEqual(await readdir(join(cwd, "moss-knight")), ["moss-knight-animated.glb"]);
  assert.match(lines(out.event)[0]!, /^Saved the model with 168 animations inside of Moss Knight to /);
  assert.ok(api.seen.some((one) => one.url === `/p/moss-knight/animated.${HASH}.${HASH}.glb?via=cli`));
  const { model_with_animations: _, ...plain } = knight;
  await against(routes((req, res) => { if (req.url === "/v1/characters/moss-knight") reply(res, 200, plain); }), async (old) => {
    assert.equal((await characters(old.origin, ["get", "moss-knight", "--animated"], { cwd: join(cwd, "moss-knight") })).event.code, "characters_not_found");
  });
}));

test("get takes the plain model unless --fbx or --small asks for another, and --fbx takes the moves as FBX too", () => against(routes(), async (api) => {
  const { dir: cwd } = await tempDir("og-characters-");
  const take = (args: string[], out: string) => characters(api.origin, ["get", "moss-knight", ...args, "--model-only", "--out", out], { cwd });
  const [unity, small, both, mixed, show] = await Promise.all([take(["--fbx", "--animation", "standard_run"], "unity"), take(["--small"], "small"), take(["--small", "--animated"], "both"), take(["--fbx", "--animated"], "mixed"), characters(api.origin, ["show", "moss-knight"])]);
  assert.deepEqual((await readdir(join(cwd, "unity"))).sort(), ["animation-standard_run.fbx", "moss-knight-fbx.zip"]);
  assert.deepEqual([await readFile(join(cwd, "unity", "moss-knight-fbx.zip")), await readFile(join(cwd, "unity", "animation-standard_run.fbx"))], [zipped, fbx]);
  assert.match(lines(unity.event)[0]!, /^Saved the FBX and 1 animation of Moss Knight to /);
  assert.deepEqual([await readdir(join(cwd, "small")), await readdir(join(cwd, "both"))], [["moss-knight-small.glb"], ["moss-knight-animated-small.glb"]]);
  assert.deepEqual(await readFile(join(cwd, "small", "moss-knight-small.glb")), glb(2, 128));
  assert.deepEqual([small.code, both.code, mixed.event.code], [0, 0, "arguments"]);
  assert.ok(lines(show.event).some((line) => line.startsWith("FBX for Unity and Unreal (")) && lines(show.event).some((line) => line.startsWith("Small, for a web page with Draco and WebP support (")));
  const { fbx: _, small: __, ...old } = knight;
  await against(routes((req, res) => { if (req.url === "/v1/characters/moss-knight") reply(res, 200, { ...old, model: { ...old.model, glb: old.model.glb.replace("/p/", "/m/") } }); }), async (before) => {
    const [none, plain] = await Promise.all([characters(before.origin, ["get", "moss-knight", "--fbx", "--out", "none"], { cwd }), characters(before.origin, ["get", "moss-knight", "--model-only", "--out", "old"], { cwd })]);
    assert.equal(none.event.code, "characters_not_found");
    assert.deepEqual([plain.code, await readdir(join(cwd, "old"))], [0, ["moss-knight.glb"]], "a character with only the small file still saves");
  });
}));

test("get never writes over a file, and asks for none when it cannot save them", () => against(routes(), async (api) => {
  const { dir: cwd } = await tempDir("og-characters-");
  await writeFile(join(cwd, "moss-knight.glb"), "mine");
  const out = await characters(api.origin, ["get", "moss-knight", "--out", "."], { cwd });
  assert.equal(out.event.code, "characters_file_exists");
  assert.equal(out.code, 2, "the person's to put right, and not a fault of ours to wait out");
  assert.equal(await readFile(join(cwd, "moss-knight.glb"), "utf8"), "mine");
  assert.deepEqual(await readdir(cwd), ["moss-knight.glb"]);
  assert.ok(api.seen.every((one) => one.url.startsWith("/v1/")));
}));

test("an answer that names another character's file, or sends something that is not a model, saves nothing", async () => {
  const { dir: cwd } = await tempDir("og-characters-");
  const other = { ...knight, model: { glb: `${HOST}/p/someone-else.${HASH}.glb` } };
  await against(routes((req, res) => { if (req.url === "/v1/characters/moss-knight") reply(res, 200, other); }), async (api) => {
    assert.equal((await characters(api.origin, ["get", "moss-knight"], { cwd })).event.code, "invalid_response");
  });
  await against(routes((req, res) => { if (req.url?.startsWith("/p/")) res.end("<html>Sign in to this network</html>"); }), async (api) => {
    assert.equal((await characters(api.origin, ["get", "moss-knight"], { cwd })).event.code, "invalid_response");
  });
  assert.deepEqual(await readdir(cwd), [], "a run that fails takes its files and its folder away again");
});

test("a name that is not there, and an action that is not one, each say how to find what is", () => against(routes(), async (api) => {
  const [gone, move, slash, action] = await Promise.all([characters(api.origin, ["show", "nobody"]), characters(api.origin, ["get", "moss-knight", "--animation", "moonwalk"]), characters(api.origin, ["show", "../v1"]), characters(api.origin, ["fetch"])]);
  assert.deepEqual([gone.event.code, move.event.code, slash.event.code, action.event.code], ["characters_not_found", "characters_not_found", "arguments", "arguments"]);
  assert.equal(move.event.next, "opengame characters animations");
}));

test("library reads the account's saves from opengame.io with its token, and never tells the database's host", () => against(routes(), (database) => against((req, res) => {
  if (req.url === "/api/v1/characters/library") return reply(res, 200, { saves: [{ character: "moss-knight", name: "Moss Knight" }, { character: "gone-now", name: null }] });
  return reply(res, 404, { error: "not_found" });
}, async (site) => {
  const env = { OPENGAME_API_URL: site.origin, OPENGAME_TOKEN: token };
  const out = await characters(database.origin, ["library"], { env });
  assert.equal(out.code, 0, JSON.stringify(out.event));
  assert.deepEqual(lines(out.event), ["Moss Knight (moss-knight)", "gone-now (gone-now)", "2 characters saved. Save one's files with opengame characters get <slug>, the name in brackets."]);
  assert.equal(site.seen.find((one) => one.url === "/api/v1/characters/library")!.headers.authorization, `Bearer ${token}`);
  assert.deepEqual(database.seen, []);
})));
