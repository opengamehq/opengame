import test from "node:test";
import assert from "node:assert/strict";
import { fit, pointer } from "./display.js";
import { compare } from "./check.mjs";

test("fit keeps circles round and registers the pointer after warping", () => {
  assert.throws(() => fit(0,240), RangeError);
  const wide = fit(1920,1080);
  assert.deepEqual(wide,{ x:240, y:0, w:1440, h:1080 });
  assert.deepEqual(pointer(960,540,wide),{ u:0.5, v:0.5 });
  assert.equal(pointer(200,540,wide),null);
  assert.equal(pointer(1680,540,wide,0),null);
  assert.equal(pointer(1679,540,wide,0.25),null);
  assert.equal(pointer(240,540,wide,0).u,0);
  assert.equal(pointer(241,3,wide),null);
  assert.equal(pointer(1320,540,wide).u,0.752);
  assert.equal(pointer(1320,540,wide,0).u,0.75);
  assert.equal(pointer(200,1,fit(400,800)),null);
});
test("an alternating square changes the measured area and brightness", () => {
  const a = new Uint8Array(12);
  assert.equal(compare(a,a,2,2).meanChange,0);
  const b = a.slice();
  b.fill(255,3,6);
  assert.deepEqual(compare(a,b,2,2),{ pixels:4, meanChange:63.75, peak:255, largeChangeFraction:0.25, nearWhiteFraction:0.25 });
  assert.throws(() => compare(a,b,2,3),RangeError);
});
