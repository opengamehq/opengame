/**
 * The build and the validator. Every rule is shown failing on a planted skill before
 * the real skills are trusted to pass it, because a validator that never fires reads
 * exactly like a clean set of skills.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPublic, buildSkills, collectBothStates, collectSkills, lockProblems, manifestFor, nextLock } from "../build.mjs";
import { loadContext, render } from "../lib/render.mjs";
import { handTypedLimits, readRules, typedLaunchDates, validateSkill } from "../lib/validate.mjs";

const good = `---
name: opengame-example
description: An example skill. Use when the person says example.
metadata:
  version: "1.0.0"
---

# Example

Read [references/more.md](references/more.md).
`;
const craftBody = (tags) => `---
name: opengame-example
description: An example craft skill. Use when the person says example.
metadata:
  version: "1.0.0"
---

## Rules

### A rule
${tags}
`;
const allTags = [
  "- **Invariant:** Something stays true.",
  "- **Technique:** One way to get there.",
  "- **Reference configuration:** AW: 0.35 m.",
  "- **Applies when:** Human scale.",
  "- **Verify:** Walk it.",
].join("\n");

test("a well-formed skill passes, and each rule fires on its own planted defect", () => {
  const ok = { name: "opengame-example", family: "platform", files: { "SKILL.md": good, "references/more.md": "More." } };
  assert.deepEqual(validateSkill(ok), []);
  const cases = [
    [{ ...ok, name: "example" }, /opengame-/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good.replace("Use when", "Load if") } }, /Use when/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good.replace("name: opengame-example", "name: opengame-other") } }, /folder is/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good + "\n".repeat(300) } }, /the limit is 300/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good + "\nA dash — here.\n" } }, /em dash/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good + "\n{{mib nowhere}}\n" } }, /unresolved template/],
    [{ ...ok, files: { "SKILL.md": good } }, /links references\/more.md, which is not shipped/],
    [{ ...ok, files: { ...ok.files, "references/orphan.md": "x" } }, /nothing links to this file/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good.replace("description: An", "description: <b>An") } }, /angle brackets/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good.replace("An example skill.", "Note: an example skill.") } }, /plain YAML value/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good.replace("An example skill.", "An example skill - with a dash.") } }, /as a dash/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good.replace("An example skill.", "A".repeat(490)) } }, /the limit is 500/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good.replace('metadata:\n  version: "1.0.0"\n', "") } }, /metadata.version is required/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good.replace('"1.0.0"', '"1.0"') } }, /major.minor.patch/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good.replace('"1.0.0"', '"1.0.0-beta.1"') } }, /major.minor.patch/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good.replace('  version: "1.0.0"\n', '  version: "1.0.0"\n  internal: true\n') } }, /unexpected metadata keys: internal/],
    [{ ...ok, files: { ...ok.files, "SKILL.md": good.replace("metadata:\n", "  stray: x\nmetadata:\n") } }, /cannot read frontmatter line/],
  ];
  for (const [skill, pattern] of cases) {
    const problems = validateSkill(skill);
    assert.ok(problems.some((p) => pattern.test(p)), `${pattern} not raised; got ${problems.join(" | ")}`);
  }
});

test("links resolve against the file that holds them", () => {
  const files = { "SKILL.md": good, "references/more.md": "See [the rest](rest.md).", "references/rest.md": "Rest." };
  assert.deepEqual(validateSkill({ name: "opengame-example", family: "platform", files }), []);
  const broken = { ...files, "references/more.md": "See [the rest](missing.md)." };
  assert.ok(validateSkill({ name: "opengame-example", family: "platform", files: broken }).some((p) => p.includes("references/missing.md")));
});

test("a craft rule needs all five tags, in order, with numbers only where they are attributed", () => {
  const skill = (body) => ({ name: "opengame-example", family: "craft", files: { "SKILL.md": craftBody(body) } });
  assert.deepEqual(validateSkill(skill(allTags)), []);
  const missing = validateSkill(skill(allTags.split("\n").filter((l) => !l.includes("Applies when")).join("\n")));
  assert.ok(missing.some((p) => /expected Invariant \/ Technique/.test(p)), missing.join(" | "));
  const reordered = allTags.split("\n"); [reordered[0], reordered[1]] = [reordered[1], reordered[0]];
  assert.ok(validateSkill(skill(reordered.join("\n"))).some((p) => /in that order/.test(p)));
  for (const tag of ["Invariant", "Technique", "Applies when"]) {
    const numbered = allTags.replace(new RegExp(`(\\*\\*${tag}:\\*\\*) [^\\n]*`), "$1 Keep it under 2 mm.");
    const problems = validateSkill(skill(numbered));
    assert.ok(problems.some((p) => p.includes(`${tag} states a measured number`)), `${tag}: ${problems.join(" | ")}`);
  }
  assert.ok(validateSkill({ name: "opengame-example", family: "craft", files: { "SKILL.md": good, "references/more.md": "x" } }).some((p) => /## Rules/.test(p)));
});

test("templates render limits and refuse a path that does not exist", () => {
  const context = loadContext();
  // Units are printed to two decimals at most: the archive cap is 4 GiB less one byte (the
  // ZIP 32-bit bound), which reads as 4096 MiB rather than 4095.9999990463257.
  assert.equal(render("{{mib bundle.archiveBytesMax}}", context), `${Number((context.limits.bundle.archiveBytesMax / 1048576).toFixed(2))} MiB`);
  assert.equal(render("{{n bundle.fileCountMax}}", context), context.limits.bundle.fileCountMax.toLocaleString("en-US"));
  assert.equal(render("{{literal 256}}", context), "256");
  assert.match(render("{{genres}}", context), /`shooter-survival`/);
  assert.throws(() => render("{{mib bundle.nothingHere}}", context), /limits.json has no bundle.nothingHere/);
  assert.throws(() => render("{{shout bundle.fileCountMax}}", context), /unknown formatter/);
  assert.equal(render('{"a":{"b":1}}', context), '{"a":{"b":1}}', "JSON closing braces are not a template");
});

test("a limit typed by hand in a platform skill is found, outside code examples", () => {
  const { limits } = loadContext();
  const archive = Number((limits.bundle.archiveBytesMax / 1048576).toFixed(2));
  assert.equal(handTypedLimits(`Archives up to ${archive} MiB.`, limits).length, 1);
  assert.equal(handTypedLimits("Archives up to {{mib bundle.archiveBytesMax}}.", limits).length, 0);
  assert.equal(handTypedLimits(`\`\`\`js\nconst max = ${limits.bundle.fileCountMax}\n\`\`\``, limits).length, 0);
  assert.equal(handTypedLimits(`At most ${limits.bundle.fileCountMax.toLocaleString("en-US")} files.`, limits).length, 1);
  // The small limits, which prose quotes most, and the unit conversions the renderer makes.
  assert.equal(handTypedLimits(`Up to ${limits.platform.deploy.uploadAttemptsMax} upload attempts each.`, limits).length, 1);
  assert.equal(handTypedLimits(`Approve within ${limits.platform.device.expiresSeconds / 60} minutes.`, limits).length, 1);
  assert.equal(handTypedLimits(`At most ${limits.jam.entriesPerCreator} entries each.`, limits).length, 1);
  assert.equal(handTypedLimits("Up to {{raw platform.deploy.uploadAttemptsMax}} upload attempts.", limits).length, 0);
  // A numbered step or a count that is not a limit stays quiet.
  assert.equal(handTypedLimits("1. Run the thing.\nStep 2 of 3.\nTwo players, 4 corners.", limits).length, 0);
  /* A spelling inside a longer number is not that limit. The check skips a line the spelling is
     not in before it tries the pattern (round 36C), and these hold the pattern to still decide. */
  const files = limits.bundle.fileCountMax;
  assert.equal(handTypedLimits(`Build 1${files}0 of the series.`, limits).length, 0);
  assert.equal(handTypedLimits(`Version ${files}.5 shipped.`, limits).length, 0);
  // Two limits on two lines of one call, each named by its own spelling.
  assert.deepEqual(handTypedLimits(`Archives up to ${archive} MiB.\nAt most ${files.toLocaleString("en-US")} files.`, limits).map((hit) => [hit.line, hit.spelling]),
    [[1, `${archive} MiB`], [2, files.toLocaleString("en-US")]]);
});

