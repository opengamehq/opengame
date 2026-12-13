import { test } from "node:test";
import assert from "node:assert/strict";
import { verify } from "./verify.mjs";

const pair = (a, b) => new Uint8Array([a, a, a, b, b, b]);
const clear = pair(255, 0);
const check = { name: "clock", ink: [0, 0, 1, 1], back: [1, 0, 1, 1] };
const run = (tube, extra = {}) => verify(2, 1, clear, tube, [{ ...check, ...extra }]);

test("a steady HUD passes, with sRGB decoded before comparison", () => {
  const { ok, results: [row] } = run(pair(240, 0));
  assert.ok(ok);
  assert.equal(row.cleanRatio, 21);
  assert.ok(Math.abs(row.tubeRatio - 18.42734) < 0.0001);
  assert.ok(run(clear, { minRatio: 21, retain: 1 }).ok);
});

test("measure the whole box and follow a sample moved by the lens", () => {
  const frame = Uint8Array.from([...pair(255, 0), ...pair(0, 0)]);
  const moved = Uint8Array.from([...pair(0, 0), ...pair(255, 0)]);
  const row = { ...check, ink: [0, 0, 1, 2], back: [1, 0, 1, 2] };
  assert.equal(verify(2, 2, frame, moved, [row]).results[0].cleanRatio, 11);
  assert.equal(verify(2, 2, frame, moved, [check]).ok, false);
  assert.ok(verify(2, 2, frame, moved, [{ ...check, tubeInk: [0, 1, 1, 1] }]).ok);
});

test("catch washed out, inverted and already unreadable samples", () => {
  const washed = run(pair(180, 0));
  assert.equal(washed.ok, false);
  assert.deepEqual(washed.results[0].failures, ["contrast retention"]);
  assert.deepEqual(run(pair(0, 255)).results[0].failures, ["reversed contrast"]);
  assert.ok(run(pair(0, 0)).results[0].failures.includes("tube contrast"));
  assert.equal(verify(2, 1, pair(60, 65), clear, [check]).ok, false);
  const mixed = verify(2, 1, clear, pair(180, 0), [{ ...check, name: "door", retain: 0.4 }, check]);
  assert.equal(mixed.ok, false);
  assert.equal(mixed.results[0].failures.length, 0);
});

test("reject empty, ambiguous or malformed input", () => {
  for (const checks of [[], null, [check, check], Array(1)]) {
    assert.throws(() => verify(2, 1, clear, clear, checks));
  }
  for (const width of [NaN, Infinity, -2, 0, 0.5]) {
    assert.throws(() => verify(width, 1, clear, clear, [check]), /width/);
  }
  for (const bytes of [new Uint8Array(7), new Uint8Array(5), new Float32Array(6), Array(6)]) {
    assert.throws(() => run(bytes), /RGB bytes/);
  }
  for (const extra of [
    { name: "" }, { minRato: 3 }, { minRatio: NaN }, { minRatio: 1 }, { retain: Infinity },
    { ink: [0, 0, 0, 1] }, { tubeInk: [1, 0, 2, 1] }, { back: [0.2, 0, 1, 1] },
    { tubeBack: Array(4) }, { back: null }, { retain: -1 }, { minRatio: "4.5" }
  ]) assert.throws(() => run(clear, extra));
});
