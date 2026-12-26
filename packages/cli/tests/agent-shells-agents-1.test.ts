import test from "node:test";
import assert from "node:assert/strict";
import { sweep } from "./agent-shells-sweep";

/* The sweep inside each agent's shell. The rest of the agent-shell suite is agent-shells.test.ts,
   which says why.

   Until 25 Dec 2026 every command ran once under each marker, about 280 starts of the CLI. With
   stdout a pipe agentMode() has already answered yes before it looks at a marker, and which
   marker is set changes one thing only: the agent the skills are installed for (chooseAgents in
   src/skills.ts). So every command runs with all the markers set at once, and the commands that
   install skills run under each one alone. That each marker is read by itself is agentMode's own
   case in agent-shells.test.ts. */
const MARKERS = [{ CLAUDECODE: "1" }, { CODEX_SANDBOX: "seatbelt" }, { CURSOR_AGENT: "1" }, { OPENCODE: "1" }];

test("the same holds inside Claude Code, Codex, Cursor and OpenCode, by their own markers", async () => {
  assert.deepEqual(await sweep("json", Object.assign({}, ...MARKERS)), [], "every marker at once");
  for (const marker of MARKERS) assert.deepEqual(await sweep("json", marker, false, ["init", "skills", "setup"]), [], JSON.stringify(marker));
});
