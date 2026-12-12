import test from "node:test";
import assert from "node:assert/strict";
import { relatedHandle, relatedIdentifier } from "../src/catalog";

/* The names a creator links a related game by (8 Dec 2026). The server resolves with these and the
   CLI matches with them, so both read an address the same way, and an address naming somebody else
   is never read as the account's own game of the same slug. */
test("a related game's address reduces to the name it is matched on", () => {
  assert.equal(relatedIdentifier("https://opengame.io/@fate/og-snipes"), "og-snipes");
  assert.equal(relatedIdentifier("https://opengame.io/g/2evji5t7xw"), "2evji5t7xw");
  assert.equal(relatedIdentifier("/g/2EVJI5T7XW"), "2evji5t7xw");
  assert.equal(relatedIdentifier("@fate/og-snipes"), "og-snipes");
  assert.equal(relatedIdentifier("  OG-Snipes "), "og-snipes");
  assert.equal(relatedIdentifier("/g/%E0"), "%e0", "a malformed escape is matched as written, not thrown");
});

test("the handle an address names, or none", () => {
  assert.equal(relatedHandle("og-snipes"), null);
  assert.equal(relatedHandle("2evji5t7xw"), null);
  assert.equal(relatedHandle("/g/2evji5t7xw"), null);
  assert.equal(relatedHandle("@fate/og-snipes"), "fate");
  assert.equal(relatedHandle("https://opengame.io/@Fate/og-snipes"), "fate");
  assert.equal(relatedHandle("https://opengame.io/@someone-else/og-snipes"), "someone-else");
  assert.equal(relatedHandle("https://opengame.io/@fate"), null, "a profile names no game");
});