test("every bundled skill validates, and the registry, folders and families agree", async () => {
  const { skills, problems } = await collectSkills();
  assert.deepEqual(problems, []);
  const registry = JSON.parse(await readFile(new URL("../skills.json", import.meta.url), "utf8"));
  assert.deepEqual(skills.map((s) => s.name).sort(), registry.skills.map((s) => s.name).sort());
  const platform = skills.filter((s) => s.family === "platform").map((s) => s.name).sort();
  assert.deepEqual(platform, ["opengame-api", "opengame-cli", "opengame-deploy", "opengame-jam", "opengame-router", "opengame-sdk"]);
  const craft = skills.filter((s) => s.family === "craft").map((s) => s.name).sort();
  assert.deepEqual(craft, ["accessibility", "assets", "audio", "characters", "depth", "front-end", "game-feel", "lighting", "look",
    "performance", "quality-bar", "scene-audit", "verification", "world-physics",
    "weapons", "enemies", "loading", "mobile", "stability", "capture", "production", "rhythm", "maps", "multiplayer",
    "brush-stroke-shader-style", "low-poly-realism-style", "retro-3d-stylized",
    "lo-fi-3d-realism", "retro-pc-realism", "retro-cel-shaded"].sort().map((n) => `opengame-${n}`));
  for (const skill of skills.filter((s) => s.family === "craft")) {
    const rules = readRules(skill.files["SKILL.md"]);
    assert.ok(rules.length >= 4, `${skill.name} has ${rules.length} rules`);
  }
  const video = skills.filter((s) => s.family === "video").map((s) => s.name).sort();
  assert.deepEqual(video, ["trailer-plan", "trailer-make", "trailer-review-and-improve", "montage-plan", "montage-make", "montage-review-and-improve"]
    .sort().map((n) => `opengame-${n}`));
  assert.deepEqual(skills.filter((s) => s.family === "bundle").map((s) => s.name), ["opengame-all-in-one"]);
});

