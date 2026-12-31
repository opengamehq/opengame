import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadManifest } from "../src/files";
import { initProject } from "../src/init";
import { Output } from "../src/output";

/* Stats, and boards from a stat (docs/cloud-saves.md) as a creator meets them in a
   terminal. The rules are packages/shared's and the schema is packages/protocol's; what is held here
   is that each mistake reaches the person as one finding, with where it is and what to write. */
const base = { title: "Night shift", description: "Survive until dawn with a light and a dwindling battery.", genre: "shooter-survival", controls: ["keyboard", "mouse"] };
const board = { key: "xp", order: "desc", label: "XP", from: "stat:xp" };

async function folder<T>(manifest: Record<string, unknown>, run: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "og-stats-manifest-"));
  try {
    await writeFile(join(root, "index.html"), "<!doctype html><title>Night shift</title><canvas></canvas>");
    await writeFile(join(root, "opengame.json"), JSON.stringify(manifest));
    return await run(root);
  } finally { await rm(root, { recursive: true, force: true }); }
}
async function findings(patch: Record<string, unknown>) {
  const lines: string[] = [];
  await folder({ ...base, ...patch }, root => assert.rejects(loadManifest(root, new Output("jsonl", line => { lines.push(line); })), { code: "manifest_invalid" }));
  return lines.map(line => JSON.parse(line)).filter(event => event.type === "finding").map(event => [event.finding.evidence.observed, event.finding.fix] as [string, string]);
}

test("a game with stats, and boards that show them, reads as it was written", async () => {
  const declared = { stats: [{ key: "xp", op: "add" }], leaderboards: [board] };
  const read = await folder({ ...base, ...declared }, root => loadManifest(root));
  assert.deepEqual([read.stats, read.leaderboards], [declared.stats, declared.leaderboards]);
});

test("check says each mistake once, where it is and what to write instead", async () => {
  const cases: [Record<string, unknown>, RegExp, string][] = [
    [{ stats: [{ key: "xp", op: "sum" }] }, /^stats\.0\.op: Choose an op: add, max, min, set\.$/, "stats.0.op"],
    [{ leaderboards: [board] }, /^leaderboards\.0: xp: it shows the stat xp, which this game does not declare\. Add xp to stats\.$/, "leaderboards.0"],
    [{ stats: [{ key: "xp", op: "add" }], leaderboards: [{ ...board, order: "asc" }] }, /order must be desc, because xp is a stat with op add\.$/, "leaderboards.0"],
    [{ stats: [{ key: "xp", op: "add" }], leaderboards: [{ ...board, max: 100 }] }, /has only key, label, order, scoreLabel and format beside from\.$/, "leaderboards.0"],
    [{ stats: [{ key: "xp", op: "add", startFrom: "xp" }], leaderboards: [board] }, /shows xp itself\. Name the board that holds the players' scores now\.$/, "stats.0"],
  ];
  for (const [patch, observed, field] of cases) {
    const found = await findings(patch);
    assert.equal(found.length, 1, JSON.stringify(found));
    assert.match(found[0]![0], observed);
    assert.equal(found[0]![1], `Correct ${field} in opengame.json.`);
  }
});

test("init on a half-written file fills what is blank and says what is wrong with the stats", async () => {
  await folder({ ...base, description: "", leaderboards: [board] }, async root => {
    const result = await initProject(root, { description: base.description });
    assert.deepEqual(result.needs, ["leaderboards.0"]);
    assert.match(result.message, /Still to correct in opengame\.json:\nleaderboards\.0: xp: it shows the stat xp, which this game does not declare\. Add xp to stats\./);
  });
});
