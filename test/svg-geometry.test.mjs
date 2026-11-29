import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";

const source = readFileSync(new URL("../src/bookmarklet.js", import.meta.url), "utf8");
const start = source.indexOf("  const annotationBox =");
const end = source.indexOf("  const createLayer =", start);
assert.ok(start >= 0 && end > start);
const annotationBox = runInNewContext(`${source.slice(start, end)}\nannotationBox`);

const viewport = { left: 10, top: 20, right: 210, bottom: 220, width: 200, height: 200 };
const svg = (matrix, box = { x: 0, y: 0, width: 200, height: 100 }) => ({
  tagName: "svg",
  hasAttribute: () => true,
  getBoundingClientRect: () => viewport,
  viewBox: { baseVal: box },
  getScreenCTM: () => matrix,
});
const plain = (value) => JSON.parse(JSON.stringify(value));

test("SVG annotation bounds follow the rendered viewBox when letterboxed", () => {
  const box = annotationBox(svg({ a: 1, b: 0, c: 0, d: 1, e: 10, f: 70 }));
  assert.deepEqual(plain(box), { left: 10, top: 70, width: 200, height: 100, clip: "inset(0% 0% 0% 0%)" });
});

test("SVG annotation bounds account for viewBox origins and crop to the viewport", () => {
  const box = annotationBox(svg({ a: 2, b: 0, c: 0, d: 2, e: -110, f: 0 }, { x: 10, y: 10, width: 200, height: 100 }));
  assert.deepEqual(plain(box), { left: -90, top: 20, width: 400, height: 200, clip: "inset(0% 25% 0% 25%)" });
});

test("non-SVG and unsupported SVG transforms retain viewport positioning", () => {
  const img = { tagName: "IMG", getBoundingClientRect: () => viewport };
  assert.deepEqual(plain(annotationBox(img)), { left: 10, top: 20, width: 200, height: 200, clip: "" });
  const rotated = svg({ a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 });
  assert.deepEqual(plain(annotationBox(rotated)), plain(annotationBox(img)));
});
