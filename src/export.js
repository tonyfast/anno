import { layers } from "./state.js";
import { cleanTags, strip, rotationOf, placeRegion, cornersOf, apply, IDENTITY, wedgePoints, wedgePath, wedgeClip } from "./model.js";
import polygonClipping from "polygon-clipping";
import { selectorsFor } from "./targets.js";
import { depthColor } from "./constants.js";
import { el } from "./dom.js";
import { labelContent } from "./labels.js";

export const exportAll = () => ({
  page: location.href,
  title: document.title,
  images: layers.map((l) => {
    const selectors = l.src.startsWith("container:") ? selectorsFor(l.img) : [];
    return { src: l.src, ...(selectors.length ? { selectors } : {}), tag: l.tag, ...(l.role ? { role: l.role } : {}), regions: l.root.children.map(strip) };
  }),
});

export const escapeMarkup = (value) => String(value)
  .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "\ufffd")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export const number = (n) => +n.toPrecision(12);

export const imageURL = (layer) => layer.tag === "img" ? layer.img.currentSrc || layer.img.src : "";

// Walk in image coordinates, retaining the original nesting for presentation exports.
// Boxes are flat (unrotated); `m` carries them to where rotation puts them, and `pure` means no ancestor is turned.
export const walkBoxes = (regions, parent, visit, parentId = null, clips = []) => {
  regions.forEach((region) => {
    const box = placeRegion(region, { m: IDENTITY, ...parent });
    box.pure = (parent.m || IDENTITY) === IDENTITY;
    const id = region.shape === "container" ? parentId : visit(region, box, parentId, clips);
    const nextClips = region.shape === "wedge" ? [...clips, wedgePolygon(region, box)] : clips;
    walkBoxes(region.children, box, visit, id, nextClips);
  });
};

export const polygonFor = (box) => Array.from({ length: 64 }, (_, i) => {
  const angle = 2 * Math.PI * i / 64;
  const p = apply(box.m || IDENTITY, box.x + box.w * (1 + Math.cos(angle)) / 2, box.y + box.h * (1 + Math.sin(angle)) / 2);
  return [number(p.x), number(p.y)];
});

export const wedgePolygon = (region, box) => wedgePoints(region).map(([u, v]) => {
  const p = apply(box.m || IDENTITY, box.x + box.w * u, box.y + box.h * v);
  return [number(p.x), number(p.y)];
});

export const imageDataset = () => {
  const images = [], omitted = [];
  for (const layer of layers) {
    if (!layer.root.children.length) continue;
    const img = layer.img, url = imageURL(layer);
    const style = getComputedStyle(img);
    const box = img.getBoundingClientRect();
    const decorated = ["borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
      "paddingTop", "paddingRight", "paddingBottom", "paddingLeft"].some((key) => parseFloat(style[key]) > 0);
    const ratioDiffers = img.naturalWidth && img.naturalHeight && box.width && box.height &&
      Math.abs(box.width / box.height - img.naturalWidth / img.naturalHeight) > 0.001;
    const naturalSizeDiffers = Math.abs(box.width - img.naturalWidth) > 0.01 || Math.abs(box.height - img.naturalHeight) > 0.01;
    const doesNotFill = (ratioDiffers && style.objectFit !== "fill") ||
      (style.objectFit === "none" && naturalSizeDiffers) ||
      (style.objectFit === "scale-down" && (box.width > img.naturalWidth + 0.01 || box.height > img.naturalHeight + 0.01));
    let filename = "";
    try {
      const parsed = new URL(url, document.baseURI);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") filename = decodeURIComponent(parsed.pathname.split("/").pop());
    } catch {
      // The target cannot be matched to an image filename by the importing tool.
    }
    if (layer.tag !== "img" || !filename || !img.naturalWidth || !img.naturalHeight || !box.width || !box.height ||
        decorated || style.transform !== "none" || doesNotFill) {
      omitted.push(layer.name);
      continue;
    }
    images.push({ layer, url, filename, width: img.naturalWidth, height: img.naturalHeight });
  }
  if (!images.length) throw new Error("No annotated images can be exported. Images need a filename, loaded intrinsic dimensions, and an unpadded, untransformed image box without object-fit cropping or letterboxing.");
  if (new Set(images.map((i) => i.filename)).size !== images.length) {
    throw new Error("Image filenames must be unique for COCO and CVAT exports. Rename or detach duplicate filenames first.");
  }
  return { images, omitted };
};

