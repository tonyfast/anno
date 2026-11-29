import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";

const source = readFileSync(new URL("../src/bookmarklet.js", import.meta.url), "utf8");
const start = source.indexOf("  const loadPublished =");
const end = source.indexOf("  let published;", start);
assert.ok(start >= 0 && end > start);
const makeLoader = ({ node = null, fetch } = {}) => runInNewContext(`${source.slice(start, end)}\nloadPublished`, {
  document: { baseURI: "https://example.test/page", getElementById: () => node },
  URL,
  fetch,
});
const data = { page: "https://example.test/", images: [{ src: "container:#art", regions: [{ label: "Hello", children: [] }] }] };

test("loads anno JSON from a referenced inline script", async () => {
  const node = { tagName: "SCRIPT", getAttribute: () => "application/json", textContent: JSON.stringify(data) };
  assert.equal(JSON.stringify(await makeLoader({ node })(undefined, null, "annotations")), JSON.stringify(data));
});

test("loads the same JSON from a URL without credentials", async () => {
  let request;
  const loader = makeLoader({ fetch: async (url, options) => {
    request = [url.href, options.credentials];
    return { ok: true, json: async () => data };
  } });
  assert.equal(await loader(undefined, "annotations.json", null), data);
  assert.deepEqual(request, ["https://example.test/annotations.json", "omit"]);
});

test("global data takes precedence and conflicting script inputs are rejected", async () => {
  const loader = makeLoader();
  assert.equal(await loader(data, "ignored.json", null), data);
  await assert.rejects(loader(data, "annotations.json", "annotations"), /either data-anno-src or data-anno-json/);
  assert.equal(await loader(undefined, null, null), null);
});

test("reports invalid sources, JSON, HTTP status, and non-anno formats", async () => {
  await assert.rejects(makeLoader()(undefined, null, "missing"), /application\/json/);
  const wrongType = { tagName: "SCRIPT", getAttribute: () => "text/plain", textContent: "{}" };
  await assert.rejects(makeLoader({ node: wrongType })(undefined, null, "data"), /application\/json/);
  const bad = { tagName: "SCRIPT", getAttribute: () => "application/json", textContent: "{" };
  await assert.rejects(makeLoader({ node: bad })(undefined, null, "data"), /JSON/);
  const nullData = { ...bad, textContent: "null" };
  await assert.rejects(makeLoader({ node: nullData })(undefined, null, "data"), /Expected anno JSON/);
  await assert.rejects(makeLoader({ fetch: async () => ({ ok: false, status: 404 }) })(undefined, "missing.json", null), /HTTP 404/);
  await assert.rejects(makeLoader({ fetch: async () => { throw new Error("network unavailable"); } })(undefined, "annotations.json", null), /network unavailable/);
  const loader = makeLoader();
  await assert.rejects(loader({ images: [{ id: 1 }] }, null, null), /other export formats are not supported/);
  await assert.rejects(loader({ images: [{ src: "x", regions: [null] }] }, null, null), /Expected anno JSON/);
  await assert.rejects(loader({ images: [{ src: "x", regions: [{ children: [null] }] }] }, null, null), /Expected anno JSON/);
});
