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

test("reading font fits the largest .05em step within 1em..6em", async () => {
  const { fitFontSize } = await import("../src/constants.js");
  assert.equal(fitFontSize(() => true), 6);
  assert.equal(fitFontSize(() => false), 1);
  assert.equal(Math.round(fitFontSize((em) => em <= 2.34) * 100), 230);
});
