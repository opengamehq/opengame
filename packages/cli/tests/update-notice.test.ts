import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLI_PACKAGE } from "../src/registry-release";
import type { CliEvent } from "@opengame/protocol";
import { Output } from "../src/output";
import { CHECK_EVERY_MS, finishUpdateNotice, latestCliVersion, offerUpdateNotice, startUpdateCheck, updateCheckWanted, updateNoticeEvent, updateNoticeLine } from "../src/update-notice";

async function folder() {
  const directory = await mkdtemp(join(tmpdir(), "opengame-update-notice-"));
  return { directory, remove: () => rm(directory, { recursive: true, force: true }) };
}

/* Until 11 Dec 2026 only a person at a terminal was told, and creators driving the CLI through
   an agent stayed on a version whose publish misreported what it did. Now everybody is asked,
   unless they turned it off. */
test("everybody is asked unless they turned it off: CI, agents, pipes and JSON included", () => {
  assert.equal(updateCheckWanted({ env: {} }), true);
  assert.equal(updateCheckWanted({ env: { CI: "true" } }), true, "CI");
  assert.equal(updateCheckWanted({ env: { CLAUDECODE: "1" } }), true, "an agent shell");
  assert.equal(updateCheckWanted({ env: { NO_UPDATE_NOTIFIER: "1" } }), false, "the common opt-out");
  assert.equal(updateCheckWanted({ env: { OPENGAME_UPDATE_NOTICE: "0" } }), false, "this CLI's opt-out");
  assert.equal(startUpdateCheck({ env: { OPENGAME_UPDATE_NOTICE: "0" }, fetchLatest: async () => assert.fail("an opt-out must not ask npm") }), null);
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

test("text output gets the line once at the end, and a failed check prints nothing", async () => {
  const lines: string[] = [];
  const text = { json: false, noticeHeld: () => false };
  await finishUpdateNotice(Promise.resolve("999.0.0"), text, line => lines.push(line));
  await finishUpdateNotice(Promise.resolve(null), text, line => lines.push(line));
  await finishUpdateNotice(Promise.reject(new Error("no")), text, line => lines.push(line));
  await finishUpdateNotice(null, text, line => lines.push(line));
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /^OpenGame CLI 999\.0\.0 is out \(this is \d+\.\d+\.\d+\)\. Update with: npm i -g \S+$/);
  assert.ok(lines[0]!.endsWith(CLI_PACKAGE));
});

test("the notice names both versions and the command that installs the newer one", () => {
  assert.deepEqual(updateNoticeEvent("0.13.18", "0.13.1"), { type: "notice", code: "cli_update_available",
    message: `OpenGame CLI 0.13.18 is out (this is 0.13.1). Update with: npm i -g ${CLI_PACKAGE}`, current: "0.13.1", latest: "0.13.18", command: `npm i -g ${CLI_PACKAGE}` });
  assert.equal(updateNoticeEvent("0.13.1", "0.13.1"), null);
  assert.equal(updateNoticeEvent(null), null);
});

test("--json carries the notice inside its one object, and --jsonl as an event before the result", async () => {
  const written: string[] = [];
  const json = new Output("json", line => { written.push(line); });
  const check = Promise.resolve("999.0.0");
  offerUpdateNotice(check, json);
  await check; await Promise.resolve();
  json.emit({ type: "result", command: "publish", data: { message: "done", releaseId: "r" } });
  assert.equal(written.length, 1, "still one object on stdout");
  const object = JSON.parse(written[0]!) as { ok: boolean; data: Record<string, unknown>; notices: Extract<CliEvent, { type: "notice" }>[] };
  assert.equal(object.ok, true);
  assert.deepEqual(object.data, { message: "done", releaseId: "r" }, "the result's own data is unchanged");
  assert.equal(object.notices.length, 1);
  assert.equal(object.notices[0]!.code, "cli_update_available");
  assert.equal(object.notices[0]!.latest, "999.0.0");
  const late: string[] = [];
  await finishUpdateNotice(check, { json: true, noticeHeld: code => json.noticeHeld(code) }, line => { late.push(line); });
  assert.deepEqual(late, [], "said once, inside the object");

  const stream: string[] = [];
  const jsonl = new Output("jsonl", line => { stream.push(line); });
  offerUpdateNotice(check, jsonl);
  await check; await Promise.resolve();
  jsonl.emit({ type: "error", code: "review_pending", message: "wait", exitCode: 5 });
  assert.deepEqual(stream.map(line => (JSON.parse(line) as { type: string; code?: string }).code), ["cli_update_available", "review_pending"]);
});

test("an answer that arrives after the result is said late, once, and an opted-out run says nothing", async () => {
  const written: string[] = [];
  const json = new Output("json", line => { written.push(line); });
  let answer!: (value: string | null) => void;
  const check = new Promise<string | null>(resolve => { answer = resolve; });
  offerUpdateNotice(check, json);
  json.emit({ type: "result", command: "status", data: { message: "ok" } });
  assert.deepEqual((JSON.parse(written[0]!) as { notices: unknown[] }).notices, []);
  answer("999.0.0");
  const late: string[] = [];
  await finishUpdateNotice(check, { json: true, noticeHeld: code => json.noticeHeld(code) }, line => { late.push(line); });
  assert.equal(late.length, 1, "one JSON line, written where the result is not");
  assert.equal((JSON.parse(late[0]!) as { code: string }).code, "cli_update_available");
  await finishUpdateNotice(null, { json: true, noticeHeld: () => false }, () => assert.fail("nothing asked, nothing said"));
  /* --jsonl too: the result is the last event on stdout, so a late answer never follows it there
     (Greptile on opengamehq/opengame#136). */
  const stream: string[] = [];
  const jsonl = new Output("jsonl", line => { stream.push(line); });
  let later!: (value: string | null) => void;
  const pending = new Promise<string | null>(resolve => { later = resolve; });
  offerUpdateNotice(pending, jsonl);
  jsonl.emit({ type: "result", command: "status", data: { message: "ok" } });
  later("999.0.0");
  const stderr: string[] = [];
  await finishUpdateNotice(pending, { json: true, noticeHeld: code => jsonl.noticeHeld(code) }, line => { stderr.push(line); });
  assert.deepEqual(stream.map(line => (JSON.parse(line) as { type: string }).type), ["result"], "stdout ends on the result");
  assert.equal(stderr.length, 1);
});
