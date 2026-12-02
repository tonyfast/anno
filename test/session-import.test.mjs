import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionRegion, persistentRegions, normalize } from "../src/model.js";
import { validateAnnoData } from "../src/published.js";
import { toolbarHTML, readerHTML } from "../src/templates.js";

const source = readFileSync(new URL("../src/bookmarklet.js", import.meta.url), "utf8");

test("imported roots and descendants retain their URL and are excluded from saved regions", () => {
  const imported = sessionRegion({ label: "imported", children: [{ label: "child", children: [] }] }, "https://example.test/a.json");
  const local = { label: "local", children: [imported, { label: "local child", children: [] }] };
  assert.equal(imported.children[0]._annoSource, "https://example.test/a.json");
  assert.equal(JSON.stringify(persistentRegions([local, imported])), JSON.stringify([
    { label: "local", children: [{ label: "local child", children: [] }] },
  ]));
  assert.equal(local.children.length, 2);
});

test("saved regions cannot be nested under session-only parents", () => {
  const first = source.indexOf("  const setLevel = ");
  const last = source.indexOf("  const moveTo =", first);
  assert.ok(first >= 0 && last > first);
  const imported = { shape: "rect", x: 0, y: 0, w: 1, h: 1, children: [], _annoSource: "https://example.test/a.json" };
  const local = { shape: "rect", x: 0, y: 0, w: 0.5, h: 0.5, children: [] };
  const layer = { root: { children: [imported, local] }, save() { throw new Error("unexpected save"); }, render() {} };
  let message = "";
  const change = runInNewContext(`${source.slice(first, last)}\nsetLevel`, {
    locate: () => ({ layer, list: layer.root.children, chain: [local] }),
    MAX_LEVEL: 6, heightOf: () => 1,
    alert: (text) => { message = text; },
  });
  assert.equal(change(local, 2), false);
  assert.match(message, /saved region cannot be nested/);
  assert.equal(layer.root.children.length, 2);
});

test("URL and pasted imports share matching, validation, reassignment, and session-only behavior", async () => {
  for (const html of [toolbarHTML(), readerHTML()]) {
    assert.match(html, /data-import-text/);
    assert.match(html, /data-import-paste>Load pasted JSON/);
  }
  const first = source.indexOf("  let importing = false;");
  const last = source.indexOf("\n  const detachLayer =", first);
  assert.ok(first >= 0 && last > first);
  const makePanel = () => {
    const controls = Object.fromEntries(["status", "sources", "reassign", "pending", "load", "url", "text", "paste", "pick", "skip"].map((name) => [
      `[data-import-${name}]`, { value: "", hidden: false, disabled: false, addEventListener(event, callback) { this.click = callback; },
        replaceChildren() {}, append() {} },
    ]));
    return { controls, querySelector: (selector) => controls[selector] };
  };
  const shadow = makePanel(), rshadow = makePanel();
  const node = { id: "art", closest: () => null };
  const layer = { img: node, root: { children: [] }, render() {} };
  const layers = [layer], sessionSources = new Set();
  const data = { images: [{ src: "art", regions: [{ label: "Café", children: [{ label: "child" }] }] }] };
  const document = { baseURI: "https://example.test/", querySelectorAll: () => [node] };
  let picker;
  const context = {
    shadow, rshadow, sessionSources, layers, document, URL, destroyed: false, ROLES: [],
    el: () => ({ appendChild() {} }), stopPick() {}, startPick: (callback) => { picker = callback; },
    attach: (target) => { const added = { img: target, root: { children: [] }, render() {} }; layers.push(added); return added; },
    identFor: (target) => ({ id: target.id }), entryNode: () => null, replacedSelector: "img",
    normalize, sessionRegion, loadPublished: async () => data, validateAnnoData,
    layersChanged() {}, record() {}, applyMode() {}, console: { error() {} },
  };
  runInNewContext(source.slice(first, last), context);
  const control = (panel, name) => panel.controls[`[data-import-${name}]`];
  const paste = async (panel, text) => { control(panel, "text").value = text; await control(panel, "paste").click(); };
  await paste(shadow, JSON.stringify(data));
  assert.equal(layer.root.children[0]._annoSource, "Pasted JSON 1");
  assert.equal(layer.root.children[0].children[0]._annoSource, "Pasted JSON 1");
  assert.equal(persistentRegions(layer.root.children).length, 0);
  assert.match(control(rshadow, "status").textContent, /Loaded 1 target/);
  await paste(rshadow, JSON.stringify(data));
  assert.equal(layer.root.children[1]._annoSource, "Pasted JSON 2");
  control(shadow, "url").value = "annotations.json";
  await control(shadow, "load").click();
  assert.equal(layer.root.children[2]._annoSource, "https://example.test/annotations.json");
  await control(shadow, "load").click();
  assert.match(control(shadow, "status").textContent, /already been loaded/);
  for (const invalid of ["", "{", "null", '{"images":[{"id":1}]}']) {
    await paste(shadow, invalid);
    assert.match(control(shadow, "status").textContent, /Could not load annotations/);
    assert.equal(layer.root.children.length, 3);
  }
  await paste(shadow, JSON.stringify({ images: [{ src: "missing", regions: [{ label: "unmatched" }] }] }));
  assert.equal(control(shadow, "reassign").hidden, false);
  await paste(shadow, JSON.stringify(data));
  assert.match(control(shadow, "status").textContent, /Reassign or skip/);
  control(rshadow, "pick").click();
  picker(node);
  assert.equal(layer.root.children[3].label, "unmatched");
  assert.match(layer.root.children[3]._annoSource, /^Pasted JSON /);
  assert.equal(control(shadow, "reassign").hidden, true);
  assert.equal(control(shadow, "load").disabled, false);
  assert.equal(control(rshadow, "paste").disabled, false);
});