export const exportVision = (format) => {
  const { images, omitted } = imageDataset();
  const categories = new Map(), annotations = [];
  const category = (label) => {
    const name = label || "(unlabeled)";
    if (!categories.has(name)) categories.set(name, categories.size + 1);
    return categories.get(name);
  };
  images.forEach((image, index) => {
    image.annotations = [];
    walkBoxes(image.layer.root.children, { x: 0, y: 0, w: image.width, h: image.height }, (region, box, parentId, clips) => {
      const label = labelContent(region).text;
      const points = region.shape === "circle" ? polygonFor(box) : region.shape === "wedge" ? wedgePolygon(region, box) : cornersOf(box).map((p) => [number(p.x), number(p.y)]);
      let polygons = [[points]];
      for (const clip of clips) {
        polygons = polygonClipping.intersection(polygons, [[clip]]);
        if (!polygons.length) throw new Error(`Cannot export "${label || region.shape}": it is entirely outside its wedge parent's visible area.`);
      }
      if (polygons.some((polygon) => polygon.length !== 1)) {
        throw new Error(`Cannot export "${label || region.shape}": clipping produces a hole that ${format.toUpperCase()} polygons cannot represent.`);
      }
      if (format === "cvat" && polygons.length > 1) {
        throw new Error(`Cannot export "${label || region.shape}": clipping produces disconnected parts that a CVAT polygon cannot represent as one region.`);
      }
      const rings = polygons.map(([ring]) => ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring);
      const allPoints = rings.flat();
      const xs = allPoints.map((p) => p[0]), ys = allPoints.map((p) => p[1]);
      const left = Math.min(...xs), top = Math.min(...ys);
      // CVAT boxes carry their own rotation; a turned ancestor (or a circle) becomes a polygon instead.
      const cvatBox = region.shape === "rect" && box.pure && !clips.length;
      const annotation = { id: annotations.length + 1, image_id: index + 1, category_id: category(label),
        bbox: [left, top, Math.max(...xs) - left, Math.max(...ys) - top].map(number),
        area: number(rings.reduce((area, ring) => area + Math.abs(ring.reduce((sum, p, i) => {
          const next = ring[(i + 1) % ring.length];
          return sum + (p[0] - left) * (next[1] - top) - (next[0] - left) * (p[1] - top);
        }, 0)) / 2, 0)), segmentation: rings.map((ring) => ring.flat().map(number)), iscrowd: 0, points: rings[0], label: label || "(unlabeled)", tags: cleanTags(region.tags),
        cvatBox, flat: [box.x, box.y, box.w, box.h].map(number), rotation: rotationOf(region) };
      annotations.push(annotation);
      image.annotations.push(annotation);
    });
  });
  if (format === "coco") {
    const data = {
      info: { description: document.title || "anno annotations" },
      images: images.map((i, index) => ({ id: index + 1, file_name: i.filename, width: i.width, height: i.height, coco_url: i.url })),
      categories: [...categories].map(([name, id]) => ({ id, name, supercategory: "" })),
      annotations: annotations.map(({ points, label, tags, cvatBox, flat, rotation, ...annotation }) => tags.length ? { ...annotation, tags } : annotation),
    };
    return { text: JSON.stringify(data, null, 2), filename: "anno-coco.json", type: "application/json", omitted };
  }
  const esc = escapeMarkup;
  const labels = [...categories.keys()].map((name) => `<label><name>${esc(name)}</name><type>any</type><attributes><attribute><name>tags</name><mutable>False</mutable><input_type>text</input_type><default_value></default_value><values></values></attribute></attributes></label>`).join("");
  const tagXML = (a) => a.tags.length ? `<attribute name="tags">${esc(a.tags.join(","))}</attribute>` : "";
  const shapeXML = (a, tag, attrs, order) => `<${tag} label="${esc(a.label)}" ${attrs} occluded="0" z_order="${order}"${a.tags.length ? `>${tagXML(a)}</${tag}>` : "/>"}`;
  const imageXML = images.map((image, index) => `<image id="${index}" name="${esc(image.filename)}" width="${image.width}" height="${image.height}">` +
    image.annotations.map((a, order) => a.cvatBox
      ? shapeXML(a, "box", `xtl="${a.flat[0]}" ytl="${a.flat[1]}" xbr="${number(a.flat[0] + a.flat[2])}" ybr="${number(a.flat[1] + a.flat[3])}"${a.rotation ? ` rotation="${a.rotation}"` : ""}`, order)
      : shapeXML(a, "polygon", `points="${a.points.map((p) => p.join(",")).join(";")}"`, order)).join("") + "</image>").join("");
  return { text: `<?xml version="1.0" encoding="utf-8"?>\n<annotations><version>1.1</version><meta><task><name>${esc(document.title || "anno annotations")}</name><size>${images.length}</size><mode>annotation</mode><labels>${labels}</labels></task></meta>${imageXML}</annotations>`,
    filename: "annotations.xml", type: "application/xml", omitted };
};

