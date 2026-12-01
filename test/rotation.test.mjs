import { test } from "node:test";
import assert from "node:assert/strict";
import * as model from "../src/model.js";
import { layers } from "../src/state.js";
import { exportVision, svgFor, exportAll } from "../src/export.js";

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

test("rotation is normalised, rect-only, and omitted when zero", () => {
  assert.equal(model.wrapAngle(190), -170);
  assert.equal(model.wrapAngle(-540), 180);
  assert.equal(model.wrapAngle("x"), 0);
  assert.equal(model.normalize({ shape: "rect", rotation: 45 }).rotation, 45);
  assert.equal("rotation" in model.normalize({ shape: "circle", rotation: 45 }), false);
  assert.equal("rotation" in model.normalize({ rotation: 0 }), false);
  assert.equal(model.strip({ shape: "rect", x: 0, y: 0, w: 1, h: 1, rotation: 30, label: "", children: [] }).rotation, 30);
  assert.equal("rotation" in model.strip({ shape: "rect", x: 0, y: 0, w: 1, h: 1, label: "", children: [] }), false);
});

test("hit testing and local points undo rotation, including through a turned parent", () => {
  // 200x100 layer; a 100x50 rect centred at (100,50) turned 90deg covers x 75..125, y 0..100.
  const r = model.normalize({ shape: "rect", x: 0.25, y: 0.25, w: 0.5, h: 0.5, rotation: 90 });
  assert.equal(model.hitRegion([r], 100, 10, 200, 100), r);
  assert.equal(model.hitRegion([r], 60, 50, 200, 100), null);
  const p = model.localPoint([r], 100, 10, 200, 100);
  close(p.x, 0.1); close(p.y, 0.5);
  const child = model.normalize({ x: 0, y: 0, w: 0.5, h: 0.5 });
  r.children.push(child);
  // The child's flat box is (50..100, 25..50) rotated about (100,50): it lands at x 100..125, y 0..50.
  assert.equal(model.hitRegion([r], 110, 20, 200, 100), child);
  assert.equal(model.hitRegion([r], 110, 90, 200, 100), r);
});

test("exports carry the turn: JSON, COCO polygon, CVAT box rotation, SVG transform", () => {
  const r = model.normalize({ shape: "rect", x: 0.25, y: 0.25, w: 0.5, h: 0.5, rotation: 90, label: "R" });
  const layer = { tag: "img", name: "f.png", src: "f.png", root: { children: [r] }, img: {
    src: "https://e.test/f.png", naturalWidth: 200, naturalHeight: 100, getBoundingClientRect: () => ({ width: 200, height: 100 }) },
    layer: { getBoundingClientRect: () => ({ width: 200, height: 100 }) } };
  layers.splice(0, layers.length, layer);
  Object.assign(globalThis, {
    document: { title: "T", baseURI: "https://e.test/" }, location: { href: "https://e.test/" },
    getComputedStyle: () => ({ objectFit: "fill", transform: "none" }), confirm: () => true,
  });
  assert.equal(exportAll().images[0].regions[0].rotation, 90);
  const coco = JSON.parse(exportVision("coco").text).annotations[0];
  assert.deepEqual(coco.bbox, [75, 0, 50, 100]);
  assert.equal(coco.area, 5000);
  assert.match(exportVision("cvat").text, /xtl="50" ytl="25" xbr="150" ybr="75" rotation="90"/);
  assert.match(svgFor([{ layer, width: 200, height: 100 }]), /<g transform="rotate\(90 100 50\)"/);
});

test("exports do not invent an aria-label for unlabelled regions", async () => {
  const { svgFor, exportVisual } = await import("../src/export.js");
  const r = model.normalize({ shape: "rect", x: 0, y: 0, w: 0.5, h: 0.5 });
  const layer = { tag: "div", name: "C", root: { children: [r] },
    layer: { getBoundingClientRect: () => ({ width: 200, height: 100 }) }, img: {} };
  layers.splice(0, layers.length, layer);
  assert.doesNotMatch(svgFor([{ layer, width: 200, height: 100 }]), /rect region|<title>/);
  assert.doesNotMatch(exportVisual("html").text, /rect region|data-anno-region="rect"[^>]*aria-label/);
  r.label = "L";
  assert.match(svgFor([{ layer, width: 200, height: 100 }]), /aria-label="L"><title>L<\/title>/);
});

test("containers span their parent, are transparent to hits, and export without a box", async () => {
  const { exportVisual } = await import("../src/export.js");
  const item = { shape: "rect", x: 0.5, y: 0.5, w: 0.25, h: 0.25, label: "Item", role: "listitem" };
  const list = { shape: "container", role: "list", x: 0.3, y: 0.3, w: 0.1, h: 0.1, rotation: 20, children: [item] };
  const main = model.normalize({ shape: "container", role: "main", label: "Main", children: [list] });
  const feed = model.normalize({ shape: "container", role: "feed", children: [{ shape: "rect", x: 0, y: 0, w: 0.2, h: 0.2, label: "Post", role: "article" }] });
  assert.deepEqual([main.x, main.y, main.w, main.h], [0, 0, 1, 1]);
  assert.equal("rotation" in main.children[0], false);
  assert.equal(model.strip(main).shape, "container");
  const roots = [main, feed];
  assert.equal(model.hitRegion(roots, 10, 10, 200, 100), feed.children[0]);
  assert.equal(model.hitRegion(roots, 120, 60, 200, 100), main.children[0].children[0]);
  assert.equal(model.hitRegion(roots, 190, 5, 200, 100), null);
  const layer = { tag: "img", name: "f.png", src: "f.png", root: { children: roots }, img: {
    src: "https://e.test/f.png", naturalWidth: 200, naturalHeight: 100, getBoundingClientRect: () => ({ width: 200, height: 100 }) },
    layer: { getBoundingClientRect: () => ({ width: 200, height: 100 }) } };
  layers.splice(0, layers.length, layer);
  Object.assign(globalThis, {
    document: { title: "T", baseURI: "https://e.test/" }, location: { href: "https://e.test/" },
    getComputedStyle: () => ({ objectFit: "fill", transform: "none" }), confirm: () => true,
  });
  const coco = JSON.parse(exportVision("coco").text).annotations;
  assert.deepEqual(coco.map((a) => a.bbox), [[100, 50, 50, 25], [0, 0, 40, 20]]);
  const html = exportVisual("html").text;
  assert.match(html, /data-anno-region="container"[^>]*role="main" aria-label="Main"[^>]*style="inset:0"/);
  assert.match(html, /role="feed"/);
  assert.match(svgFor([{ layer, width: 200, height: 100 }]), /<g role="main" aria-label="Main"><title>Main<\/title><g role="list">/);
});
