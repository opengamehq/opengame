import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLI_PACKAGE } from "../src/registry-release";
import { CHECK_EVERY_MS, latestCliVersion, printUpdateNotice, startUpdateCheck, updateNoticeLine, updateNoticeWanted } from "../src/update-notice";

const person = { env: {} as NodeJS.ProcessEnv, tty: true, json: false };

async function folder() {
  const directory = await mkdtemp(join(tmpdir(), "opengame-update-notice-"));
  return { directory, remove: () => rm(directory, { recursive: true, force: true }) };
}

test("only a person at a terminal is asked: never CI, agents, pipes, JSON or an opt-out", () => {
  assert.equal(updateNoticeWanted(person), true);
  assert.equal(updateNoticeWanted({ ...person, tty: false }), false, "a pipe");
  assert.equal(updateNoticeWanted({ ...person, json: true }), false, "--json and --jsonl");
  assert.equal(updateNoticeWanted({ ...person, env: { CI: "true" } }), false, "CI");
  assert.equal(updateNoticeWanted({ ...person, env: { CLAUDECODE: "1" } }), false, "an agent shell");
  assert.equal(updateNoticeWanted({ ...person, env: { NO_UPDATE_NOTIFIER: "1" } }), false, "the common opt-out");
  assert.equal(updateNoticeWanted({ ...person, env: { OPENGAME_UPDATE_NOTICE: "0" } }), false, "this CLI's opt-out");
  assert.equal(updateNoticeWanted({ ...person, env: { CI: "false" } }), true, "CI=false is CI switched off");
  assert.equal(startUpdateCheck({ ...person, tty: false, fetchLatest: async () => assert.fail("a pipe must not ask npm") }), null);
});

test("the line names the newer version and the install command, and nothing for the same or an older one", () => {
  const line = updateNoticeLine("0.13.17", "0.13.15");
  assert.equal(line, `OpenGame CLI 0.13.17 is out (this is 0.13.15). Update with: npm i -g ${CLI_PACKAGE}`);
  assert.equal(CLI_PACKAGE, "@opengamehq/" + "cli");
  assert.ok(!line!.includes("\n"), "one line");
  assert.equal(updateNoticeLine("0.13.16", "0.13.16"), null);
  assert.equal(updateNoticeLine("0.13.15", "0.13.16"), null, "a build ahead of npm says nothing");
  assert.equal(updateNoticeLine(null, "0.13.16"), null);
  assert.equal(updateNoticeLine("1.0.0-beta.1", "0.13.16"), null, "only a plain release counts");
});

test("npm is asked at most once a day, and the answer is kept", async () => {
  const { directory, remove } = await folder();
  try {
    let asked = 0;
    const fetchLatest = async () => { asked++; return { latest: "0.13.17" }; };
    const now = Date.UTC(2026, 11, 9, 12);
    assert.equal(await latestCliVersion({ directory, now, fetchLatest }), "0.13.17");
    assert.equal(await latestCliVersion({ directory, now: now + CHECK_EVERY_MS - 1, fetchLatest: async () => { asked++; return { latest: "0.13.18" }; } }), "0.13.17");
    assert.equal(asked, 1, "the second run in the day reads the saved answer");
    assert.equal(await latestCliVersion({ directory, now: now + CHECK_EVERY_MS, fetchLatest: async () => { asked++; return { latest: "0.13.18" }; } }), "0.13.18");
    assert.equal(asked, 2, "a day later it asks again");
    const saved = JSON.parse(await readFile(join(directory, "update-check.json"), "utf8"));
    assert.deepEqual(saved, { checkedAt: now + CHECK_EVERY_MS, latest: "0.13.18" });
  } finally { await remove(); }
});

test("offline, a refused request or a bad answer is silence, and is not asked again that day", async () => {
  const { directory, remove } = await folder();
  try {
    const now = Date.UTC(2026, 11, 9, 12);
    let asked = 0;
    const offline = async () => { asked++; throw Object.assign(new Error("getaddrinfo ENOTFOUND registry.npmjs.org"), { code: "ENOTFOUND" }); };
    assert.equal(await latestCliVersion({ directory, now, fetchLatest: offline }), null);
    assert.equal(await latestCliVersion({ directory, now: now + 1000, fetchLatest: offline }), null);
    assert.equal(asked, 1, "a machine with no network tries once a day, not on every command");
    for (const answer of [null, "<html>", { latest: 17 }, { latest: "latest" }, { latest: "0.13.17; rm -rf ~" }, []]) {
      assert.equal(await latestCliVersion({ directory, now: now + CHECK_EVERY_MS * 2, fetchLatest: async () => answer }), null, JSON.stringify(answer));
      await rm(join(directory, "update-check.json"), { force: true });
    }
    // A failed ask keeps what an earlier one learned.
    await writeFile(join(directory, "update-check.json"), JSON.stringify({ checkedAt: now - CHECK_EVERY_MS, latest: "0.13.17" }));
    assert.equal(await latestCliVersion({ directory, now, fetchLatest: offline }), "0.13.17");
  } finally { await remove(); }
});

test("a registry that never answers costs the timeout and no more", async () => {
  const { directory, remove } = await folder();
  try {
    let aborted = false;
    const hung = (signal: AbortSignal) => new Promise<unknown>(() => { signal.addEventListener("abort", () => { aborted = true; }); });
    const started = performance.now();
    assert.equal(await latestCliVersion({ directory, fetchLatest: hung, timeoutMs: 50 }), null);
    assert.ok(performance.now() - started < 1000, "bounded by the timeout");
    assert.equal(aborted, true, "the request is abandoned, so the process can exit");
  } finally { await remove(); }
});

test("a saved answer from the future, or a corrupt file, does not silence the check", async () => {
  const { directory, remove } = await folder();
  try {
    const now = Date.UTC(2026, 11, 9, 12);
    await writeFile(join(directory, "update-check.json"), JSON.stringify({ checkedAt: now + CHECK_EVERY_MS * 30, latest: "0.13.16" }));
    assert.equal(await latestCliVersion({ directory, now, fetchLatest: async () => ({ latest: "0.13.17" }) }), "0.13.17");
    await writeFile(join(directory, "update-check.json"), "{not json");
    assert.equal(await latestCliVersion({ directory, now, fetchLatest: async () => ({ latest: "0.13.18" }) }), "0.13.18");
  } finally { await remove(); }
});

test("an unwritable config folder is not an error", async () => {
  const { directory, remove } = await folder();
  try {
    const blocked = join(directory, "file");
    await writeFile(blocked, "");
    assert.equal(await latestCliVersion({ directory: join(blocked, "opengame"), fetchLatest: async () => ({ latest: "0.13.17" }) }), "0.13.17");
  } finally { await remove(); }
});

test("the notice is printed once, and a failed check prints nothing", async () => {
  const lines: string[] = [];
  await printUpdateNotice(Promise.resolve("999.0.0"), line => lines.push(line));
  await printUpdateNotice(Promise.resolve(null), line => lines.push(line));
  await printUpdateNotice(Promise.reject(new Error("no")), line => lines.push(line));
  await printUpdateNotice(null, line => lines.push(line));
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /^OpenGame CLI 999\.0\.0 is out \(this is \d+\.\d+\.\d+\)\. Update with: npm i -g \S+$/);
  assert.ok(lines[0]!.endsWith(CLI_PACKAGE));
});
