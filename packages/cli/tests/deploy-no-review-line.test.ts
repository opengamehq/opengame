import test from "node:test";
import assert from "node:assert/strict";
import type { OperationSummary, Submission } from "@opengame/protocol";
import { noReviewLine } from "../src/deploy";

/* Greptile on opengamehq/opengame#136: `status` on a published jam game whose new build stays
   private after the close showed the older release's review alone, and never why the new build
   cannot go live. The reason is said beside it, named as this deploy's. */
const op = (noReview?: OperationSummary["noReview"]) => ({ id: "33333333-3333-4333-8333-333333333333", state: "ready", gameId: "11111111-1111-4111-8111-111111111111",
  releaseId: "77777777-7777-4777-8777-777777777777", error: null, ...(noReview ? { noReview } : {}) }) as OperationSummary;
const review = (releaseId: string) => ({ releaseId }) as Submission;
const frozen = { code: "jam_entry_judged", settled: true, message: "Entries for Fixture jam closed. It stays a private preview you can keep playing." };

test("a deploy's no-review reason is said alone, beside an older release's review, and once", () => {
  assert.deepEqual(noReviewLine(op(frozen), null), [frozen.message]);
  assert.deepEqual(noReviewLine(op(frozen), review("44444444-4444-4444-8444-444444444444")), [`This deploy, release 77777777: ${frozen.message}`]);
  assert.deepEqual(noReviewLine(op(frozen), review("77777777-7777-4777-8777-777777777777")), [], "its own review is the news");
  assert.deepEqual(noReviewLine(op(frozen), null, true), [], "a notice already said it");
  assert.deepEqual(noReviewLine(op(), null), []);
});
