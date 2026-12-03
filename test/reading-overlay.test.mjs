import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { build } from "esbuild";

test("reading mode's Label overlay checkbox switches between overlaid labels and plain text", async () => {
  const bundle = await build({ entryPoints: ["src/bookmarklet.js"], bundle: true, write: false, format: "iife" });
  const dom = new JSDOM("<!doctype html><body><div id=art></div></body>", { url: "https://example.test/", runScripts: "outside-only" });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} disconnect() {} };
  window.matchMedia = () => ({ matches: false });
  window.CSS = { escape: (text) => text };
  window.document.querySelector("#art").setAttribute("data-anno-regions", JSON.stringify([
    { label: "Parent", role: "group", children: [{ label: "Child", role: "note", children: [] }] },
  ]));
  window.eval(bundle.outputFiles[0].text);
  for (let i = 0; i < 50 && !window.__anno__?.setMode; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  for (let i = 0; i < 50 && !window.document.querySelector("[data-anno-region]"); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  window.__anno__.setMode("read");
  const checkbox = window.document.querySelector("[data-anno-reader]").shadowRoot.querySelector('[data-r="overlay"]');
  const layer = window.document.querySelector("[data-anno-reading]");
  const parent = () => window.document.querySelector('[data-anno-level="1"] > [data-anno-label]');
  assert.equal(checkbox.checked, true);
  assert.equal(layer.hasAttribute("data-anno-plain"), false);
  assert.equal(parent().getAttribute("aria-hidden"), "true");

  checkbox.checked = false;
  checkbox.dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.equal(layer.hasAttribute("data-anno-plain"), true);
  assert.equal(parent().hasAttribute("aria-hidden"), false);
  assert.equal(parent().textContent, "Parent");

  checkbox.checked = true;
  checkbox.dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.equal(layer.hasAttribute("data-anno-plain"), false);
  assert.equal(parent().getAttribute("aria-hidden"), "true");
  window.__anno__.destroy();
  dom.window.close();
});
