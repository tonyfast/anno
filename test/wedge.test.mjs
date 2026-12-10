import { test } from "node:test";
import assert from "node:assert/strict";
import { normalize, strip, hitRegion, wedgePoints, wedgePath } from "../src/model.js";
import { validateAnnoData } from "../src/published.js";
import { layers } from "../src/state.js";
import { exportAll, exportVision, exportVisual, svgFor } from "../src/export.js";
import { JSDOM } from "jsdom";
import { build } from "esbuild";

const wedge = (options = {}) => normalize({
  shape: "wedge", x: 0, y: 0, w: 1, h: 1, startAngle: 0, sweepAngle: 90, label: "Slice", ...options,
});

test("wedge geometry handles wraparound, large sweeps, full ellipses, and rotated ancestors", () => {
  const slice = wedge({ startAngle: 315, sweepAngle: 90 });
  assert.equal(hitRegion([slice], 100, 10, 200, 100), slice);
  assert.equal(hitRegion([slice], 190, 50, 200, 100), null);
  assert.equal(hitRegion([slice], 100, 90, 200, 100), null);
  slice.startAngle = 0;
  slice.sweepAngle = 270;
  assert.equal(hitRegion([slice], 190, 50, 200, 100), slice);
  assert.equal(hitRegion([slice], 10, 50, 200, 100), slice);
  assert.equal(hitRegion([slice], 50, 15, 200, 100), null);
  slice.sweepAngle = 360;
  assert.equal(hitRegion([slice], 50, 15, 200, 100), slice);
  assert.equal(wedgePoints(slice).length, 64);
  assert.equal((wedgePath(slice).match(/ A /g) || []).length, 2);

  const parent = normalize({ shape: "rect", x: 0.25, y: 0.25, w: 0.5, h: 0.5, rotation: 90, children: [wedge()] });
  assert.equal(hitRegion([parent], 110, 75, 200, 100), parent.children[0]);
  assert.equal(hitRegion([parent], 90, 25, 200, 100), parent);
});

test("wedge angles survive JSON normalization and invalid angles are rejected", () => {
  const slice = wedge({ startAngle: -45, sweepAngle: 360 });
  assert.deepEqual([slice.startAngle, slice.sweepAngle], [315, 360]);
  assert.deepEqual([normalize(strip(slice)).startAngle, normalize(strip(slice)).sweepAngle], [315, 360]);
  assert.throws(() => normalize({ shape: "wedge", startAngle: 0, sweepAngle: 0 }), /sweepAngle/);
  assert.throws(() => validateAnnoData({ images: [{ src: "image", regions: [{ shape: "wedge", startAngle: 0, sweepAngle: 361 }] }] }), /Expected anno JSON/);
});

test("wedge exports clip descendants and keep the wedge in every format", () => {
  const slice = wedge({ children: [{ shape: "rect", x: 0, y: 0, w: 1, h: 1, label: "Child" }] });
  const layer = { tag: "img", name: "chart.png", src: "chart.png", root: { children: [slice] },
    img: { src: "https://example.test/chart.png", naturalWidth: 200, naturalHeight: 100, getBoundingClientRect: () => ({ width: 200, height: 100 }) },
    layer: { getBoundingClientRect: () => ({ width: 200, height: 100 }) } };
  layers.splice(0, layers.length, layer);
  Object.assign(globalThis, { document: { title: "Chart", baseURI: "https://example.test/" }, location: { href: "https://example.test/" },
    getComputedStyle: () => ({ objectFit: "fill", transform: "none" }) });
  assert.equal(exportAll().images[0].regions[0].sweepAngle, 90);
  const coco = JSON.parse(exportVision("coco").text);
  assert.equal(coco.annotations.length, 2);
  assert.deepEqual(coco.annotations[0].bbox, [100, 0, 100, 50]);
  assert.deepEqual(coco.annotations[1].bbox, [100, 0, 100, 50]);
  assert.ok(Math.abs(coco.annotations[0].area - coco.annotations[1].area) < 1e-6);
  assert.match(exportVision("cvat").text, /<polygon label="Child"/);
  assert.match(svgFor([{ layer, width: 200, height: 100 }]), /clipPath id="clip-1-sector"><path d=/);
  const html = exportVisual("html").text;
  assert.match(html, /data-anno-region="wedge"[^>]+clip-path:polygon/);
  assert.match(html, /clip-path:none!important/);
  assert.match(exportVisual("html-overlay").text, /class="anno-wedge-outline"/);
  slice.children[0].x = 0;
  slice.children[0].y = 0.6;
  slice.children[0].w = 0.2;
  slice.children[0].h = 0.2;
  assert.throws(() => exportVision("coco"), /entirely outside/);
});

