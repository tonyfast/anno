import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";

const source = readFileSync(new URL("../src/bookmarklet.js", import.meta.url), "utf8");
const start = source.indexOf("  const selectorsFor =");
const end = source.indexOf("  // Saved id for a target", start);
assert.ok(start >= 0 && end > start);

const run = (document, expr) => runInNewContext(`${source.slice(start, end)}\n${expr}`, {
  document, CSS: { escape: (v) => String(v) }, cssPath: () => "body > div",
});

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
