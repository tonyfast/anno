import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { layers as sharedLayers } from "../src/state.js";
import * as exporters from "../src/export.js";
import { toolbarHTML, readerHTML } from "../src/templates.js";

const region = {
  shape: "rect", role: "figure", label: "Parent & <A>", x: 0.1, y: 0.2, w: 0.5, h: 0.6,
  children: [{ shape: "circle", role: "note", label: "Child", x: 0.2, y: 0.25, w: 0.5, h: 0.5, children: [] }],
};
const makeImage = (src = "https://example.test/fixture.png") => ({
  tag: "img", name: src, src, root: { children: [region] },
  img: { src, naturalWidth: 200, naturalHeight: 100, getBoundingClientRect: () => ({ width: 400, height: 200 }) },
  layer: { getBoundingClientRect: () => ({ width: 400, height: 200 }) },
});
const makeContainer = () => ({
  tag: "div", name: "Container", root: { children: [region] },
  img: { getBoundingClientRect: () => ({ width: 200, height: 120 }) },
  layer: { getBoundingClientRect: () => ({ width: 200, height: 120 }) },
});
const helpers = (layers, style = {}, clipboard = undefined) => {
  sharedLayers.splice(0, sharedLayers.length, ...layers);
  Object.assign(globalThis, {
    document: { title: "Test", baseURI: "https://example.test/" },
    location: { href: "https://example.test/" },
    getComputedStyle: () => ({ transform: "none", objectFit: "fill", ...style }),
    confirm: () => true,
    alert: (message) => { throw new Error(message); },
  });
  Object.defineProperty(globalThis, "navigator", { value: { clipboard }, configurable: true });
  console.error = () => {};
  return exporters;
};

test("HTML label text spans its region: every line stretches to the parent's width and the lines to its height", () => {
  const html = helpers([makeImage()]).exportVisual("html").text;
  // The Parent region is 50% × 60% of a 400 × 200 layer, so 200 × 120; its Child is 50% × 50% of that, so 100 × 60.
  assert.match(html, /viewBox="0 0 200 120"/);
  assert.match(html, /viewBox="0 0 100 60"/);
  const { lines, size } = exporters.fitLines("a few words in a label", 200, 120);
  assert.ok(lines.length >= 1 && Math.abs(size * lines.length - 120) < 1e-9);
  assert.equal(lines.join(" "), "a few words in a label");
  assert.deepEqual(exporters.fitLines("Supercalifragilistic", 100, 20).lines, ["Supercalifragilistic"]);
});

