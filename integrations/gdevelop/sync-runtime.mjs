// Keep the imported extension self-contained while editing its runtime as normal JS.
// With --check, report a stale embedded copy and exit 1 without writing, so a test can
// catch a runtime.js edit that nobody synced into the file GDevelop actually imports.
import { readFile, writeFile } from "node:fs/promises";
const check = process.argv.includes("--check");
const path = new URL("./OpenGame.json", import.meta.url);
const extension = JSON.parse(await readFile(path, "utf8"));
const source = await readFile(new URL("./runtime.js", import.meta.url), "utf8");
const startup = extension.eventsFunctions.find(fn => fn.name === "onFirstSceneLoaded");
if (!startup) throw new Error("OpenGame.json is missing its startup event");
const expected = (source + "\ninstallOpenGameExtension(gdjs);").split(/\r?\n/);
if (check) {
  if (JSON.stringify(startup.events[0].inlineCode) !== JSON.stringify(expected)) {
    console.error("OpenGame.json embeds a stale runtime. Run node integrations/gdevelop/sync-runtime.mjs.");
    process.exit(1);
  }
  console.log("OpenGame.json embeds the current runtime.js.");
} else {
  startup.events[0].inlineCode = expected;
  await writeFile(path, JSON.stringify(extension, null, 2) + "\n");
}
