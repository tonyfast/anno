import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";

const source = readFileSync(new URL("../src/bookmarklet.js", import.meta.url), "utf8");
const section = (start, end) => {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
};
const defaultRole = section('  const NEW_REGION_ROLE =', "\n");

test("drawing, adding regions and siblings use the presentation role", () => {
  const draw = section("        drag.region = {", "\n        (drag.found");
  const add = section("  const addRegion = ", "\n  const strip =");
  const sibling = section("  const addSiblingAfter = ", "\n  const outlineAct =");
  const layer = { root: { children: [] }, save() {} };
  const context = {
    tool: "rect", drag: {}, layer, selected: null,
    select: (region) => { context.selected = region; },
    locate: (region) => ({ list: layer.root.children, layer, chain: [region] }),
    focusItem() {},
  };
  const result = runInNewContext(`${defaultRole}
    ${draw}
    ${add}
    ${sibling}
    const root = addRegion(layer, null);
    const child = addRegion(layer, root);
    addSiblingAfter(root);
    [drag.region.role, root.role, child.role, layer.root.children[1].role];`, context);
  assert.deepEqual(Array.from(result), Array(4).fill("presentation"));
});

test("new nesting wrappers are presentational and existing roles are unchanged", () => {
  const setLevel = section("  const setLevel = ", "\n  const moveTo =");
  const original = { shape: "rect", role: "heading", x: 0.1, y: 0.1, w: 0.5, h: 0.5, label: "Existing", children: [] };
  const layer = { root: { children: [original] }, save() {}, render() {} };
  const context = { layer, region: original, MAX_LEVEL: 6, heightOf: () => 1,
    locate: () => ({ layer, list: layer.root.children, chain: [original] }) };
  const roles = runInNewContext(`${defaultRole}\n${setLevel}
    setLevel(region, 3);
    [layer.root.children[0].role, layer.root.children[0].children[0].role, region.role];`, context);
  assert.deepEqual(Array.from(roles), ["presentation", "presentation", "heading"]);
});

test("legacy role normalization remains unchanged", () => {
  const normalize = section("  const normalize = ", "\n  // The current region");
  const tags = section("  // Tags are short", "  const number =");
  const roles = runInNewContext(`${tags}${normalize}
    [normalize({}).role, normalize({role:"group"}).role, normalize({role:"presentation"}).role];`,
  { ROLES: ["group", "presentation"] });
  assert.deepEqual(Array.from(roles), ["group", "group", "presentation"]);
});
