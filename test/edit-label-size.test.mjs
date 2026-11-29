import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";

const source = readFileSync(new URL("../src/bookmarklet.js", import.meta.url), "utf8");
const match = source.match(/  const editingFontSize = .*;/);
assert.ok(match, "editing font size calculation is present");
const size = runInNewContext(`${match[0]}\neditingFontSize`);

test("editing label size increases below half the viewport and is capped", () => {
  assert.equal(size(800, 1000), 12);
  assert.equal(size(500, 1000), 12);
  assert.equal(size(400, 1000), 15);
  assert.equal(size(250, 1000), 24);
  assert.equal(size(100, 1000), 24);
});
