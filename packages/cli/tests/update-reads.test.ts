import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forgetRead, lastRead, rememberReads } from "../src/update-reads";

/* Greptile on opengamehq/opengame#137: two commands that each loaded the file and saved it whole
   dropped each other's reads. Each change now holds the file's lock from read to write. */
test("reads remembered at the same time are all kept, and a forget beside them drops only its own", async () => {
  const directory = await mkdtemp(join(tmpdir(), "og-update-reads-"));
  try {
    const origin = "https://opengame.io";
    const ids = Array.from({ length: 12 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
    await rememberReads(origin, [{ id: "gone", revision: "r-gone" }], Date.now(), directory);
    await Promise.all([...ids.map(id => rememberReads(origin, [{ id, revision: `r-${id}` }], Date.now(), directory)), forgetRead(origin, "gone", directory)]);
    for (const id of ids) assert.equal(await lastRead(origin, id, directory), `r-${id}`, id);
    assert.equal(await lastRead(origin, "gone", directory), undefined);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
