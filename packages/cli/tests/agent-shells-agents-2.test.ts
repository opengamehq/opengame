import test from "node:test";
import assert from "node:assert/strict";
import { sweep } from "./agent-shells-sweep";

/* Cursor's shell under a terminal, a file of its own so node runs it beside the others. The rest of the agent-shell suite is agent-shells.test.ts, which says why. */

test("the same holds inside Cursor under a terminal, by its own marker", async () => {
  // Cursor's agent runs commands in a real terminal, so its marker is all there is to go on.
  assert.deepEqual(await sweep("plain", { CURSOR_AGENT: "1" }, true), [], "CURSOR_AGENT under a terminal");
});
