import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";

const source = readFileSync(new URL("../src/bookmarklet.js", import.meta.url), "utf8");
const slice = (a, b) => {
  const first = source.indexOf(a), last = source.indexOf(b, first);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
};
const model = runInNewContext(`${slice("  // Tags are short", "  const number =")}
  ${slice("  const normalize = ", "  const sessionSources =")}
  const sessionSources = new Set(); const ROLES = ["group"];
  ({ cleanTags, normalize })`);

test("tags are trimmed, de-duplicated and accept comma-separated text or arrays", () => {
  assert.deepEqual(Array.from(model.cleanTags(" a,  b  c ,a,, ")), ["a", "b c"]);
  assert.deepEqual(Array.from(model.cleanTags(["x", " x ", 3, "y"])), ["x", "y"]);
  assert.deepEqual(Array.from(model.cleanTags(undefined)), []);
});

test("normalize keeps tags and defaults to none", () => {
  assert.deepEqual(Array.from(model.normalize({ tags: "a, b" }).tags), ["a", "b"]);
  assert.deepEqual(Array.from(model.normalize({}).tags), []);
});

const exportSource = slice("  const strip =", "  // Toolbar lives in a shadow root");
const region = { shape: "rect", role: "figure", label: "L", tags: ["a b", "<c>"], x: 0.1, y: 0.1, w: 0.5, h: 0.5, children: [] };
const layer = { tag: "div", name: "C", root: { children: [region] },
  img: { getBoundingClientRect: () => ({ width: 200, height: 100 }) },
  layer: { getBoundingClientRect: () => ({ width: 200, height: 100 }) } };
const image = { tag: "img", name: "f.png", root: { children: [region] },
  img: { src: "https://e.test/f.png", naturalWidth: 200, naturalHeight: 100, getBoundingClientRect: () => ({ width: 200, height: 100 }) },
  layer: { getBoundingClientRect: () => ({ width: 200, height: 100 }) } };
const api = runInNewContext(`${exportSource}\n({ strip, exportVisual, exportVision })`, {
  layers: [image, layer], URL, document: { title: "T", baseURI: "https://e.test/" }, location: { href: "https://e.test/" },
  getComputedStyle: () => ({ transform: "none", objectFit: "fill" }), depthColor: () => "#123456",
});

test("tags are exported to JSON, HTML, SVG, COCO and CVAT", () => {
  assert.deepEqual(Array.from(api.strip(region).tags), ["a b", "<c>"]);
  assert.equal("tags" in api.strip({ ...region, tags: [] }), false);
  assert.match(api.exportVisual("html").text, /data-anno-tags="a b,&lt;c&gt;"/);
  assert.match(api.exportVisual("svg").text, /data-anno-tags="a b,&lt;c&gt;"/);
  assert.deepEqual(Array.from(JSON.parse(api.exportVision("coco").text).annotations[0].tags), ["a b", "<c>"]);
  assert.match(api.exportVision("cvat").text, /<attribute name="tags">a b,&lt;c&gt;<\/attribute>/);
});
