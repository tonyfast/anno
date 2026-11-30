import { test } from "node:test";
import assert from "node:assert/strict";
import { createStorage } from "../src/storage.js";

const fakeLocalStorage = () => {
  const data = new Map();
  return {
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
    data,
  };
};

test("without IndexedDB, records persist in localStorage and clearPage removes only this page", async () => {
  const ls = fakeLocalStorage();
  Object.assign(globalThis, { localStorage: ls, indexedDB: undefined });
  const page = createStorage("https://e.test/a");
  await page.init();
  assert.equal(page.mode, "localstorage");
  assert.equal(page.set("regions", "img.png", [{ label: "x" }]), true);
  page.set("history", "", { index: 0, entries: [] });
  page.set("containers", "", ["#a"]);
  const other = createStorage("https://e.test/b");
  await other.init();
  other.set("regions", "img.png", [{ label: "other" }]);

  const reloaded = createStorage("https://e.test/a");
  await reloaded.init();
  assert.deepEqual(reloaded.get("regions", "img.png"), [{ label: "x" }]);
  assert.deepEqual(reloaded.get("containers", ""), ["#a"]);
  assert.equal(reloaded.get("regions", "missing"), null);

  await page.clearPage();
  assert.deepEqual([...ls.data.keys()], ["anno:https://e.test/b|img.png"]);
});

test("a failed localStorage write is reported", async () => {
  const ls = fakeLocalStorage();
  ls.setItem = () => { throw new Error("quota"); };
  Object.assign(globalThis, { localStorage: ls, indexedDB: undefined });
  const page = createStorage("https://e.test/c");
  await page.init();
  assert.equal(page.set("history", "", {}), false);
});
