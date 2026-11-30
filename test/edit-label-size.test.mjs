import { test } from "node:test";
import assert from "node:assert/strict";
import { editingFontSize as size } from "../src/constants.js";

test("editing label size increases below half the viewport and is capped", () => {
  assert.equal(size(800, 1000), 12);
  assert.equal(size(500, 1000), 12);
  assert.equal(size(400, 1000), 15);
  assert.equal(size(250, 1000), 24);
  assert.equal(size(100, 1000), 24);
});