test("HTML export has a checked label-overlay checkbox that, when cleared, unpositions regions into readable text", () => {
  const html = helpers([makeImage()]).exportVisual("html").text;
  assert.match(html, /<\/div><input type="checkbox" id="anno-overlay" checked><label for="anno-overlay">Label overlay<\/label><script>[^<]*\.anno-label\[aria-hidden\][^<]*removeAttribute\("aria-hidden"\)[^<]*<\/script><\/body>/);
  assert.match(html, /body:has\(#anno-overlay:not\(:checked\)\) \.anno-layer \.anno-region\{position:relative!important;display:block;inset:auto!important;width:auto!important;height:auto!important;[^}]*transform:none!important/);
  assert.match(html, /\.anno-label>svg\{display:none!important\}/);
  assert.match(html, /\.anno-text\{position:relative!important;display:block!important/);
  assert.doesNotMatch(html.match(/body:has\(.*?(?=@media)/)[0], /position:(?:absolute|static)/);
  assert.match(html, /:checked\)\) \.anno-layer\{position:relative;aspect-ratio:auto!important/);
  assert.doesNotMatch(helpers([makeImage()]).exportVisual("html-overlay").text, /anno-overlay/);
});

test("COCO and CVAT flatten nested geometry in intrinsic image pixels", () => {
  const { exportVision } = helpers([makeImage(), makeContainer()]);
  const result = exportVision("coco");
  const coco = JSON.parse(result.text);
  assert.deepEqual(Array.from(result.omitted), ["Container"]);
  assert.deepEqual(coco.images.map(({ file_name, width, height }) => [file_name, width, height]), [["fixture.png", 200, 100]]);
  assert.deepEqual(coco.annotations.map((a) => a.bbox), [[20, 20, 100, 60], [40, 35, 50, 30]]);
  assert.equal(coco.annotations[1].segmentation[0].length, 128);
  assert.ok(coco.annotations[1].area > 1170 && coco.annotations[1].area < 1180);
  const cvat = exportVision("cvat").text;
  assert.match(cvat, /<box label="Parent &amp; &lt;A&gt;" xtl="20" ytl="20" xbr="120" ybr="80"/);
  assert.equal(cvat.match(/<polygon label="Child" points="([^"]+)"/)[1].split(";").length, 64);
});

test("vision exports reject duplicate filenames and omit distorted image boxes", () => {
  assert.throws(() => helpers([makeImage(), makeImage("https://elsewhere.test/fixture.png")]).exportVision("coco"), /filenames must be unique/);
  const image = makeImage();
  image.img.getBoundingClientRect = () => ({ width: 400, height: 100 });
  assert.throws(() => helpers([image], { objectFit: "contain" }).exportVision("coco"), /No annotated images/);
  assert.throws(() => helpers([makeImage()], { objectFit: "scale-down" }).exportVision("cvat"), /No annotated images/);
});

// A plain-text label is drawn as SVG text stretched to fill its region, followed by the same text for readers and the unpositioned view.
const fitted = (text) => `<svg role="presentation" aria-hidden="true" [^>]*><text [^>]*textLength="[^"]+" lengthAdjust="spacingAndGlyphs"[\\s\\S]*?</svg><span class="anno-text" style="[^"]*">${text}</span>`;

test("HTML exports the nested region roles, labels and heading levels without extra semantic outlines", () => {
  const heading = { shape: "rect", role: "heading", label: "Heading", x: 0, y: 0, w: 1, h: 1, children: [] };
  const image = makeImage();
  image.root = { children: [{ ...region, children: [...region.children, heading] }] };
  const { exportVisual } = helpers([image, makeContainer()]);
  const html = exportVisual("html").text;
  assert.match(html, /data-anno-level="1" role="figure" aria-label="Parent &amp; &lt;A&gt;"/);
  assert.match(html, new RegExp(`<span class="anno-label" aria-hidden="true">${fitted("Parent &amp; &lt;A&gt;")}</span><div class="anno-region" data-anno-region="circle" data-anno-level="2" role="note" aria-label="Child" tabindex="0"`));
  assert.match(html, /role="heading" aria-label="Heading" aria-level="2" tabindex="0"/);
  assert.match(html, new RegExp(`<span class="anno-label" aria-hidden="true">${fitted("Child")}</span>`));
  assert.doesNotMatch(html, /<ul|<section|<h[1-6]/);
  assert.match(html, /<img class="anno-background"[^>]+alt="" aria-hidden="true">/);
  assert.match(html, /@media \(forced-colors:active\)/);
});

test("HTML layers fill their parent while retaining their exported aspect ratio", () => {
  const html = helpers([makeImage(), makeContainer()]).exportVisual("html").text;
  assert.match(html, /\.anno-layer\{position:relative;width:100%;/);
  assert.match(html, /class="anno-layer" style="aspect-ratio:400 \/ 200"/);
  assert.match(html, /class="anno-layer" style="aspect-ratio:200 \/ 120"/);
  assert.doesNotMatch(html, /class="anno-layer" style="[^"]*(?:width|height):/);
  assert.match(html, /left:10%;top:20%;width:50%;height:60%/);
});

test("HTML overlay exports only self-contained layer fragments without artwork", () => {
  const { exportVisual, prepareExport } = helpers([makeImage(), makeContainer()]);
  const result = prepareExport("html-overlay");
  assert.equal(result.filename, "anno-overlay.html");
  assert.equal(result.type, "text/html");
  assert.match(result.text, /^<div class="anno-layer"/);
  assert.match(result.text, /class="anno-layer" style="position:relative;width:100%;font:12px\/1\.4 system-ui,sans-serif;aspect-ratio:400 \/ 200"/);
  assert.match(result.text, /aspect-ratio:200 \/ 120/);
  assert.equal((result.text.match(/class="anno-layer"/g) || []).length, 2);
  assert.match(result.text, /class="anno-region" data-anno-region="rect"/);
  assert.match(result.text, /position:absolute;box-sizing:border-box;left:10%;top:20%;width:50%;height:60%;outline:2px solid/);
  assert.match(result.text, /data-anno-region="circle"[^>]*border-radius:50%/);
  assert.match(result.text, new RegExp(`class="anno-label" aria-hidden="true" style="position:absolute;inset:0;[^"]*pointer-events:none">${fitted("Parent &amp; &lt;A&gt;")}`));
  assert.doesNotMatch(result.text, /<!doctype|<html\b|<head\b|<body\b|<style\b|anno-background|fixture\.png|<img\b/i);
  assert.doesNotMatch(exportVisual("html-overlay").text, /Container/);
  assert.match(exportVisual("html").text, /^<!doctype html><html/);
});

test("HTML overlay fragments retain rotations, tags, roles, and transparent containers", () => {
  const image = makeImage();
  image.role = "region";
  image.root.children = [{ shape: "container", role: "main", label: "Main", tags: ["story"], children: [
    { ...region, rotation: 30, tags: ["detail"], children: [{ ...region.children[0], role: "presentation" }] },
  ] }];
  const html = helpers([image]).exportVisual("html-overlay").text;
  assert.match(html, /class="anno-layer" role="region" aria-label="https:\/\/example.test\/fixture.png"/);
  assert.match(html, /data-anno-region="container"[^>]*role="main" aria-label="Main" data-anno-tags="story" style="position:absolute;box-sizing:border-box;inset:0"/);
  assert.match(html, /data-anno-tags="detail"[^>]*transform:rotate\(30deg\)/);
  assert.match(html, new RegExp(`role="presentation" style="[^"]*"><span class="anno-label" style="[^"]*">${fitted("Child")}</span>`));
});

test("HTML label spans fill their regions without obscuring or intercepting nested regions", () => {
  const html = helpers([makeImage()]).exportVisual("html").text;
  assert.match(html, /\.anno-label\{position:absolute;inset:0;box-sizing:border-box;/);
  assert.match(html, /\.anno-label\{[^}]*pointer-events:none/);
  assert.doesNotMatch(html, /\.anno-label\{[^}]*background:/);
  assert.match(html, /\.anno-region\{position:absolute;box-sizing:border-box\}/);
  assert.match(html, /\.anno-region::before\{[^}]*border-radius:var\(--radius\);pointer-events:none/);
});

test("SVG retains nested labels and escapes markup", () => {
  const { exportVisual } = helpers([makeImage(), makeContainer()]);
  const svg = exportVisual("svg").text;
  assert.match(svg, /<rect/);
  assert.match(svg, /<ellipse/);
  assert.match(svg, /<text/);
  assert.match(svg, /Parent &amp; &lt;A&gt;/);
  assert.match(svg, /aria-label="Child"/);
});

test("HTML presentation regions have no conflicting ARIA name or focusability and retain their text and children", () => {
  const image = makeImage();
  image.root = { children: [
    { ...region, role: "presentation", children: [
      { ...region.children[0], role: "presentation", label: "Leaf & label" },
      { ...region.children[0], role: "note", label: "Nested note" },
      { ...region.children[0], role: "presentation", label: "" },
    ] },
  ] };
  const html = helpers([image]).exportVisual("html").text;
  const presentationTags = html.match(/<div class="anno-region"[^>]*role="presentation"[^>]*>/g);
  assert.equal(presentationTags.length, 3);
  for (const tag of presentationTags) {
    assert.doesNotMatch(tag, /aria-label|tabindex|aria-hidden/);
  }
  assert.match(html, new RegExp(`role="presentation"[^>]*><span class="anno-label">${fitted("Parent &amp; &lt;A&gt;")}</span>`));
  assert.match(html, new RegExp(`role="presentation"[^>]*><span class="anno-label">${fitted("Leaf &amp; label")}</span>`));
  assert.match(html, new RegExp(`role="note" aria-label="Nested note" tabindex="0"[^>]*><span class="anno-label" aria-hidden="true">${fitted("Nested note")}</span>`));
});

test("HTML roles that prohibit accessible names retain their text rather than an aria-label", () => {
  const image = makeImage();
  const roles = ["caption", "code", "deletion", "emphasis", "insertion", "paragraph", "strong", "subscript", "superscript"];
  image.root = { children: roles.map((role) => ({ ...region, role, label: `${role} text`, children: [] })) };
  const html = helpers([image]).exportVisual("html").text;
  for (const role of roles) {
    assert.match(html, new RegExp(`role="${role}" tabindex="0"[^>]*><span class="anno-label">${fitted(`${role} text`)}</span>`));
  }
});

test("HTML and SVG do not include unannotated layers", () => {
  const image = makeImage();
  image.root = { children: [] };
  const { exportVisual } = helpers([image, makeContainer()]);
  assert.doesNotMatch(exportVisual("html").text, /fixture\.png/);
  assert.doesNotMatch(exportVisual("svg").text, /fixture\.png/);
});

test("data URIs round-trip the exact selected export, including Unicode", () => {
  const image = makeImage();
  image.root = { children: [{ ...region, label: "Café 🌞 & <tag>" }] };
  const { prepareExport, exportDataURI } = helpers([image]);
  for (const format of ["html", "html-overlay", "json", "coco", "cvat", "svg"]) {
    const result = prepareExport(format);
    const uri = exportDataURI(result);
    const prefix = `data:${result.type};charset=utf-8,`;
    assert.ok(uri.startsWith(prefix), format);
    assert.equal(decodeURIComponent(uri.slice(prefix.length)), result.text, format);
  }
});

test("edit and reading controls offer and synchronize both copy formats", () => {
  for (const html of [toolbarHTML(), readerHTML()]) {
    assert.match(html, /<select aria-label="Copy format" data-copy-format><option value="data-uri">Data URI<\/option><option value="text">Raw text<\/option><\/select>/);
    assert.match(html, /data-export-action="copy"[^>]*>Copy<\/button>/);
    assert.doesNotMatch(html, /data-act="copy"|Copy JSON/);
  }
  const source = readFileSync(new URL("../src/bookmarklet.js", import.meta.url), "utf8");
  const start = source.indexOf('  for (const selector of ["[data-export-format]", "[data-copy-format]"])');
  const end = source.indexOf("\n  // Switch the page", start);
  assert.ok(start >= 0 && end > start);
  const makeRoot = () => {
    const selects = Object.fromEntries(["[data-export-format]", "[data-copy-format]"].map((selector) => [
      selector, { value: "", addEventListener(event, callback) { this.change = callback; } },
    ]));
    return { selects, querySelector: (selector) => selects[selector] };
  };
  const shadow = makeRoot(), rshadow = makeRoot();
  runInNewContext(source.slice(start, end), { shadow, rshadow });
  for (const selector of ["[data-export-format]", "[data-copy-format]"]) {
    shadow.selects[selector].value = "first";
    shadow.selects[selector].change();
    assert.equal(rshadow.selects[selector].value, "first");
    rshadow.selects[selector].value = "second";
    rshadow.selects[selector].change();
    assert.equal(shadow.selects[selector].value, "second");
  }
});

test("copy writes the selected representation of each export to the clipboard", async () => {
  const image = makeImage();
  image.root = { children: [{ ...region, label: "Café 🌞 & <tag>" }] };
  let copied;
  const { handleExport, prepareExport, exportDataURI } = helpers([image], {}, { writeText(text) { copied = text; } });
  const controls = {
    "[data-export-format]": { value: "" },
    "[data-copy-format]": { value: "" },
    "[data-export-fallback]": { hidden: false },
    "[data-export-text]": { value: "old" },
  };
  for (const format of ["html", "html-overlay", "json", "coco", "cvat", "svg"]) {
    for (const copyFormat of ["data-uri", "text"]) {
      controls["[data-export-format]"].value = format;
      controls["[data-copy-format]"].value = copyFormat;
      const result = prepareExport(format);
      const button = { dataset: { exportAction: "copy" } };
      handleExport({ querySelector: (selector) => controls[selector] }, button);
      assert.equal(copied, copyFormat === "text" ? result.text : exportDataURI(result), `${format}: ${copyFormat}`);
      assert.equal(controls["[data-export-fallback]"].hidden, true);
      assert.equal(controls["[data-export-text]"].value, "");
      await Promise.resolve();
      assert.equal(button.textContent, "Copied!");
    }
  }
});

test("copy exposes the selected representation when the clipboard is unavailable, throws or rejects", async () => {
  for (const clipboard of [
    undefined,
    { writeText() { throw new Error("blocked"); } },
    { writeText() { return Promise.reject(new Error("blocked")); } },
  ]) {
    for (const copyFormat of ["data-uri", "text"]) {
      const { handleExport, prepareExport, exportDataURI } = helpers([makeImage()], {}, clipboard);
      const field = { value: "", focus() { this.focused = true; }, select() { this.selected = true; } };
      const fallback = { hidden: true };
      const controls = {
        "[data-export-format]": { value: "html" },
        "[data-copy-format]": { value: copyFormat },
        "[data-export-fallback]": fallback,
        "[data-export-text]": field,
      };
      const result = prepareExport("html");
      handleExport({ querySelector: (selector) => controls[selector] }, { dataset: { exportAction: "copy" } });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(fallback.hidden, false);
      assert.equal(field.focused, true);
      assert.equal(field.selected, true);
      assert.equal(field.value, copyFormat === "text" ? result.text : exportDataURI(result));
    }
  }
});