test("low-poly realism includes the cast and camera workshop, rendering helpers and frame checks", async () => {
  const { skills } = await collectSkills();
  const style = skills.find(s => s.name === "opengame-low-poly-realism-style");
  assert.equal(style.family, "craft");
  assert.equal(style.default, false);
  assert.ok(skills.find(s => s.name === "opengame-router").files["SKILL.md"].includes(style.name));
  for (const file of [
    "tube-three.js", "tube-core.js", "verify.mjs", "match.mjs",
    "figure.mjs", "form.mjs", "garment.mjs", "portrait.mjs", "arcade.mjs", "views.mjs",
  ]) {
    assert.ok(style.files["helpers/" + file], file);
  }
  assert.ok(style.files["references/matching.md"]);
  assert.ok(style.files["references/humans.md"]);
  for (const file of ["verify.test.mjs", "match.test.mjs", "figure.test.mjs", "views.test.mjs"]) {
    assert.ok(!Object.hasOwn(style.files, "helpers/" + file), file);
  }
});

test("the retro workshops are optional craft skills with their own routes and helpers", async () => {
  const { skills } = await collectSkills();
  const router = skills.find(s => s.name === "opengame-router").files["SKILL.md"];
  const workshops = {
    "opengame-lo-fi-3d-realism": ["buttons", "figure", "form", "garment", "interface", "masonry", "night", "plates", "portrait", "print", "shoulder", "tube"],
    "opengame-retro-pc-realism": ["buttons", "climate", "figure", "form", "garment", "interface", "motion", "pickup", "portrait", "street", "weather", "workshop", "tube"],
    "opengame-retro-cel-shaded": ["contact", "cast", "coast", "harbor", "ink", "interface", "proof", "tube"],
  };
  for (const [name, helpers] of Object.entries(workshops)) {
    const skill = skills.find(s => s.name === name);
    assert.equal(skill.family, "craft", name);
    assert.equal(skill.default, false, name);
    assert.ok(router.includes(name), name);
    for (const helper of helpers) assert.ok(skill.files[`helpers/${helper}.mjs`], `${name}/${helper}`);
  }
});

test("the all-in-one skill carries every other skill whole, as README.md with no frontmatter", async () => {
  const { skills } = await collectSkills();
  const bundle = skills.find((s) => s.family === "bundle");
  for (const skill of skills.filter((s) => s.family !== "bundle")) {
    const carried = bundle.files[`references/${skill.name}/README.md`];
    assert.ok(carried, `${skill.name} is not carried`);
    assert.ok(!/(?:^|\n)---\nname:/.test(carried), `${skill.name}'s frontmatter was carried, which some installers read as a second skill`);
    assert.ok(carried.endsWith(skill.files["SKILL.md"].replace(/^---\n[\s\S]*?\n---\n/, "")), `${skill.name}'s body was not carried whole`);
    assert.ok(carried.includes(`\`${skill.name}\` ${skill.version}`), `${skill.name}'s carried copy does not name its version`);
    for (const [path, text] of Object.entries(skill.files)) {
      if (path === "SKILL.md") continue;
      assert.equal(bundle.files[`references/${skill.name}/${path}`], text, `${skill.name}/${path} differs in the bundle`);
    }
  }
  assert.ok(!Object.keys(bundle.files).some((path) => path !== "SKILL.md" && path.endsWith("/SKILL.md")), "no second SKILL.md inside the bundle");
});

