import { test } from "node:test";
import assert from "node:assert/strict";
import * as targets from "../src/targets.js";

const run = (document, name) => (...args) => {
  globalThis.document = document;
  globalThis.CSS = { escape: (v) => String(v) };
  return targets[name](...args);
};

test("entryNode tries src first, then each alternate selector, skipping non-matching ones", () => {
  const node = { closest: () => null };
  const document = { querySelector: (sel) => { if (sel === "#mobile") return node; if (sel === "[") throw new Error("bad"); return null; } };
  const entryNode = run(document, "entryNode");
  assert.equal(entryNode({ src: "container:#desktop", selectors: ["[", ".missing", "#mobile"] }), node);
  assert.equal(entryNode({ src: "container:#desktop" }), null);
  assert.equal(entryNode({ src: "https://x/a.png", selectors: ["#mobile"] }), node);
  assert.equal(entryNode({ src: "https://x/a.png" }), null);
});

test("selectorsFor keeps only selectors that uniquely identify the node, most specific first", () => {
  const node = {
    id: "list", tagName: "DIV", classList: ["list", "wide"], parentElement: null,
    getAttribute: (a) => (a === "role" ? "feed" : null),
  };
  const other = {};
  const document = {
    documentElement: {},
    querySelectorAll: (sel) => (sel === "div.wide" ? [node, other] : [node]),
  };
  const selectorsFor = run(document, "selectorsFor");
  const out = Array.from(selectorsFor(node));
  assert.equal(out[0], "#list");
  assert.ok(out.includes("div[role=\"feed\"]"));
  assert.ok(out.includes("div.list.wide"));
  assert.ok(!out.includes("div.wide"));
  assert.ok(out.length <= 8);
});
