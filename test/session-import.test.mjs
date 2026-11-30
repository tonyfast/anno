import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";

const source = readFileSync(new URL("../src/bookmarklet.js", import.meta.url), "utf8");
const start = source.indexOf("  const sessionSources =");
const end = source.indexOf("  // The current region", start);
assert.ok(start >= 0 && end > start);
const { sessionRegion, persistentRegions } = runInNewContext(`${source.slice(start, end)}
  ({ sessionRegion, persistentRegions })`);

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
