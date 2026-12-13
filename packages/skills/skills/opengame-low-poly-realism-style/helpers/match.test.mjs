import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePPM, encodePPM, stats, compare } from "./match.mjs";

// Synthetic frames: a hazy grey-brown street versus a saturated, crisp resort.
function frame(width, height, paint) {
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [r, g, b] = paint(x, y);
    rgb.set([r, g, b], (y * width + x) * 3);
  }
  return { width, height, rgb };
}
const gritty = (w = 64, h = 48) => frame(w, h, (x, y) => {
  if (y < h / 3) return [120 + (x % 2) * 4, 118, 112];          // hazy sky, low contrast
  if (y > (2 * h) / 3) return (x + y) % 7 < 2 ? [18, 16, 14] : [86, 78, 66]; // grimy ground
  return x % 16 < 3 ? [20, 18, 16] : [74, 70, 64];              // occluded facades
});
const resort = (w = 64, h = 48) => frame(w, h, (x, y) => {
  if (y < h / 3) return x % 2 ? [40, 150, 255] : [250, 250, 255]; // crisp vivid sky
  if (y > (2 * h) / 3) return [240, 200, 120];
  return x % 4 < 2 ? [255, 80, 160] : [40, 220, 200];
});

test("PPM round trip with comments", () => {
  const f = gritty(4, 3);
  const bytes = encodePPM(f.width, f.height, f.rgb);
  const text = new TextEncoder().encode("P6 # c\n4 3\n255\n");
  const withComment = new Uint8Array([...text, ...f.rgb]);
  for (const b of [bytes, withComment]) {
    const p = parsePPM(b);
    assert.equal(p.width, 4);
    assert.deepEqual([...p.rgb], [...f.rgb]);
  }
  assert.throws(() => parsePPM(new TextEncoder().encode("P3\n1 1\n255\n0 0 0")), /P6/);
  assert.throws(() => parsePPM(new TextEncoder().encode("P6\n2 2\n255\n\0")), /truncated/);
});

test("a frame matches itself and a resized copy", () => {
  assert.ok(compare(gritty(), gritty()).ok);
  assert.ok(compare(gritty(64, 48), gritty(128, 96)).ok);
});

test("a saturated, crisp, unoccluded frame fails with actionable hints", () => {
  const { ok, rows } = compare(gritty(), resort());
  assert.equal(ok, false);
  const failed = new Map(rows.filter(r => !r.ok).map(r => [r.metric, r.hint]));
  assert.match(failed.get("saturation"), /desaturate/);
  assert.match(failed.get("vividShare"), /vivid/);
  assert.match(failed.get("darkShare"), /shadow mass/);
  assert.match(failed.get("depthContrast"), /fog/);
  assert.match(failed.get("edgeDensity"), /HUD|edge/);
});

test("stats move in the expected direction", () => {
  const g = stats(gritty()), r = stats(resort());
  assert.ok(g.depthContrast < 1 && r.depthContrast > 1);
  assert.ok(g.saturation < r.saturation && g.darkShare > r.darkShare);
  const hud = stats(resort(), [0, 0, 0.5, 0.25]);
  assert.ok(hud.edgeDensity > 0.3);
});

test("reject bad regions, tolerances and aspect", () => {
  assert.throws(() => stats(gritty(), [0.5, 0, 0.5, 1]), /Region/);
  assert.throws(() => compare(gritty(), gritty(), { tolerances: { blur: 1 } }), /Unknown/);
  assert.throws(() => compare(gritty(), gritty(), { tolerances: { p50: 0 } }), /positive/);
  assert.throws(() => compare(gritty(64, 48), gritty(64, 36)), /Aspect/);
  assert.ok(compare(gritty(64, 48), gritty(64, 36), { allowAspect: true }).rows.length > 0);
});
