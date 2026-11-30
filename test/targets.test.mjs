import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as targets from "../src/targets.js";

const source = readFileSync(new URL("../src/bookmarklet.js", import.meta.url), "utf8");
const startup = source.slice(source.indexOf("  // Attach only explicit targets:"), source.indexOf("  onChange();\n  if (loadHistory())"));
assert.ok(startup.includes("readPicked()"));

const target = (tagName, src = "", attrs = []) => ({
  tagName, src, id: "", attrs, closest: () => null,
});

test("targets are explicitly selected or supplied, with duplicate IDs independent of attachment order", () => {
  const plain = target("IMG", "https://example.test/a.png");
  const published = target("IMG", "https://example.test/a.png");
  const seeded = target("IMG", "https://example.test/seed.png", ["data-anno-regions"]);
  const picked = target("IMG", "https://example.test/picked.png");
  const all = [plain, published, seeded, picked];
  const layers = [];
  const document = {
    querySelectorAll: (selector) => selector === "[data-anno], [data-anno-regions]"
      ? all.filter((node) => node.attrs.length) : all,
    querySelector: (selector) => selector === "#picked" ? picked : null,
  };
  const context = {
    document, layers,
    publishedImages: [{ src: "https://example.test/a.png~1", regions: [{ label: "published" }] }],
    publishedRegions: (ident) => context.publishedImages.find((entry) => entry.src === ident.id)?.regions,
    readPicked: () => ["#picked"],
    attach: (img, isPicked) => { layers.push({ img, picked: isPicked }); },
    ...targets,
  };
  globalThis.document = document;
  const ids = runInNewContext(`${startup}
    [identFor(plain).id, identFor(published).id];`, { ...context, plain, published });
  assert.deepEqual(layers.map((l) => l.img), [seeded, published, picked]);
  assert.equal(layers[2].picked, true);
  assert.deepEqual(Array.from(ids), ["https://example.test/a.png", "https://example.test/a.png~1"]);
});
