import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";

const source = readFileSync(new URL("../src/bookmarklet.js", import.meta.url), "utf8");
const start = source.indexOf("  const escapeMarkup =");
const end = source.indexOf("  // Toolbar lives in a shadow root", start);
assert.ok(start >= 0 && end > start, "export code is present");

const region = {
  shape: "rect", role: "figure", label: "Parent & <A>", x: 0.1, y: 0.2, w: 0.5, h: 0.6,
  children: [{ shape: "circle", role: "note", label: "Child", x: 0.2, y: 0.25, w: 0.5, h: 0.5, children: [] }],
};
const makeImage = (src = "https://example.test/fixture.png") => ({
  tag: "img", name: src, root: { children: [region] },
  img: { src, naturalWidth: 200, naturalHeight: 100, getBoundingClientRect: () => ({ width: 400, height: 200 }) },
  layer: { getBoundingClientRect: () => ({ width: 400, height: 200 }) },
});
const makeContainer = () => ({
  tag: "div", name: "Container", root: { children: [region] },
  img: { getBoundingClientRect: () => ({ width: 200, height: 120 }) },
  layer: { getBoundingClientRect: () => ({ width: 200, height: 120 }) },
});
const helpers = (layers, style = {}) => runInNewContext(`${source.slice(start, end)}
  ({ exportVision, exportVisual, polygonFor })`, {
  layers, URL, document: { title: "Test", baseURI: "https://example.test/" },
  location: { href: "https://example.test/" },
  getComputedStyle: () => ({ transform: "none", objectFit: "fill", ...style }),
  depthColor: () => "#123456",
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

test("HTML and SVG retain nested labels and escape markup", () => {
  const { exportVisual } = helpers([makeImage(), makeContainer()]);
  const svg = exportVisual("svg").text;
  assert.match(svg, /<rect/);
  assert.match(svg, /<ellipse/);
  assert.match(svg, /<text/);
  assert.match(svg, /Parent &amp; &lt;A&gt;/);
  assert.match(svg, /aria-label="Child"/);
  const html = exportVisual("html").text;
  assert.match(html, /<h2>Annotation outline<\/h2>/);
  assert.match(html, /Parent &amp; &lt;A&gt;.*<ul><li>Child/);
  assert.match(html, /<h2>Container<\/h2>/);
});
