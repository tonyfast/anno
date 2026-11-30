import { test } from "node:test";
import assert from "node:assert/strict";
import * as model from "../src/model.js";
import { layers } from "../src/state.js";
import * as exporters from "../src/export.js";
const { exportVisual, exportVision } = exporters;

const { strip } = model;

test("tags are trimmed, de-duplicated and accept comma-separated text or arrays", () => {
  assert.deepEqual(Array.from(model.cleanTags(" a,  b  c ,a,, ")), ["a", "b c"]);
  assert.deepEqual(Array.from(model.cleanTags(["x", " x ", 3, "y"])), ["x", "y"]);
  assert.deepEqual(Array.from(model.cleanTags(undefined)), []);
});

test("normalize keeps tags and defaults to none", () => {
  assert.deepEqual(Array.from(model.normalize({ tags: "a, b" }).tags), ["a", "b"]);
  assert.deepEqual(Array.from(model.normalize({}).tags), []);
});

const region = { shape: "rect", role: "figure", label: "L", tags: ["a b", "<c>"], x: 0.1, y: 0.1, w: 0.5, h: 0.5, children: [] };
const layer = { tag: "div", name: "C", root: { children: [region] },
  img: { getBoundingClientRect: () => ({ width: 200, height: 100 }) },
  layer: { getBoundingClientRect: () => ({ width: 200, height: 100 }) } };
const image = { tag: "img", name: "f.png", root: { children: [region] },
  img: { src: "https://e.test/f.png", naturalWidth: 200, naturalHeight: 100, getBoundingClientRect: () => ({ width: 200, height: 100 }) },
  layer: { getBoundingClientRect: () => ({ width: 200, height: 100 }) } };
layers.push(image, layer);
Object.assign(globalThis, {
  document: { title: "T", baseURI: "https://e.test/" }, location: { href: "https://e.test/" },
  getComputedStyle: () => ({ transform: "none", objectFit: "fill" }),
});
const api = { strip, exportVisual, exportVision };

test("tags are exported to JSON, HTML, SVG, COCO and CVAT", () => {
  assert.deepEqual(Array.from(api.strip(region).tags), ["a b", "<c>"]);
  assert.equal("tags" in api.strip({ ...region, tags: [] }), false);
  assert.match(api.exportVisual("html").text, /data-anno-tags="a b,&lt;c&gt;"/);
  assert.match(api.exportVisual("svg").text, /data-anno-tags="a b,&lt;c&gt;"/);
  assert.deepEqual(Array.from(JSON.parse(api.exportVision("coco").text).annotations[0].tags), ["a b", "<c>"]);
  assert.match(api.exportVision("cvat").text, /<attribute name="tags">a b,&lt;c&gt;<\/attribute>/);
});

test("a container role is exported to JSON and HTML only when set", () => {
  const { exportAll } = exporters;
  const withRole = { ...image, role: "figure", src: "https://e.test/f.png", img: { ...image.img } };
  layers.splice(0, layers.length, withRole);
  globalThis.document.querySelectorAll = () => [];
  assert.equal(exportAll().images[0].role, "figure");
  assert.match(exportVisual("html").text, /<div class="anno-layer" role="figure" aria-label="f\.png"/);
  layers.splice(0, layers.length, { ...withRole, role: null });
  assert.equal("role" in exportAll().images[0], false);
  assert.doesNotMatch(exportVisual("html").text, /anno-layer" role=/);
});