export const visualLayers = () => layers.map((layer) => {
  const rect = layer.layer.getBoundingClientRect();
  if ((!rect.width || !rect.height) && layer.root.children.length) {
    throw new Error(`Cannot export the hidden or zero-sized layer "${layer.name}". Show it before exporting.`);
  }
  return { layer, width: rect.width || 320, height: rect.height || 200 };
});

export const svgFor = (visuals) => {
  const width = Math.max(320, ...visuals.map((v) => v.width));
  const height = Math.max(1, visuals.reduce((sum, v) => sum + v.height + 35, 0));
  let offset = 0, clipId = 0;
  const esc = escapeMarkup;
  const regionSVG = (regions, parent, depth) => regions.map((r) => {
    const label = labelContent(r).text;
    const box = { x: parent.x + r.x * parent.w, y: parent.y + r.y * parent.h, w: r.w * parent.w, h: r.h * parent.h };
    const turn = rotationOf(r) ? ` transform="rotate(${rotationOf(r)} ${number(box.x + box.w / 2)} ${number(box.y + box.h / 2)})"` : "";
    if (r.shape === "container") {
      const tags = cleanTags(r.tags);
      return `<g role="${esc(r.role || "group")}"${tags.length ? ` data-anno-tags="${esc(tags.join(","))}"` : ""}${label ? ` aria-label="${esc(label)}"` : ""}>${label ? `<title>${esc(label)}</title>` : ""}${regionSVG(r.children, parent, depth + 1)}</g>`;
    }
    const color = depthColor(depth), id = `clip-${++clipId}`;
    const shape = r.shape === "wedge"
      ? `<path d="${wedgePath(r, box.x, box.y, box.w, box.h)}"/>`
      : r.shape === "circle"
      ? `<ellipse cx="${number(box.x + box.w / 2)}" cy="${number(box.y + box.h / 2)}" rx="${number(box.w / 2)}" ry="${number(box.h / 2)}"/>`
      : `<rect x="${number(box.x)}" y="${number(box.y)}" width="${number(box.w)}" height="${number(box.h)}"/>`;
    const tags = cleanTags(r.tags);
    return `<g${turn} role="${esc(r.role || "group")}"${tags.length ? ` data-anno-tags="${esc(tags.join(","))}"` : ""} ${label ? ` aria-label="${esc(label)}"` : ""}>${label ? `<title>${esc(label)}</title>` : ""}` +
      `<g fill="none" stroke="${color}" stroke-width="2">${shape}</g>` +
      `<clipPath id="${id}"><rect x="${number(box.x)}" y="${number(box.y)}" width="${number(box.w)}" height="${number(box.h)}"/></clipPath>` +
      (label ? `<text x="${number(box.x + 3)}" y="${number(box.y + 13)}" clip-path="url(#${id})" fill="${color}" font-family="sans-serif" font-size="12">${esc(label)}</text>` : "") +
      (r.shape === "wedge"
        ? `<clipPath id="${id}-sector"><path d="${wedgePath(r, box.x, box.y, box.w, box.h)}"/></clipPath><g clip-path="url(#${id}-sector)">${regionSVG(r.children, box, depth + 1)}</g>`
        : regionSVG(r.children, box, depth + 1)) + "</g>";
  }).join("");
  const content = visuals.map(({ layer, width: w, height: h }) => {
    const y = offset;
    offset += h + 35;
    const url = imageURL(layer);
    const backdrop = url ? `<image href="${esc(url)}" width="${number(w)}" height="${number(h)}" preserveAspectRatio="none"/>`
      : `<rect width="${number(w)}" height="${number(h)}" fill="#eee"/>`;
    return `<g transform="translate(0 ${number(y)})"><text x="0" y="16" font-family="sans-serif" font-size="14">${esc(layer.name)}</text>` +
      `<g transform="translate(0 25)">${backdrop}${regionSVG(layer.root.children, { x: 0, y: 0, w, h }, 0)}</g></g>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${number(width)}" height="${number(height)}" viewBox="0 0 ${number(width)} ${number(height)}" role="img" aria-label="${esc(document.title || "Annotations")}">${content}</svg>`;
};

const GLYPH_WIDTH = 0.55;

// The plain text sits beside the stretched SVG for assistive tech and the unpositioned view; it is hidden visually while the overlay is on.
const VISUALLY_HIDDEN = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap";

// Labels that are aria-hidden while the overlay is on (their region already carries the name) are exposed when it is off.
const OVERLAY_SCRIPT = `(function(){var c=document.getElementById("anno-overlay"),l=document.querySelectorAll(".anno-label[aria-hidden]");c.addEventListener("change",function(){l.forEach(function(e){c.checked?e.setAttribute("aria-hidden","true"):e.removeAttribute("aria-hidden")})})})()`;

// With "Label overlay" unchecked the text is plain: nothing is absolutely positioned or sized, and nested blocks flow normally.
const PLAIN = "body:has(#anno-overlay:not(:checked)) .anno-layer";
const PLAIN_CSS = [
  `${PLAIN}{position:relative;aspect-ratio:auto!important;background:none;font:16px/1.5 system-ui,sans-serif}`,
  `${PLAIN} .anno-background,${PLAIN} .anno-label>svg{display:none!important}`,
  `${PLAIN} .anno-wedge-outline{display:none!important}`,
  `${PLAIN} .anno-region{position:relative!important;display:block;inset:auto!important;width:auto!important;height:auto!important;min-height:0;transform:none!important;clip-path:none!important;margin:.25em 0 0 1.25em}`,
  `${PLAIN} .anno-container{margin-left:0}`,
  `${PLAIN} .anno-region::before{display:none}`,
  `${PLAIN} .anno-label{position:relative!important;inset:auto!important;display:block;color:inherit;text-shadow:none;overflow:visible;pointer-events:auto}`,
  `${PLAIN} .anno-text{position:relative!important;display:block!important;inset:auto!important;width:auto!important;height:auto!important;overflow:visible!important;clip:auto!important;white-space:pre-wrap!important}`,
].join("");

// Break text into lines for a w×h box, choosing the line count whose lines come closest to the box's width.
// Words are never split; an overlong word is simply squeezed to fit.
export const fitLines = (text, w, h) => {
  const paragraphs = String(text).split(/\r?\n/).map((p) => p.trim().split(/\s+/).filter(Boolean));
  const wrap = (limit) => paragraphs.flatMap((words) => {
    const lines = [];
    let line = "";
    for (const word of words) {
      if (line && line.length + 1 + word.length > limit) {
        lines.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    if (line || !lines.length) lines.push(line);
    return lines;
  });
  const total = paragraphs.reduce((sum, words) => sum + Math.max(1, words.join(" ").length), 0);
  let best = null;
  for (let n = 1; n <= Math.max(paragraphs.length, Math.min(total, 60)); n++) {
    const lines = wrap(Math.max(1, Math.floor(w / (GLYPH_WIDTH * (h / n)))));
    if (lines.length > n) continue;
    const size = h / lines.length;
    const score = lines.reduce((sum, l) => sum + Math.abs(Math.log(Math.max(1, l.length) * GLYPH_WIDTH * size / w)), 0) / lines.length;
    if (!best || score < best.score) best = { lines, size, score };
  }
  const lines = best?.lines || wrap(1);
  return { lines, size: best?.size || h / lines.length };
};

// Plain-text label as SVG text: every line is stretched to the region's full width and the lines to its full height.
const fitLabelSVG = (text, w, h) => {
  const { lines, size } = fitLines(text, w, h);
  const rows = lines.map((line, i) =>
    `<text x="0" y="${number((i + 0.5) * size)}" textLength="${number(w)}" lengthAdjust="spacingAndGlyphs" dominant-baseline="central" font-family="system-ui,sans-serif" font-size="${number(size)}" fill="#fff" stroke="#000" stroke-width="${number(size * 0.06)}" paint-order="stroke">${escapeMarkup(line)}</text>`).join("");
  return `<svg role="presentation" aria-hidden="true" width="100%" height="100%" viewBox="0 0 ${number(w)} ${number(h)}" preserveAspectRatio="none" style="position:absolute;inset:0;display:block" xmlns="http://www.w3.org/2000/svg">${rows}</svg>`;
};

export const exportVisual = (format) => {
  const visuals = visualLayers().filter(({ layer }) => layer.root.children.length);
  if (format === "svg") return { text: `<?xml version="1.0" encoding="utf-8"?>\n${svgFor(visuals)}`, filename: "anno.svg", type: "image/svg+xml" };
  const overlayOnly = format === "html-overlay";
  const unnamedRoles = new Set(["presentation", "caption", "code", "deletion", "emphasis", "insertion", "paragraph", "strong", "subscript", "superscript"]);
  // pw×ph is the parent's size in the layer's own pixels; regions are fractions of it.
  const regionHTML = (regions, depth, pw, ph) => regions.map((r) => {
    const content = labelContent(r);
    const role = r.role || "group";
    const presentation = role === "presentation";
    const named = !unnamedRoles.has(role);
    const name = named && content.text ? ` aria-label="${escapeMarkup(content.text)}"` : "";
    const focus = presentation ? "" : ' tabindex="0"';
    const level = role === "heading" ? ` aria-level="${Math.min(depth + 1, 6)}"` : "";
    const tags = cleanTags(r.tags);
    const tagAttr = tags.length ? ` data-anno-tags="${escapeMarkup(tags.join(","))}"` : "";
    const position = overlayOnly ? "position:absolute;box-sizing:border-box;" : "";
    const shapeStyle = r.shape === "wedge" ? "" : overlayOnly
      ? `outline:2px solid ${depthColor(depth)};outline-offset:-2px;border-radius:${r.shape === "circle" ? "50%" : "2px"}`
      : `--color:${depthColor(depth)};--radius:${r.shape === "circle" ? "50%" : "2px"}`;
    const style = `${position}left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%;${rotationOf(r) ? `transform:rotate(${rotationOf(r)}deg);` : ""}${r.shape === "wedge" ? `clip-path:${wedgeClip(r)};` : ""}${shapeStyle}`;
    const labelStyle = overlayOnly ? ' style="position:absolute;inset:0;box-sizing:border-box;overflow:hidden;overflow-wrap:anywhere;white-space:pre-wrap;color:#fff;text-shadow:0 1px 2px #000,0 0 3px #000;pointer-events:none"' : "";
    const label = content.text ? `<span class="anno-label"${named ? ' aria-hidden="true"' : ""}${labelStyle}>${content.html === null ? `${fitLabelSVG(content.text, r.w * pw, r.h * ph)}<span class="anno-text" style="${VISUALLY_HIDDEN}">${escapeMarkup(content.text)}</span>` : content.html}</span>` : "";
    if (r.shape === "container") {
      const label = content.text && named ? ` aria-label="${escapeMarkup(content.text)}"` : "";
      return `<div class="anno-region anno-container" data-anno-region="container" data-anno-level="${depth + 1}" role="${escapeMarkup(role)}"${label}${tagAttr} style="${position}inset:0">${regionHTML(r.children, depth + 1, pw, ph)}</div>`;
    }
    const wedgeOutline = r.shape === "wedge" ? `<svg class="anno-wedge-outline" aria-hidden="true" viewBox="0 0 1 1" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none"><path d="${wedgePath(r)}" fill="none" stroke="${depthColor(depth)}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>` : "";
    return `<div class="anno-region" data-anno-region="${escapeMarkup(r.shape)}" data-anno-level="${depth + 1}" role="${escapeMarkup(role)}"${name}${level}${tagAttr}${focus} style="${style}">${wedgeOutline}${label}${regionHTML(r.children, depth + 1, r.w * pw, r.h * ph)}</div>`;
  }).join("");
  const content = visuals.map(({ layer, width, height }) => {
    const url = imageURL(layer);
    const background = !overlayOnly && url ? `<img class="anno-background" src="${escapeMarkup(url)}" alt="" aria-hidden="true">` : "";
    const layerRole = layer.role ? ` role="${escapeMarkup(layer.role)}"${layer.role === "presentation" ? "" : ` aria-label="${escapeMarkup(layer.name)}"`}` : "";
    const layerStyle = overlayOnly ? "position:relative;width:100%;font:12px/1.4 system-ui,sans-serif;" : "";
    return `<div class="anno-layer"${layerRole} style="${layerStyle}aspect-ratio:${number(width)} / ${number(height)}">${background}${regionHTML(layer.root.children, 0, width, height)}</div>`;
  }).join("");
  if (overlayOnly) return { text: content, filename: "anno-overlay.html", type: "text/html" };
  const text = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeMarkup(document.title || "Annotations")}</title><style>body{margin:1rem;font:12px/1.4 system-ui,sans-serif}.anno-layer{position:relative;width:100%;background:#eee;margin-bottom:1rem}.anno-background{position:absolute;width:100%;height:100%;inset:0}.anno-region{position:absolute;box-sizing:border-box}.anno-region::before{content:"";position:absolute;inset:0;box-shadow:inset 0 0 0 2px var(--color);border-radius:var(--radius);pointer-events:none}.anno-container::before,.anno-region[data-anno-region="wedge"]::before{display:none}.anno-label{position:absolute;inset:0;box-sizing:border-box;overflow:hidden;overflow-wrap:anywhere;white-space:pre-wrap;color:#fff;text-shadow:0 1px 2px #000,0 0 3px #000;pointer-events:none}${PLAIN_CSS}@media (forced-colors:active){.anno-region::before{box-shadow:none;outline:2px solid CanvasText;outline-offset:-2px}}</style></head><body>${content}<input type="checkbox" id="anno-overlay" checked><label for="anno-overlay">Label overlay</label><script>${OVERLAY_SCRIPT}</script></body></html>`;
  return { text, filename: "anno.html", type: "text/html" };
};

export const prepareExport = (format) => {
  const result = format === "json"
    ? { text: JSON.stringify(exportAll(), null, 2), filename: "anno.json", type: "application/json" }
    : format === "coco" || format === "cvat" ? exportVision(format) : exportVisual(format);
  if (result.omitted?.length && !confirm(`These annotated layers cannot be represented accurately in ${format.toUpperCase()} and will be omitted:\n\n${result.omitted.join("\n")}\n\nExport the remaining images?`)) return null;
  return result;
};

export const exportDataURI = (result) => `data:${result.type};charset=utf-8,${encodeURIComponent(result.text)}`;

export const downloadExport = (result) => {
  const url = URL.createObjectURL(new Blob([result.text], { type: `${result.type};charset=utf-8` }));
  const link = el("a", { href: url, download: result.filename });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const exportOptions = `<option value="html">HTML</option><option value="html-overlay">HTML overlay</option><option value="json">JSON</option>
  <option value="coco">COCO JSON</option><option value="cvat">CVAT XML</option><option value="svg">SVG</option>`;

export const exportControls = `<select aria-label="Export format" data-export-format>${exportOptions}</select>
  <button type="button" data-export-action="download" title="Download the selected export">Export</button>
  <select aria-label="Copy format" data-copy-format><option value="data-uri">Data URI</option><option value="text">Raw text</option></select>
  <button type="button" data-export-action="copy" title="Copy the selected export in the chosen copy format">Copy</button>`;

export const exportFallback = `<div data-export-fallback hidden><label>Clipboard unavailable. Select and copy the export:
  <textarea data-export-text readonly aria-label="Export to copy"></textarea></label></div>`;

export const handleExport = (root, button) => {
  try {
    const result = prepareExport(root.querySelector("[data-export-format]").value);
    if (!result) return;
    if (button.dataset.exportAction === "download") return downloadExport(result);
    const text = root.querySelector("[data-copy-format]").value === "text" ? result.text : exportDataURI(result);
    const fallback = root.querySelector("[data-export-fallback]");
    const field = root.querySelector("[data-export-text]");
    fallback.hidden = true;
    field.value = "";
    const failed = (error) => {
      console.error("anno: could not copy the export:", error);
      field.value = text;
      fallback.hidden = false;
      field.focus();
      field.select();
    };
    if (!navigator.clipboard?.writeText) return failed(new Error("Clipboard API unavailable"));
    let copy;
    try {
      copy = navigator.clipboard.writeText(text);
    } catch (error) {
      return failed(error);
    }
    Promise.resolve(copy).then(() => {
      button.textContent = "Copied!";
      setTimeout(() => { button.textContent = "Copy"; }, 1200);
    }, failed);
  } catch (error) {
    console.error("anno export failed:", error);
    alert(`anno: export failed: ${error.message}`);
  }
};
