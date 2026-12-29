import test from "node:test";
import assert from "node:assert/strict";
import { DOWN, ENTER, asking, choiceOf, type, waiting } from "./events-fixture";

/* Jams and fests asked of a person, in a real pseudo-terminal. */

test("a person who left the answers out is asked the theme, the category, then the choice inside it", async () => {
  const done = await type(["publish", "--jam", "night"], [["fit the theme?", DOWN + ENTER], ["Choose the lamp for", DOWN + ENTER], ["Choose the shade under", DOWN + DOWN + ENTER]], { game: waiting });
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, /MARKER-THEME: MARKER-BRIEF\. A second sentence of it\./, "the theme is printed whole");
  assert.deepEqual(done.sent, [{ themeConfirmed: true, category: "lantern", subcategory: "glass" }]);
  const some = await type(["publish", "--jam", "night", "--theme-ok", "--category", "torch"], [["Choose the shade under", DOWN + ENTER]], { game: waiting });
  assert.deepEqual(some.sent, [{ themeConfirmed: true, category: "torch", subcategory: "oil" }], "only what is missing is asked");
});

test("Enter alone never enters an event, at any of the questions", async () => {
  for (const answers of [
    [["fit the theme?", ENTER]],
    [["fit the theme?", DOWN + ENTER], ["Choose the lamp for", ENTER]],
    [["fit the theme?", DOWN + ENTER], ["Choose the lamp for", DOWN + ENTER], ["Choose the shade under", ENTER]],
  ] as [string, string][][]) {
    const left = await type(["publish", "--jam", "night"], answers, { game: waiting });
    assert.equal(left.code, 2, left.out);
    assert.match(left.out, /Nothing was published\. To publish without entering Night Fest: opengame publish --no-jam/);
    assert.deepEqual(left.wrote, []);
  }
  const after = await type(["publish"], [["Enter Paper Boat Rapids in an event?", ENTER]], { choices: [choiceOf(asking)] });
  assert.equal(after.code, 0, after.out);
  assert.match(after.out, /SUB-1455: already live[\s\S]*One event is open:[\s\S]*Paper Boat Rapids is in the marketplace only\./);
  assert.deepEqual(after.wrote, []);
});

test("after a publish with no --jam, a person can pick the event and answer it", async () => {
  const done = await type(["publish"], [["in an event?", DOWN + ENTER], ["fit the theme?", DOWN + ENTER], ["Choose the lamp for", DOWN + DOWN + ENTER], ["Choose the shade under", DOWN + ENTER]], { choices: [choiceOf(asking)] });
  assert.equal(done.code, 0, done.out);
  assert.deepEqual(done.sent, [{ themeConfirmed: true, category: "torch", subcategory: "oil" }]);
  assert.match(done.out, /Category: Torch, Oil\./);
});

/* Mutation: ask for the shade again instead of refusing. Red. */
test("a subcategory somebody typed is never swapped for another: one under a different category is refused", async () => {
  const wrong = await type(["publish", "--jam", "night", "--theme-ok", "--subcategory", "oil"], [["Choose the lamp for", DOWN + ENTER]], { game: waiting });
  assert.equal(wrong.code, 2, wrong.out);
  assert.match(wrong.out, /--subcategory oil is not on Night Fest's list for the shade under Lantern\./);
  assert.deepEqual(wrong.wrote, []);
  const right = await type(["publish", "--jam", "night", "--theme-ok", "--subcategory", "oil"], [["Choose the lamp for", DOWN + DOWN + ENTER]], { game: waiting });
  assert.deepEqual(right.sent, [{ themeConfirmed: true, category: "torch", subcategory: "oil" }]);
});

test("a game already in one event is never said to be in the marketplace only", async () => {
  const held = choiceOf({ ...asking, key: "dawn", name: "Dawn Jam", kind: "jam" }, { enteredEntryId: "e9", pickable: false });
  const left = await type(["publish"], [["Enter Paper Boat Rapids in another event?", ENTER]], { choices: [held, choiceOf(asking)] });
  assert.equal(left.code, 0, left.out);
  assert.match(left.out, /Paper Boat Rapids stays entered in Dawn Jam\./);
  assert.doesNotMatch(left.out, /marketplace only/i);
});

/* Mutation: send themeConfirmed for every event that asks. Red. */
test("changing the category of a game already entered never says the theme was confirmed", async () => {
  const done = await type(["publish", "--jam", "night", "--category", "torch"], [["Choose the shade under", DOWN + ENTER]], { game: waiting, choices: [choiceOf(asking, { enteredEntryId: "e1", pickable: false })] });
  assert.equal(done.code, 0, done.out);
  assert.deepEqual(done.sent, [{ themeConfirmed: false, category: "torch", subcategory: "oil" }]);
});
