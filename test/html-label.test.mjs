import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { build } from "esbuild";
import { labelContent } from "../src/labels.js";
import { normalize, strip, persistentRegions, sessionRegion } from "../src/model.js";
import { layers } from "../src/state.js";
import { exportAll, exportVisual, exportVision } from "../src/export.js";

const setup = () => {
  const dom = new JSDOM("<!doctype html><title>Test</title>", { url: "https://example.test/" });
  globalThis.document = dom.window.document;
  globalThis.location = dom.window.location;
  globalThis.getComputedStyle = () => ({ transform: "none", objectFit: "fill" });
  return dom;
};

test("HTML labels preserve safe formatting and remove active content and attributes", () => {
  const dom = setup();
  const raw = 'Hello <strong onclick="alert(1)">world</strong><br><em style="color:red">again</em>' +
    '<script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">link</a>' +
    '<svg><a onload="alert(1)">bad</a></svg><iframe src="https://example.test/"></iframe>';
  assert.deepEqual(labelContent({ label: raw, labelFormat: "html" }), {
    text: "Hello world\nagainlink",
    html: "Hello <strong>world</strong><br><em>again</em>link",
  });
  assert.deepEqual(labelContent({ label: "<strong>plain</strong>" }), { text: "<strong>plain</strong>", html: null });
  dom.window.close();
});

test("HTML label format survives model, session, and JSON round trips", () => {
  const region = normalize({ label: "<b>Rich</b>", labelFormat: "html", children: [{ label: "Text" }] });
  assert.equal(region.labelFormat, "html");
  assert.equal(region.children[0].labelFormat, undefined);
  assert.deepEqual(normalize(strip(region)), region);
  assert.equal(normalize({ labelFormat: "invalid" }).labelFormat, undefined);
  assert.equal(persistentRegions([sessionRegion(region, "pasted")]).length, 0);
});

test("exports preserve safe HTML but use plain accessible names and text-only formats", () => {
  const dom = setup();
  const region = normalize({ label: 'A <strong onclick="bad()">bold &amp; bright</strong><img src=x onerror=bad()>',
    labelFormat: "html", role: "figure", x: 0.1, y: 0.2, w: 0.5, h: 0.5 });
  const img = { src: "https://example.test/image.png", naturalWidth: 200, naturalHeight: 100,
    getBoundingClientRect: () => ({ width: 200, height: 100 }) };
  layers.splice(0, layers.length, { tag: "img", name: "image", src: img.src, img,
    root: { children: [region] }, layer: { getBoundingClientRect: () => ({ width: 200, height: 100 }) } });
  const json = exportAll().images[0].regions[0];
  assert.equal(json.label, region.label);
  assert.equal(json.labelFormat, "html");
  for (const format of ["html", "html-overlay"]) {
    const text = exportVisual(format).text;
    assert.match(text, /aria-label="A bold &amp; bright"/);
    assert.match(text, /A <strong>bold &amp; bright<\/strong>/);
    assert.doesNotMatch(text, /onclick|onerror/);
  }
  const svg = exportVisual("svg").text;
  assert.match(svg, /aria-label="A bold &amp; bright"/);
  assert.doesNotMatch(svg, /<strong|onclick|onerror/);
  const coco = JSON.parse(exportVision("coco").text);
  assert.equal(coco.categories[0].name, "A bold & bright");
  assert.match(exportVision("cvat").text, /label="A bold &amp; bright"/);
  layers.splice(0);
  dom.window.close();
});

test("bookmarklet switches label formats in table and outline, preserves undo, and renders safely", async () => {
  const bundle = await build({ entryPoints: ["src/bookmarklet.js"], bundle: true, write: false, format: "iife" });
  const dom = new JSDOM("<!doctype html><body><div id=art></div></body>", {
    url: "https://example.test/", runScripts: "outside-only",
  });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} disconnect() {} };
  window.matchMedia = () => ({ matches: false });
  window.CSS = { escape: (text) => text };
  window.document.querySelector("#art").setAttribute("data-anno-regions", JSON.stringify([
    { label: "<strong>Bold</strong><img src=x onerror=alert(1)>", role: "group", children: [
      { label: "child", role: "note", children: [] },
    ] },
  ]));
  window.eval(bundle.outputFiles[0].text);
  for (let i = 0; i < 50 && !window.document.querySelector("[data-anno-toolbar]")?.shadowRoot?.querySelector('[name="labelFormat"]'); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const root = window.document.querySelector("[data-anno-toolbar]").shadowRoot;
  const format = root.querySelector('[name="labelFormat"]');
  const outlineFormat = root.querySelector('[name="o-labelFormat"]');
  assert.ok(format);
  assert.equal(format.value, "text");
  let node = window.document.querySelector("[data-anno-region]");
  assert.equal(node.getAttribute("aria-label"), "<strong>Bold</strong><img src=x onerror=alert(1)>");
  format.value = "html";
  format.dispatchEvent(new window.Event("input", { bubbles: true }));
  node = window.document.querySelector("[data-anno-region]");
  assert.equal(node.getAttribute("aria-label"), "Bold");
  assert.equal(node.querySelector("[data-anno-label]").innerHTML, "<strong>Bold</strong>");
  assert.equal(outlineFormat.value, "html");
  assert.equal(window.__anno__.export().images[0].regions[0].labelFormat, "html");
  window.__anno__.setMode("read");
  assert.equal(window.document.querySelector("[data-anno-region]").getAttribute("aria-label"), "Bold");
  window.__anno__.setMode("edit");
  root.querySelector('[data-act="undo"]').click();
  assert.equal(window.__anno__.export().images[0].regions[0].labelFormat, undefined);
  assert.equal(window.document.querySelector("[data-anno-label]").textContent, "<strong>Bold</strong><img src=x onerror=alert(1)>");
  const updatedOutlineFormat = root.querySelector('[name="o-labelFormat"]');
  updatedOutlineFormat.value = "html";
  updatedOutlineFormat.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(root.querySelector('[name="labelFormat"]').value, "html");
  const outlineLabel = root.querySelector('[name="o-label"]');
  outlineLabel.value = "New <em>content</em><script>bad()</script>";
  outlineLabel.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(root.querySelector('[name="label"]').value, outlineLabel.value);
  assert.equal(window.document.querySelector("[data-anno-label]").innerHTML, "New <em>content</em>");
  assert.equal(window.__anno__.export().images[0].regions[0].label, outlineLabel.value);
  const saved = JSON.parse(window.localStorage.getItem("anno:https://example.test/|container:#art"));
  assert.equal(saved[0].labelFormat, "html");
  assert.equal(saved[0].label, outlineLabel.value);
  window.__anno__.destroy();
  dom.window.close();
});