test("drawing sibling wedges, cancelling a draft, and editing angles participate in undo", async () => {
  const bundle = await build({ entryPoints: ["src/bookmarklet.js"], bundle: true, write: false, format: "iife" });
  const dom = new JSDOM('<!doctype html><body><div id="art" data-anno-regions="[]"></div></body>', { url: "https://example.test/", runScripts: "outside-only" });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} disconnect() {} };
  window.matchMedia = () => ({ matches: false });
  window.CSS = { escape: (text) => text };
  window.HTMLElement.prototype.setPointerCapture = () => {};
  window.eval(bundle.outputFiles[0].text);
  for (let i = 0; i < 50 && !window.document.querySelector("[data-anno-layer]"); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  const layer = window.document.querySelector("[data-anno-layer]");
  assert.ok(layer);
  layer.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 400 });
  const shadow = window.document.querySelector("[data-anno-toolbar]").shadowRoot;
  shadow.querySelector('[data-tool="wedge"]').click();
  const pointer = (type, x, y) => layer.dispatchEvent(new window.MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }));
  const draw = (x1, y1, x2, y2) => {
    pointer("pointerdown", 200, 200);
    pointer("pointermove", x1, y1);
    pointer("pointerup", x1, y1);
    pointer("pointermove", x2, y2);
    pointer("pointerdown", x2, y2);
    window.document.activeElement?.blur();
  };
  draw(200, 50, 350, 200);
  draw(350, 200, 200, 350);
  const regions = () => window.__anno__.export().images[0].regions;
  assert.deepEqual(Array.from(regions(), (r) => [r.startAngle, r.sweepAngle]), [[0, 90], [90, 90]]);
  pointer("pointerdown", 200, 200);
  pointer("pointermove", 50, 200);
  pointer("pointerup", 50, 200);
  assert.equal(regions().length, 2);
  window.document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(regions().length, 2);
  const sweep = shadow.querySelectorAll('input[name="sweepAngle"]')[1];
  sweep.value = "135";
  sweep.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(regions()[1].sweepAngle, 135);
  shadow.querySelector('[data-act="undo"]').click();
  assert.equal(regions()[1].sweepAngle, 90);
  shadow.querySelector('[data-act="redo"]').click();
  assert.equal(regions()[1].sweepAngle, 135);
  const parent = shadow.querySelector("[data-wedge-parent]");
  parent.value = "selected";
  parent.dispatchEvent(new window.Event("change", { bubbles: true }));
  draw(250, 200, 200, 250);
  assert.equal(regions().length, 2);
  assert.equal(regions()[1].children.length, 1);
  assert.equal(regions()[1].children[0].shape, "wedge");
  assert.match(layer.querySelector("[data-anno-children]").style.clipPath, /^polygon/);
  window.__anno__.setMode("read");
  assert.match(layer.querySelector('[data-anno-region="wedge"]').style.clipPath, /^polygon/);
  assert.equal(layer.querySelectorAll('[data-anno-region="wedge"]').length, 3);
  window.__anno__.destroy();
  dom.window.close();
});