test("a skill added without a route from the all-in-one skill fails the build", async () => {
  const root = await mkdtemp(join(tmpdir(), "og-skills-bundle-"));
  try {
    const body = (name, extra = "") => `---\nname: ${name}\ndescription: An example. Use when the person says example.\nmetadata:\n  version: "1.0.0"\n---\n\n# Example\n${extra}`;
    const write = async (name, text) => { await mkdir(join(root, "skills", name), { recursive: true }); await writeFile(join(root, "skills", name, "SKILL.md"), text); await writeFile(join(root, "skills", name, "CHANGELOG.md"), "# x\n\n## 1.0.0\n\nx\n"); };
    await write("opengame-one", body("opengame-one"));
    await write("opengame-two", body("opengame-two"));
    await write("opengame-bundle", body("opengame-bundle", "\n[one](references/opengame-one/README.md)\n"));
    await writeFile(join(root, "skills.json"), JSON.stringify({ skills: [
      { name: "opengame-one", family: "platform" }, { name: "opengame-two", family: "platform" }, { name: "opengame-bundle", family: "bundle" }] }));
    const { problems } = await collectSkills({ sourceDir: join(root, "skills"), registryPath: join(root, "skills.json") });
    assert.ok(problems.some((p) => p.includes("opengame-bundle/references/opengame-two/README.md") && p.includes("nothing links")), problems.join("\n"));
    assert.ok(!problems.some((p) => p.includes("opengame-one/README.md")), problems.join("\n"));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("the plan's four helpers ship inside their skills and nothing ships a test", async () => {
  const { skills } = await collectSkills();
  const files = Object.fromEntries(skills.map((s) => [s.name, Object.keys(s.files)]));
  assert.ok(files["opengame-game-feel"].includes("helpers/spring.js"));
  assert.ok(files["opengame-lighting"].includes("helpers/light-pool.js"));
  assert.ok(files["opengame-audio"].includes("helpers/audio-chain.js"));
  assert.ok(files["opengame-scene-audit"].includes("helpers/scene-audit.js"));
  assert.ok(!Object.values(files).flat().some((f) => /\.test\./.test(f)));
});

test("a build writes every rendered file and a manifest whose digests match", async () => {
  const out = await mkdtemp(join(tmpdir(), "og-skills-"));
  try {
    const { manifest } = await buildSkills({ outDir: out });
    const written = JSON.parse(await readFile(join(out, "manifest.json"), "utf8"));
    assert.deepEqual(written, manifest);
    assert.equal(written.skills.length, JSON.parse(await readFile(new URL("../skills.json", import.meta.url), "utf8")).skills.length);
    assert.deepEqual(written.skills.filter(skill => skill.default).map(skill => skill.name), ["opengame-deploy", "opengame-quality-bar", "opengame-router"]);
    const deploy = await readFile(join(out, "opengame-deploy", "SKILL.md"), "utf8");
    assert.ok(!deploy.includes("{{"));
    // Sizes render as units: the archive cap is GiB since the one flow, the file caps MiB.
    assert.match(deploy, /\d+(?:\.\d+)? [MG]iB/);
    const { createHash } = await import("node:crypto");
    for (const skill of written.skills) for (const file of skill.files) {
      const bytes = await readFile(join(out, skill.name, file.path));
      assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256, `${skill.name}/${file.path}`);
    }
  } finally { await rm(out, { recursive: true, force: true }); }
});

test("a build refuses an invalid skill and writes nothing", async () => {
  const root = await mkdtemp(join(tmpdir(), "og-skills-src-"));
  const out = join(root, "out");
  try {
    await mkdir(join(root, "skills", "opengame-bad"), { recursive: true });
    await writeFile(join(root, "skills", "opengame-bad", "SKILL.md"), good.replace("opengame-example", "opengame-bad"));
    await writeFile(join(root, "skills.json"), JSON.stringify({ skills: [{ name: "opengame-bad", family: "platform" }] }));
    await assert.rejects(buildSkills({ outDir: out, sourceDir: join(root, "skills"), registryPath: join(root, "skills.json") }), /references\/more.md/);
    await assert.rejects(readdir(out));
  } finally { await rm(root, { recursive: true, force: true }); }
});

/* The SDK lost its rooms, lobby, netcode and broker on 3 Nov 2026 (packages/sdk/CHANGELOG.md),
   and until 15 Nov this test banned the words "multiplayer", "lobby", "netcode" and "PeerJS"
   from every skill, so that none would teach calls that now answer `unavailable`. The words
   came back with opengame-multiplayer, which teaches a game to bring its own server, as the
   guide's own multiplayer section does, and with OG Snipers and Last Contact, whose bot lobbies
   and private rooms are what the other skills' numbers were measured in. What must not come
   back is the removed surface, so that is what is banned, by name, everywhere. */
const REMOVED_ROOM_SURFACE = new RegExp([
  String.raw`@opengamehq\/sdk\/(?:multiplayer|netcode)`, String.raw`opengame-(?:multiplayer|netcode)\.js`,
  String.raw`\bog\.(?:multiplayer|netcode|rooms?|lobby)\b`, String.raw`\bOpenGame\.(?:multiplayer|Multiplayer|Room|RoomError|Lobby|mountLobby|netcode)\b`,
  String.raw`\broom\.(?:host|join|joinInvite|close|ready|phase|state|stats|now)\b`, String.raw`\b(?:sendTo|disconnectPeer|maxPacketBytes)\b`,
  String.raw`\b(?:mountLobby|ogJoinCode|ogInviteBase|ogLobbyTicket|ogIceServers|ogPeerOptions|ogHostPeerId|ogLobbySession|OG_RTC|OG_DIRECT_ONLY_NOTICE)\b`,
  String.raw`\b(?:defineMessages|InputHistory|InputQueue|symmetricQuantizer|lagCompensationMs|EventLedger)\b`,
  String.raw`lobby[- ]tickets?`, String.raw`\blobby-controls\b`,
].join("|"));

test("no bundled skill teaches the room API the SDK no longer has", async () => {
  const { skills } = await collectSkills();
  const hits = skills.flatMap((s) => Object.entries(s.files).flatMap(([path, text]) => String(text).split("\n")
    .map((line, i) => REMOVED_ROOM_SURFACE.test(line) ? `${s.name}/${path}:${i + 1}` : null).filter(Boolean)));
  assert.deepEqual(hits, []);
  for (const planted of ["import { multiplayer } from \"@opengamehq/sdk/multiplayer\"", "await og.multiplayer.host()", "mint a lobby ticket",
    "OpenGame.mountLobby(el)", "OpenGame.multiplayer.host()", "room.close()", "defineMessages({})", "ogLobbySession()"]) {
    assert.ok(REMOVED_ROOM_SURFACE.test(planted), planted);
  }
  // The words themselves stay allowed: a game's own server, its lobby screen and OS's bots.
  for (const allowed of ["The game brings its own server.", "a multiplayer shooter", "the lobby screen", "netcode belongs to the game", "PeerJS links browsers"]) {
    assert.ok(!REMOVED_ROOM_SURFACE.test(allowed), allowed);
  }
});

test("the multiplayer skill says OpenGame runs no rooms and the game brings its own server", async () => {
  const { skills } = await collectSkills();
  const body = skills.find((s) => s.name === "opengame-multiplayer").files["SKILL.md"];
  assert.match(body, /OpenGame does not run your rooms/);
  assert.match(body, /brings its own server/);
});


test("the small starting set stays separate from specialists", async () => {
  const { skills, problems } = await collectSkills();
  assert.deepEqual(problems, []);
  assert.deepEqual(skills.filter(skill => skill.default).map(skill => skill.name),
    ["opengame-deploy", "opengame-quality-bar", "opengame-router"]);
  assert.equal(skills.find(skill => skill.name === "opengame-scene-audit").default, false);
  const router = skills.find(skill => skill.name === "opengame-router");
  assert.ok(router.files["references/process.md"]);
});

/** A planted skill set in a temporary folder: `skills` maps a name to its SKILL.md text
 * and changelog, so the lock and changelog rules can be shown failing on purpose. */
async function planted(skills) {
  const root = await mkdtemp(join(tmpdir(), "og-skills-lock-"));
  for (const [name, { skill, changelog }] of Object.entries(skills)) {
    await mkdir(join(root, "skills", name, "references"), { recursive: true });
    await writeFile(join(root, "skills", name, "SKILL.md"), skill);
    await writeFile(join(root, "skills", name, "references", "more.md"), "More.");
    if (changelog !== undefined) await writeFile(join(root, "skills", name, "CHANGELOG.md"), changelog);
  }
  await writeFile(join(root, "skills.json"), JSON.stringify({ skills: Object.keys(skills).map((name) => ({ name, family: "platform" })) }));
  return { root, sourceDir: join(root, "skills"), registryPath: join(root, "skills.json"), lockPath: join(root, "skills.lock.json") };
}
const at = (version, extra = "") => good.replace('"1.0.0"', `"${version}"`) + extra;
/** The lock `--lock` would write for a planted set: both switch states, held to `lock`. */
const relock = async (set, lock) => {
  const { shut, published, problems } = await collectBothStates(set);
  assert.deepEqual(problems, []);
  return nextLock({ shut: manifestFor(shut.skills, shut.version), published: manifestFor(published.skills, published.version) }, lock);
};
const log = (...versions) => `# opengame-example changelog\n\n${versions.map((v) => `## ${v}\n\nChanged.\n`).join("\n")}`;

test("a changed skill cannot ship under the version it was released at", async () => {
  const set = await planted({ "opengame-example": { skill: at("1.0.0"), changelog: log("1.0.0") } });
  try {
    await assert.rejects(buildSkills(set), /not in skills.lock.json/);
    const lock = await relock(set, null);
    await writeFile(set.lockPath, JSON.stringify(lock));
    await buildSkills(set);

    // The same version with different bytes is refused, by the build and by the lock.
    await writeFile(join(set.sourceDir, "opengame-example", "SKILL.md"), at("1.0.0", "\nA new line.\n"));
    await assert.rejects(buildSkills(set), /content changed and its version is still 1\.0\.0/);
    await assert.rejects(relock(set, lock), /1\.0\.0 is not newer than the released 1\.0\.0/);

    // A bump without a changelog entry is refused; with one, the lock moves and the build passes.
    await writeFile(join(set.sourceDir, "opengame-example", "SKILL.md"), at("1.1.0", "\nA new line.\n"));
    assert.ok((await collectSkills(set)).problems.some((p) => /newest entry is "1\.0\.0" and SKILL.md says 1\.1\.0/.test(p)));
    await writeFile(join(set.sourceDir, "opengame-example", "CHANGELOG.md"), log("1.1.0", "1.0.0"));
    assert.deepEqual((await collectSkills(set)).problems, []);
    await assert.rejects(buildSkills(set), /SKILL.md says 1\.1\.0 and skills.lock.json records 1\.0\.0/);
    await writeFile(set.lockPath, JSON.stringify(await relock(set, lock)));
    await buildSkills(set);

    // Going backwards is refused even with a matching changelog.
    await writeFile(join(set.sourceDir, "opengame-example", "SKILL.md"), at("1.0.1", "\nAnother line.\n"));
    await writeFile(join(set.sourceDir, "opengame-example", "CHANGELOG.md"), log("1.0.1", "1.1.0", "1.0.0"));
    const released = JSON.parse(await readFile(set.lockPath, "utf8"));
    await assert.rejects(relock(set, released), /1\.0\.1 is not newer than the released 1\.1\.0/);
  } finally { await rm(set.root, { recursive: true, force: true }); }
});

/* npm-release.json decides what {{install cli}} prints, and a package being published renders
   its skills with the switch open before the committed file says so. Neither is a change in
   what a skill teaches, so the lock holds a digest for each state and flipping the switch
   needs no bump. A real change at the same version is still refused, in either state, and so
   is a change that shows only with the switch open. */
test("the install switch needs no bump, and a change at the same version is refused in either state", async (t) => {
  const set = await planted({ "opengame-example": { skill: at("1.0.0", "\n## Install\n\n{{install cli}}\n"), changelog: log("1.0.0") } });
  t.after(() => rm(set.root, { recursive: true, force: true }));
  const { npmRelease } = loadContext({ env: {} });
  const shut = { ...npmRelease, scopeOwned: true, published: false }, open = { ...npmRelease, scopeOwned: true, published: true };
  const lock = await relock(set, null);
  const entry = lock.skills["opengame-example"];
  assert.notEqual(entry.digest, entry.digestPublished, "the two states render differently");
  await writeFile(set.lockPath, JSON.stringify(lock));
  const skillIn = async (npmRelease) => (await buildSkills({ ...set, npmRelease })).skills[0].files["SKILL.md"];
  assert.match(await skillIn(shut), /The CLI is not on npm yet\./);
  assert.match(await skillIn(open), /```bash\nnpm i -g @opengamehq\/cli\nopengame setup\n```/);
  assert.doesNotMatch(await skillIn(open), /not on npm yet/);
  assert.deepEqual(await relock(set, lock), lock, "relocking either state changes nothing");

  // The open state only: a different package name is a different instruction.
  await assert.rejects(buildSkills({ ...set, npmRelease: { ...open, packages: { ...open.packages, cli: "@opengamehq/other" } } }), /content changed and its version is still 1\.0\.0/);
  // Each state is held to its own digest, not to whichever one matches.
  await writeFile(set.lockPath, JSON.stringify({ skills: { "opengame-example": { ...entry, digestPublished: entry.digest } } }));
  await skillIn(shut);
  await assert.rejects(buildSkills({ ...set, npmRelease: open }), /content changed and its version is still 1\.0\.0/);
  // An entry with no open digest is not a free pass: the build names it, and the lock refuses.
  const { digestPublished: _dropped, ...shutOnly } = entry;
  await writeFile(set.lockPath, JSON.stringify({ skills: { "opengame-example": shutOnly } }));
  await assert.rejects(buildSkills({ ...set, npmRelease: open }), /records no digest for the published install switch/);
  await assert.rejects(relock(set, { skills: { "opengame-example": shutOnly } }), /1\.0\.0 is not newer than the released 1\.0\.0/);

  // A real change at the same version, in both states.
  await writeFile(set.lockPath, JSON.stringify(lock));
  await writeFile(join(set.sourceDir, "opengame-example", "SKILL.md"), at("1.0.0", "\n## Install\n\n{{install cli}}\n\nA new line.\n"));
  await assert.rejects(buildSkills({ ...set, npmRelease: shut }), /content changed and its version is still 1\.0\.0/);
  await assert.rejects(buildSkills({ ...set, npmRelease: open }), /content changed and its version is still 1\.0\.0/);
  await assert.rejects(relock(set, lock), /1\.0\.0 is not newer than the released 1\.0\.0/);
});

/* scripts/release.mjs sets OPENGAME_RELEASE_NPM_OPEN for the builds of a package it is about
   to publish, and the skills read it through the same guard as the CLI's bundle. */
test("a publishing build renders the install steps open, and the variable is refused anywhere else", async (t) => {
  const keys = ["OPENGAME_RELEASE_NPM_OPEN", "OPENGAME_RELEASE_VERSION"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => { for (const key of keys) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; });
  for (const key of keys) delete process.env[key];
  const committed = loadContext().npmRelease;
  Object.assign(process.env, { OPENGAME_RELEASE_NPM_OPEN: "first-publish", OPENGAME_RELEASE_VERSION: "1.0.0" });
  assert.equal(loadContext().npmRelease.published, true);
  assert.equal(committed.published, loadContext({ env: {} }).npmRelease.published, "the file is read as it is without the variable");
  const out = await mkdtemp(join(tmpdir(), "og-skills-publishing-"));
  t.after(() => rm(out, { recursive: true, force: true }));
  const { skills } = await buildSkills({ outDir: out });
  for (const name of ["opengame-cli", "opengame-sdk", "opengame-deploy"]) {
    const text = await readFile(join(out, name, "SKILL.md"), "utf8");
    assert.equal(text, skills.find((skill) => skill.name === name).files["SKILL.md"]);
    assert.doesNotMatch(text, /not on npm yet/, name);
    // The CLI's step has `opengame setup` under the install (npm-release.mjs, installLines).
    assert.match(text, /```bash\nnpm i (?:-g @opengamehq\/cli\nopengame setup|@opengamehq\/sdk)\n```/, name);
  }
  delete process.env.OPENGAME_RELEASE_VERSION;
  assert.throws(() => loadContext(), /only by scripts\/release\.mjs/);
});

test("a skill without a changelog, or with an em dash in it, is refused", async () => {
  const set = await planted({ "opengame-example": { skill: at("1.0.0") } });
  try {
    assert.ok((await collectSkills(set)).problems.some((p) => /CHANGELOG.md: missing/.test(p)));
    await writeFile(join(set.sourceDir, "opengame-example", "CHANGELOG.md"), log("1.0.0") + "A dash — here.\n");
    assert.ok((await collectSkills(set)).problems.some((p) => /CHANGELOG.md:\d+: contains an em dash/.test(p)));
  } finally { await rm(set.root, { recursive: true, force: true }); }
});

test("the committed lock matches every skill in both switch states, and the changelog never ships to the CLI", async () => {
  const { shut, published, problems } = await collectBothStates();
  assert.deepEqual(problems, []);
  const lock = JSON.parse(await readFile(new URL("../skills.lock.json", import.meta.url), "utf8"));
  assert.deepEqual(lockProblems(manifestFor(shut.skills, shut.version), lock), []);
  assert.deepEqual(lockProblems(manifestFor(published.skills, published.version), lock, { published: true }), []);
  const { skills } = shut;
  for (const skill of skills) {
    assert.ok(!Object.hasOwn(skill.files, "CHANGELOG.md"), skill.name);
    assert.match(skill.version, /^\d+\.\d+\.\d+$/, skill.name);
    assert.match(skill.changelog, new RegExp(`^## ${skill.version.replace(/\./g, "\\.")}$`, "m"), skill.name);
  }
});

test("the public layout puts every skill under skills/ with its changelog, and the marketplace names each once", async () => {
  const out = await mkdtemp(join(tmpdir(), "og-skills-public-"));
  try {
    await writeFile(join(out, "README.md"), "kept");
    const { skills } = await buildPublic(out);
    assert.equal(await readFile(join(out, "README.md"), "utf8"), "kept", "only skills/ and .claude-plugin/ are replaced");
    const market = JSON.parse(await readFile(join(out, ".claude-plugin", "marketplace.json"), "utf8"));
    assert.equal(market.name, "opengame");
    assert.ok(market.owner?.name);
    const listed = market.plugins.flatMap((plugin) => plugin.skills);
    assert.deepEqual([...listed].sort(), skills.map((s) => `./skills/${s.name}`).sort());
    assert.equal(new Set(listed).size, listed.length);
    for (const plugin of market.plugins) assert.equal(plugin.source, "./");
    for (const skill of skills) {
      assert.equal(await readFile(join(out, "skills", skill.name, "SKILL.md"), "utf8"), skill.files["SKILL.md"]);
      assert.equal(await readFile(join(out, "skills", skill.name, "CHANGELOG.md"), "utf8"), skill.changelog);
    }
  } finally { await rm(out, { recursive: true, force: true }); }
});

/* OpenGame opened on 18 Nov 2026. Until then every platform skill told an agent the CLI's
   pre-launch refusal word for word. Since 19 Nov 2026 the docs and skills describe OpenGame
   as open, so no platform skill may say it has yet to open. */
test("no platform skill tells an agent that OpenGame is not open yet", async () => {
  const { skills } = await collectSkills();
  for (const skill of skills.filter((s) => s.family === "platform")) {
    const text = skill.files["SKILL.md"];
    assert.doesNotMatch(text, /opens for creators on|not open (to creators |to this caller )?yet|before launch/i, skill.name);
  }
});

/* The launch instant lives in packages/shared/launch.json and nowhere else. A skill names it
   through {{launch ...}}, so a moved date reaches every skill at the next build, and the lock
   then asks for a version bump like any other change in what a skill says. */
test("the jam skill names launch.json's days, and no skill types one", async () => {
  const context = loadContext();
  const { skills } = await collectSkills();
  const opens = render("{{launch opens}}", context);
  assert.match(opens, /^\d{1,2} [A-Z][a-z]+ \d{4}$/);
  const jam = skills.find((s) => s.name === "opengame-jam").files["SKILL.md"];
  assert.ok(jam.includes(context.launch.kickoffCopy) && jam.includes(context.launch.closeCopy));
  assert.ok(skills.find((s) => s.name === "opengame-api").files["SKILL.md"].includes("`entries_closed`"));

  const moved = { ...context.launch, launchAt: "2027-03-02T08:00:00Z" };
  assert.equal(render("Opens {{launch opens}}.", { ...context, launch: moved }), "Opens 2 March 2027.", "midnight in Pacific time is that day in Eastern time too");
  assert.equal(render("Opens {{launch opens}}.", { ...context, launch: { ...context.launch, launchAt: "2026-11-18T05:00:00Z" } }), "Opens 18 November 2026.", "9 pm Pacific on the 17th is the 18th in Eastern time, the day the site names");
  for (const typed of [`OpenGame opens on ${opens}.`, opens.replace(/ \d{4}$/, ""), context.launch.launchAt.slice(0, 10), context.launch.kickoffCopy])
    assert.equal(typedLaunchDates(typed, context.launch).length, 1, typed);
  assert.deepEqual(typedLaunchDates(`Published 18 Dec 2026 (${context.launch.closeCopy}).`, context.launch), [], "close-day dates are no longer rejected");
  assert.equal(typedLaunchDates(`OPENGAME OPENS ON ${opens.toUpperCase()}.`, context.launch).length, 1, "in any case");
  assert.deepEqual(typedLaunchDates(`build-x${context.launch.launchAt.slice(0, 10)}x`, context.launch), [], "inside a longer word");
  assert.deepEqual(typedLaunchDates("Opens {{launch opens}}; entries {{launch kickoff}} to {{launch close}}.", context.launch), []);
  assert.throws(() => render("{{launch someday}}", context), /opens, kickoff or close/);
});

/* An install step follows packages/shared/npm-release.json like every other surface: the
   sentence while the packages are not on npm, the command after. */
test("an install step prints the command only once npm-release.json says the packages are published", () => {
  const context = loadContext();
  const shut = { ...context.npmRelease, scopeOwned: true, published: false };
  const open = { ...context.npmRelease, scopeOwned: true, published: true };
  assert.equal(render("{{install cli}}", { ...context, npmRelease: shut }), "The CLI is not on npm yet. Write to team@opengame.io for a copy.");
  assert.equal(render("{{install sdk}}", { ...context, npmRelease: shut }), "The SDK is not on npm yet. Write to team@opengame.io for a copy.");
  assert.doesNotMatch(render("{{install skills}}", { ...context, npmRelease: shut }), /npx|opengamehq\//);
  assert.equal(render("{{install cli}}", { ...context, npmRelease: open }), `\`\`\`bash\nnpm i -g ${open.packages.cli}\nopengame setup\n\`\`\``);
  assert.equal(render("{{install sdk}}", { ...context, npmRelease: open }), `\`\`\`bash\nnpm i ${open.packages.sdk}\n\`\`\``);
  assert.equal(render("{{install skills}}", { ...context, npmRelease: open }), "```bash\nnpx skills add opengamehq/opengame\n```", "the public repository, not the npm package");
  assert.throws(() => render("{{install studio}}", context), /cli, cli-agent, sdk, sdk-agent or skills/);
  // The agent's steps send the creator for a copy while shut, and are the same commands open.
  for (const [step, name] of [["cli-agent", "cli"], ["sdk-agent", "sdk"]]) {
    assert.match(render(`{{install ${step}}}`, { ...context, npmRelease: shut }), /not on npm yet\. If .* stop and tell the creator to write to team@opengame\.io/);
    assert.equal(render(`{{install ${step}}}`, { ...context, npmRelease: open }), render(`{{install ${name}}}`, { ...context, npmRelease: open }));
  }
});

test("retro 3D carries the screen transform and engine notes through the CLI", async () => {
  const { skills } = await collectSkills();
  const style = skills.find(s => s.name === "opengame-retro-3d-stylized");
  assert.equal(style.family, "craft");
  assert.equal(style.default, false);
  for (const file of ["helpers/display.js", "helpers/check.mjs", "references/engines.md", "references/art.md"]) {
    assert.ok(style.files[file], file);
  }
  assert.ok(!Object.hasOwn(style.files, "helpers/display.test.mjs"));
  assert.ok(skills.find(s => s.name === "opengame-router").files["SKILL.md"].includes(style.name));
});
