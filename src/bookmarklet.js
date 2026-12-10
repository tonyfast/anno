// anno: a semantic annotation layer over images, comics, and visualizations.
// Selected elements get an overlay layer. Nested
// rectangular and elliptical regions are drawn on the layer and labelled.
import { MIN_PX, MAX_LEVEL, NEW_REGION_ROLE, READ_FONT, editingFontSize, fitFontSize, COLORS, depthColor } from "./constants.js";
import { css, el, markCurrent, pct, describeEl } from "./dom.js";
import { ROLE_GROUPS, ROLES, fillRoleSelect, roleOptions } from "./roles.js";
import {
  cleanTags, normalize, sessionSources, sessionRegion, persistentRegions, heightOf, contains, strip,
  rotationOf, wrapAngle, hitRegion, localPoint, isContainer, positiveAngle, wedgeDefaults, wedgePoint, wedgePath, wedgeClip,
} from "./model.js";
import {
  replacedSelector, idBase, stableId, NO_CHILDREN, isReplaced, cssPath, selectorsFor, candidateNode, entryNode,
  identFor, containerFor, annotationBox,
} from "./targets.js";
import { loadPublished, validateAnnoData } from "./published.js";
import { labelContent } from "./labels.js";
import { createStorage } from "./storage.js";
import { layers } from "./state.js";
import {
  exportAll, escapeMarkup, number, imageURL, walkBoxes, polygonFor, imageDataset, exportVision, visualLayers, svgFor,
  exportVisual, prepareExport, exportDataURI, downloadExport, exportControls, exportFallback, handleExport,
} from "./export.js";
import { focusCSS, importControls, toolbarHTML, readerHTML } from "./templates.js";

(async () => {
  const KEY = "__anno__";
  if (window[KEY]) return window[KEY].toggle();
  // Options a page can set on the <script> tag that loads this file (read synchronously, before any await).
  const scriptEl = document.currentScript;
  const scriptMode = scriptEl && scriptEl.getAttribute("data-anno-mode");
  const scriptData = scriptEl && scriptEl.getAttribute("data-anno-src");
  const scriptDataId = scriptEl && scriptEl.getAttribute("data-anno-json");
  // Claim the slot now: loading saved data is asynchronous, and a second click must not start a second copy.
  window[KEY] = { toggle() {}, setMode() {}, destroy() {}, export: () => ({}), forgetPage: async () => {} };

  // Reading mode: no editing tools, just the annotations, for hover, touch, keyboard and screen readers.
  let reading =
    window.__anno_mode__ === "read" || scriptMode === "read" || document.documentElement.getAttribute("data-anno-mode") === "read";
  let pinned = null;
  // Reading mode shows the labels over their shapes; cleared, it reads them as plain text.
  const OVERLAY_KEY = "anno:reader-overlay";
  let overlay = true;
  try { overlay = localStorage.getItem(OVERLAY_KEY) !== "0"; } catch {}
  let destroyed = false;

  // Visible keyboard focus for regions (they sit in the page, outside the toolbar's shadow root).
  const focusStyle = document.createElement("style");
  focusStyle.textContent = focusCSS;
  document.head.appendChild(focusStyle);

  // Everything is stored per page (URL without the #fragment), and per element within the page.
  const pageKey = location.href.split("#")[0];
  const storage = createStorage(pageKey);
  await storage.init();
  let published;
  try {
    published = await loadPublished(window.__anno_data__, scriptData, scriptDataId);
  } catch (error) {
    console.error("anno: could not load annotations:", error);
    alert(`anno: could not load annotations: ${error.message}`);
    focusStyle.remove();
    delete window[KEY];
    return;
  }
  const publishedImages = published ? published.images : [];
  const publishedEntry = (ident, node) =>
    publishedImages.find((i) => i && i.src === ident.id) ||
    (node && publishedImages.find((i) => i && entryNode(i) === node)) || null;
  const publishedRegions = (ident, node) => publishedEntry(ident, node)?.regions || null;
  const flushOnHide = () => storage.flush();
  addEventListener("pagehide", flushOnHide);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") storage.flush(); });

  let tool = "rect";
  let active = true;
  let selected = null;
  // Detached targets, newest last, so a detach can be undone.
  const detached = [];
  let editLabelSize = 12;
  let onChange = () => {};
  let onSaved = () => {};
  let wedgeParent = "root";
  let wedgeMessage = () => {};

  const createLayer = (img, ident) => {
    // A container hosts its own overlay and covers all of its content (including scrolled content);
    // an image-like element gets an overlay on top of it, hosted by its parent.
    const inside = !isReplaced(img);
    const parent = inside ? img : containerFor(img);
    // A static body is left alone: positioning it would move absolutely positioned children
    // (browser image documents centre the image that way). The layer then sits in page coordinates.
    const pageHosted = !inside && parent === document.body && getComputedStyle(parent).position === "static";
    const restorePosition = !pageHosted && getComputedStyle(parent).position === "static" ? parent : null;
    if (restorePosition) restorePosition.style.position = "relative";

    const src = ident.id;
    const root = { children: [] };
    const layerLabel = `Annotations for ${inside ? describeEl(img) : img.alt || img.getAttribute("aria-label") || src}`;
    const layer = el(
      "div",
      // In reading mode the layer is a plain wrapper: no role and no name, so only the regions are announced.
      { "data-anno-layer": "" },
      { position: "absolute", zIndex: 2147483000, pointerEvents: "auto", touchAction: "none", boxSizing: "border-box", margin: "0", padding: "0", border: "0", minWidth: "0", minHeight: "0", maxWidth: "none", maxHeight: "none" },
    );
    layer.style.setProperty("--anno-edit-label-size", `${editLabelSize}px`);
    parent.appendChild(layer);

    const nodeRegion = new WeakMap();
    const state = { img, inside, layerLabel, role: null, name: inside ? describeEl(img) : img.alt || img.getAttribute("aria-label") || src, tag: img.tagName.toLowerCase(), picked: false, parent, layer, root, src, restorePosition, nodes: new Map(), nodeRegion, persist: img.getAttribute("data-anno-persist") !== "false" };

    const place = () => {
      if (inside) {
        // Measure the content without our own layer, so the layer can shrink as well as grow.
        const shown = layer.style.display;
        layer.style.display = "none";
        const w = Math.max(img.scrollWidth, img.clientWidth);
        const h = Math.max(img.scrollHeight, img.clientHeight);
        layer.style.display = shown;
        css(layer, { left: "0px", top: "0px", width: `${w}px`, height: `${h}px` });
        return;
      }
      const ir = annotationBox(img);
      if (pageHosted) {
        css(layer, { left: `${ir.left + scrollX}px`, top: `${ir.top + scrollY}px`, width: `${ir.width}px`, height: `${ir.height}px`, clipPath: ir.clip });
        return;
      }
      const pr = parent.getBoundingClientRect();
      css(layer, {
        left: `${ir.left - pr.left - parent.clientLeft + parent.scrollLeft}px`,
        top: `${ir.top - pr.top - parent.clientTop + parent.scrollTop}px`,
        width: `${ir.width}px`,
        height: `${ir.height}px`,
        clipPath: ir.clip,
      });
    };
    place();
    state.observer = new ResizeObserver(place);
    state.observer.observe(img);
    if (parent !== img) state.observer.observe(parent);
    if (state.tag === "svg") {
      state.svgObserver = new MutationObserver(place);
      state.svgObserver.observe(img, { attributes: true, attributeFilter: ["viewBox", "preserveAspectRatio"] });
    }

    // Read a CSS-resized shape back into the model (as fractions of its parent).
    const watchResize = (region, node, host) => {
      state.shapeObserver?.disconnect();
      state.shapeObserver = new ResizeObserver(() => {
        // CSS resize writes pixel sizes inline; ours are percentages. Anything else is just layout.
        if (!node.style.width.endsWith("px") && !node.style.height.endsWith("px")) return;
        // Bounding boxes include rotation; the layout sizes do not.
        const turned = rotationOf(region) !== 0;
        const pr = host.getBoundingClientRect();
        const nr = node.getBoundingClientRect();
        const [pw, ph, nw, nh] = turned ? [host.offsetWidth, host.offsetHeight, node.offsetWidth, node.offsetHeight] : [pr.width, pr.height, nr.width, nr.height];
        if (!pw || !ph) return;
        const w = Math.min(Math.max(nw / pw, 0.001), 1 - region.x);
        const h = Math.min(Math.max(nh / ph, 0.001), 1 - region.y);
        if (Math.abs(w - region.w) < 5e-4 && Math.abs(h - region.h) < 5e-4) return;
        Object.assign(region, { w, h });
        css(node, { width: pct(w), height: pct(h) });
        syncBox(region);
        clearTimeout(state.saveTimer);
        state.saveTimer = setTimeout(() => state.save(), 200);
        if (!finishing) {
          finishing = true;
          const done = () => {
            finishing = false;
            removeEventListener("mouseup", done, true);
            removeEventListener("pointerup", done, true);
            state.save();
            render();
          };
          addEventListener("mouseup", done, true);
          addEventListener("pointerup", done, true);
        }
      });
      state.shapeObserver.observe(node);
    };
    let finishing = false;

    const render = () => {
      state.shapeObserver?.disconnect();
      layer.replaceChildren();
      state.nodes.clear();
      const walk = (region, host, depth) => {
        const color = depthColor(depth);
        const isCurrent = !reading && region === selected;
        const container = isContainer(region);
        // A labelled terminal (leaf) region carries its label as real text content, not an aria-label.
        const content = labelContent(region);
        const textLeaf = !!content.text && !region.children.length;
        const node = el(
          "div",
          {
            "data-anno-region": region.shape,
            "data-anno-level": depth + 1,
            role: region.role || "group",
            // Readers get no invented name: without a label the region stays unnamed.
            ...(textLeaf || (reading && !content.text) ? {} : { "aria-label": content.text || `${region.shape} region` }),
            tabindex: "0",
          },
          {
            position: "absolute",
            left: pct(region.x),
            top: pct(region.y),
            width: pct(region.w),
            height: pct(region.h),
            boxSizing: "border-box",
            margin: "0",
            padding: "0",
            ...(rotationOf(region) ? { transform: `rotate(${rotationOf(region)}deg)`, transformOrigin: "50% 50%" } : {}),
            ...(reading && region.shape === "wedge" ? { clipPath: wedgeClip(region) } : {}),
            pointerEvents: !container && (reading || isCurrent) ? "auto" : "none",
            // The current region is resizable with CSS `resize`; its size is read back into the model.
            ...(isCurrent && !container
              ? {
                  resize: "both",
                  overflow: "hidden",
                  minWidth: "8px",
                  minHeight: "8px",
                  maxWidth: pct(1 - region.x),
                  maxHeight: pct(1 - region.y),
                }
              : {}),
          },
        );
        // The outline is an inset shadow on an inner element (not a border), so children are
        // positioned against the full box and a circle's resize corner is not clipped.
        node.appendChild(el("div", { "data-anno-shape": "" }, {
          position: "absolute",
          inset: "0",
          boxShadow: region.shape === "wedge" ? "none" : container ? (isCurrent ? `inset 0 0 0 2px ${color}` : "none") : `inset 0 0 0 2px ${color}`,
          borderRadius: region.shape === "circle" ? "50%" : "2px",
          background: isCurrent && !container && region.shape !== "wedge" ? `${color}33` : "transparent",
          ...(container && isCurrent ? { outline: `2px dashed ${color}`, outlineOffset: "-2px", boxShadow: "none" } : {}),
          pointerEvents: "none",
        }));
        if (region.shape === "wedge") {
          const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          svg.setAttribute("viewBox", "0 0 1 1");
          svg.setAttribute("preserveAspectRatio", "none");
          svg.setAttribute("aria-hidden", "true");
          svg.setAttribute("data-anno-shape", "");
          css(svg, { position: "absolute", inset: "0", width: "100%", height: "100%", overflow: "visible", pointerEvents: "none" });
          const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
          path.setAttribute("d", wedgePath(region));
          path.setAttribute("fill", isCurrent ? `${color}33` : "none");
          path.setAttribute("stroke", color);
          path.setAttribute("stroke-width", "2");
          path.setAttribute("vector-effect", "non-scaling-stroke");
          svg.appendChild(path);
          node.appendChild(svg);
        }
        if (isCurrent && !container) {
          const handle = el("div", { "data-anno-handle": "", "aria-hidden": "true", title: "Drag to move (or drag its edge, or Alt-drag anywhere)" }, {
            position: "absolute", right: "3px", top: "3px", width: "18px", height: "18px", boxSizing: "border-box",
            font: "12px/18px system-ui, sans-serif", textAlign: "center", color: "#fff", background: color,
            borderRadius: "3px", cursor: "move", pointerEvents: "auto", userSelect: "none", touchAction: "none",
          });
          handle.textContent = "✥";
          node.appendChild(handle);
          if (region.shape === "rect") {
            const spin = el("div", { "data-anno-rotate": "", "aria-hidden": "true", title: "Drag to rotate (Shift snaps to 15°; double-click resets)" }, {
              position: "absolute", left: "50%", top: "3px", marginLeft: "-9px", width: "18px", height: "18px", boxSizing: "border-box",
              font: "13px/18px system-ui, sans-serif", textAlign: "center", color: "#fff", background: color,
              borderRadius: "50%", cursor: "grab", pointerEvents: "auto", userSelect: "none", touchAction: "none",
            });
            spin.textContent = "↻";
            node.appendChild(spin);
          }
          if (region.shape === "wedge") {
            for (const [which, angle] of [["start", region.startAngle], ["end", region.startAngle + region.sweepAngle]]) {
              const [x, y] = wedgePoint(angle);
              const handle = el("div", { "data-anno-angle": which, "aria-hidden": "true", title: `Drag wedge ${which} angle` }, {
                position: "absolute", left: pct(x), top: pct(y), width: "16px", height: "16px",
                transform: "translate(-50%, -50%)", borderRadius: "50%", background: color,
                border: "2px solid white", boxSizing: "border-box", cursor: "crosshair", pointerEvents: "auto", touchAction: "none",
              });
              node.appendChild(handle);
            }
          }
        }
        markCurrent(node, isCurrent);
        if (reading && region === pinned) node.setAttribute("data-anno-pinned", "");
        if (region.role === "heading") node.setAttribute("aria-level", String(Math.min(depth + 1, 6)));
        const label = el(
          "span",
          { "data-anno-label": "" },
          {
            position: "absolute",
            // Above the box in edit mode; inside reading mode and on the current edit region.
            left: reading || isCurrent || container ? "0" : "50%",
            top: "0",
            transform: reading || isCurrent || container ? "none" : "translate(-50%, -100%)",
            maxWidth: reading || isCurrent || container ? "100%" : "240px",
            boxSizing: "border-box",
            padding: "1px 6px",
            font: reading ? "12px/1.4 system-ui, sans-serif" : "var(--anno-edit-label-size, 12px)/1.4 system-ui, sans-serif",
            color: "#fff",
            background: color,
            borderRadius: "3px",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            pointerEvents: "none",
            display: content.text ? "block" : "none",
            ...(reading ? { maxHeight: "100%", overflow: "hidden" } : {}),
            // Reading mode: a block's label fills the block, and its text is sized to fit (see fitLabels).
            ...(reading && !container ? { width: "100%", height: "100%" } : {}),
          },
        );
        if (reading && !container) label.setAttribute("data-anno-fit", "");
        if (content.html === null) label.textContent = content.text;
        else label.innerHTML = content.html;
        if (!content.text) label.setAttribute("data-empty", "");
        // Reading mode: hide the chip from view until hover, focus or tap reveals it. A text leaf keeps it
        // in the accessibility tree (transparent, not display:none); other regions are named by aria-label.
        if (reading) {
          if (textLeaf) css(label, { opacity: "0" });
          else {
            if (overlay) label.setAttribute("aria-hidden", "true");
            css(label, { display: "none" });
          }
        }
        node.appendChild(label);
        host.appendChild(node);
        state.nodes.set(region, node);
        nodeRegion.set(node, region);
        if (isCurrent && !container) watchResize(region, node, host);
        if (region.shape === "wedge" && region.children.length) {
          const children = el("div", { "data-anno-children": "" }, {
            position: "absolute", inset: "0", clipPath: wedgeClip(region), pointerEvents: "none",
          });
          node.appendChild(children);
          region.children.forEach((c) => walk(c, children, depth + 1));
        } else region.children.forEach((c) => walk(c, node, depth + 1));
      };
      root.children.forEach((r) => walk(r, layer, 0));
      fitLabels();
      onChange();
    };
    state.render = render;

    // Size each reading-mode label to the largest step of clamp(1em, fit, 6em) that still fits its block.
    // Hidden labels are measured while invisible, then restored.
    const fitLabels = () => {
      if (!reading || !overlay) return;
      layer.querySelectorAll("[data-anno-fit]:not([data-empty])").forEach((label) => {
        const { display, visibility } = label.style;
        css(label, { display: "block", visibility: "hidden" });
        const fits = (em) => {
          label.style.fontSize = `${em * READ_FONT.base}px`;
          return label.scrollHeight <= label.clientHeight && label.scrollWidth <= label.clientWidth;
        };
        label.style.fontSize = `${fitFontSize(fits) * READ_FONT.base}px`;
        css(label, { display, visibility });
      });
    };
    state.fitLabels = fitLabels;
    state.fitObserver = new ResizeObserver(fitLabels);
    state.fitObserver.observe(layer);

    const persist = img.getAttribute("data-anno-persist") !== "false";
    state.save = () => {
      onSaved();
      if (!persist) return;
      storage.set("regions", src, persistentRegions(root.children));
    };

    // The container's own role: unset means a labelled group while editing and a plain wrapper while reading.
    const validRole = (role) => (ROLES.includes(role) ? role : null);
    state.applyRole = () => {
      const role = state.role || (reading ? null : "group");
      if (role) layer.setAttribute("role", role); else layer.removeAttribute("role");
      if (role && role !== "presentation") layer.setAttribute("aria-label", layerLabel); else layer.removeAttribute("aria-label");
    };
    state.setRole = (role) => {
      state.role = validRole(role);
      state.applyRole();
      onSaved();
      if (persist) storage.set("layer", src, { role: state.role });
    };

    // Regions come from saved data, else from the element's data-anno-regions JSON.
    const load = (json) => {
      try {
        const list = JSON.parse(json);
        return Array.isArray(list) ? list.map(normalize) : null;
      } catch (error) {
        if (json && json !== "null") console.error("anno: could not load regions:", error);
        return null;
      }
    };
    // Older versions keyed id-less elements as "element" and kept data in localStorage; still read that.
    const saved = persist && load(JSON.stringify(storage.get("regions", src)));
    const fromPublished = load(JSON.stringify(publishedRegions(ident, img) || null));
    const fromAttr = load(img.getAttribute("data-anno-regions"));
    // Readers see what was published first; editors see their own saved work first.
    root.children = (reading ? fromPublished || saved : saved || fromPublished) || fromAttr || [];
    const savedRole = persist ? validRole(storage.get("layer", src)?.role) : null;
    const publishedRole = validRole(publishedEntry(ident, img)?.role);
    state.role = (reading ? publishedRole || savedRole : savedRole || publishedRole) || validRole(img.getAttribute("data-anno-role"));
    state.applyRole();
    render();

    const layerSize = () => {
      const rect = layer.getBoundingClientRect();
      return { rect, w: rect.width || 1, h: rect.height || 1 };
    };
    // Deepest region containing a point (in layer fractions).
    const hit = (px, py) => {
      const { w, h } = layerSize();
      return hitRegion(root.children, px * w, py * h, w, h);
    };

    const pathTo = (target) => {
      const path = [];
      const find = (list) => {
        for (const r of list) {
          path.push(r);
          if (r === target || find(r.children)) return true;
          path.pop();
        }
        return false;
      };
      if (target) find(root.children);
      return path;
    };

    // Pointer position as fractions of the innermost region along `path` (with its size in pixels).
    const toLocal = (e, path) => {
      const { rect, w, h } = layerSize();
      return localPoint(path, e.clientX - rect.left, e.clientY - rect.top, w, h);
    };

    const layerPoint = (e) => {
      const rect = layer.getBoundingClientRect();
      return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
    };

    let drag = null;
    let wedgeDraft = null;
    const cancelWedge = () => {
      if (!wedgeDraft && !drag?.wedge) return false;
      if (wedgeDraft?.region) {
        const index = wedgeDraft.list.indexOf(wedgeDraft.region);
        if (index >= 0) wedgeDraft.list.splice(index, 1);
      }
      wedgeDraft = null;
      drag = null;
      wedgeMessage("");
      render();
      return true;
    };
    state.cancelWedge = cancelWedge;
    const angleAt = (e, path) => {
      const p = toLocal(e, path);
      return positiveAngle(Math.atan2(p.x - 0.5, 0.5 - p.y) * 180 / Math.PI);
    };
    const sweepBetween = (start, end) => {
      const sweep = positiveAngle(end - start);
      return sweep < 1e-7 ? 360 : sweep;
    };
    const renderWedgeDraft = () => {
      wedgeDraft.list.push(wedgeDraft.region);
      try { fromTableDo(() => render()); } finally { wedgeDraft.list.pop(); }
    };
    const updateWedgeEnd = (e) => {
      if (!wedgeDraft?.region) return;
      const r = wedgeDraft.region;
      r.sweepAngle = sweepBetween(r.startAngle, angleAt(e, [...wedgeDraft.path, r]));
      renderWedgeDraft();
    };
    layer.addEventListener("pointerdown", (e) => {
      if (reading || !active || e.button !== 0 || e.target.closest("[contenteditable]")) return;
      if (wedgeDraft) {
        e.preventDefault();
        e.stopPropagation();
        updateWedgeEnd(e);
        const region = wedgeDraft.region;
        wedgeDraft.list.push(region);
        wedgeDraft = null;
        wedgeMessage("");
        select(region);
        state.save();
        editLabel(state, region);
        return;
      }
      const cur = currentPoint(e);
      if (cur && !e.target.closest?.("[data-anno-angle]") && cur.px > cur.w - 18 && cur.px <= cur.w + 2 && cur.py > cur.h - 18 && cur.py <= cur.h + 2) return;
      e.preventDefault();
      e.stopPropagation();
      document.activeElement?.blur?.();
      const p = layerPoint(e);
      const deepest = hit(p.x, p.y);

      const angleHandle = e.target.closest?.("[data-anno-angle]");
      if (selected && angleHandle && selected.shape === "wedge") {
        drag = { angle: selected, which: angleHandle.dataset.annoAngle, end: selected.startAngle + selected.sweepAngle,
          originalStart: selected.startAngle, originalSweep: selected.sweepAngle, moved: false };
        layer.setPointerCapture(e.pointerId);
        return;
      }
      // Rotating: drag the round handle on the current rectangle.
      if (selected && e.target.closest?.("[data-anno-rotate]")) {
        drag = { spin: selected, parentPath: parentPathOf(selected), sx: e.clientX, sy: e.clientY, moved: false };
        layer.setPointerCapture(e.pointerId);
        return;
      }

      // Moving: grab the handle or the edge of the current region, or Alt-drag any region.
      let mover = null;
      if (selected && state.nodes.has(selected) && (e.target.closest?.("[data-anno-handle]") || (tool !== "wedge" && onEdge(e)))) mover = selected;
      else if (e.altKey && deepest) mover = deepest;
      if (mover) {
        if (mover !== selected) select(mover);
        const parentPath = parentPathOf(mover);
        drag = { move: mover, parentPath, start: toLocal(e, parentPath), sx: e.clientX, sy: e.clientY, ox: mover.x, oy: mover.y, moved: false };
        layer.setPointerCapture(e.pointerId);
        return;
      }
      if (tool === "wedge") {
        if (wedgeParent === "selected" && (!selected || !state.nodes.has(selected))) {
          wedgeMessage("Select a parent region on this target first, or choose Target root.");
          return;
        }
        const path = wedgeParent === "selected" ? pathTo(selected) : [];
        if (path.length >= MAX_LEVEL) {
          wedgeMessage(`A wedge cannot be nested deeper than ${MAX_LEVEL} levels.`);
          return;
        }
        const start = toLocal(e, path);
        if (start.x <= 0 || start.x >= 1 || start.y <= 0 || start.y >= 1) {
          wedgeMessage("The center must be inside the chosen parent.");
          return;
        }
        const list = path.length ? path[path.length - 1].children : root.children;
        drag = { wedge: true, path, list, start, sx: e.clientX, sy: e.clientY };
        wedgeMessage("Drag from the center to the first arc endpoint.");
        layer.setPointerCapture(e.pointerId);
        return;
      }
      let path = pathTo(deepest);
      // Containers are transparent to the pointer; the selected one takes new regions drawn within it.
      if (!deepest && selected && isContainer(selected)) path = pathTo(selected);
      path = path.slice(0, MAX_LEVEL - 1);
      const found = path[path.length - 1] || null;
      drag = { path, found, start: toLocal(e, path), region: null, sx: e.clientX, sy: e.clientY };
      layer.setPointerCapture(e.pointerId);
    });

    const parentPathOf = (region) => {
      const path = pathTo(region);
      path.pop();
      return path;
    };
    // The pointer in the current region's own frame, in pixels (so rotation does not matter).
    const currentPoint = (e) => {
      if (!selected || !state.nodes.has(selected)) return null;
      const p = toLocal(e, pathTo(selected));
      return { px: p.x * p.w, py: p.y * p.h, w: p.w, h: p.h };
    };

    // Within a few pixels of the current region's outline (not its resize corner).
    const onEdge = (e) => {
      const c = currentPoint(e);
      if (!c) return false;
      const band = 7;
      if (c.px < 0 || c.px > c.w || c.py < 0 || c.py > c.h) return false;
      const nearEdge = c.px < band || c.w - c.px < band || c.py < band || c.h - c.py < band;
      const inCorner = c.px > c.w - 18 && c.py > c.h - 18;
      return nearEdge && !inCorner;
    };

    layer.addEventListener("pointermove", (e) => {
      if (!drag) {
        if (wedgeDraft) {
          updateWedgeEnd(e);
          return;
        }
        layer.style.cursor = active && (e.altKey || onEdge(e)) ? "move" : "";
        return;
      }
      if (drag.wedge) {
        const p = toLocal(e, drag.path), origin = drag.start;
        const dx = (p.x - origin.x) * origin.w, dy = (p.y - origin.y) * origin.h;
        const rawRadius = Math.hypot(dx, dy);
        if (rawRadius < MIN_PX) return;
        const limit = Math.min(origin.x * origin.w, (1 - origin.x) * origin.w, origin.y * origin.h, (1 - origin.y) * origin.h);
        const radius = Math.min(rawRadius, limit);
        if (radius < MIN_PX) {
          wedgeMessage("The center is too close to the parent's edge.");
          return;
        }
        if (!wedgeDraft) {
          const region = { shape: "wedge", role: NEW_REGION_ROLE, x: 0, y: 0, w: 1, h: 1, ...wedgeDefaults(), label: "", children: [] };
          const parent = drag.path[drag.path.length - 1];
          if (parent?._annoSource) region._annoSource = parent._annoSource;
          wedgeDraft = { region, path: drag.path, list: drag.list };
        }
        Object.assign(wedgeDraft.region, {
          x: origin.x - radius / origin.w, y: origin.y - radius / origin.h,
          w: 2 * radius / origin.w, h: 2 * radius / origin.h,
          startAngle: positiveAngle(Math.atan2(dx, -dy) * 180 / Math.PI),
        });
        wedgeMessage(rawRadius > limit ? "Radius limited by parent. Release, then click the end ray; Esc cancels." : "Release, then click the end ray; Esc cancels.");
        renderWedgeDraft();
        return;
      }
      if (drag.angle) {
        const r = drag.angle;
        const angle = angleAt(e, pathTo(r));
        if (drag.which === "start") {
          r.startAngle = angle;
          r.sweepAngle = sweepBetween(angle, drag.end);
        } else r.sweepAngle = sweepBetween(r.startAngle, angle);
        drag.moved = true;
        fromTableDo(() => render());
        syncBox(r);
        return;
      }
      if (drag.move) {
        if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 3) return;
        drag.moved = true;
        const region = drag.move;
        const now = toLocal(e, drag.parentPath);
        setBox(region, "x", drag.ox + now.x - drag.start.x);
        setBox(region, "y", drag.oy + now.y - drag.start.y);
        fromTableDo(() => render());
        syncBox(region);
        return;
      }
      if (drag.spin) {
        if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 3) return;
        drag.moved = true;
        const region = drag.spin;
        const p = toLocal(e, drag.parentPath);
        // Angle of the pointer around the region's centre, with "straight up" as 0°.
        const dx = (p.x - (region.x + region.w / 2)) * p.w, dy = (p.y - (region.y + region.h / 2)) * p.h;
        let angle = Math.atan2(dy, dx) * 180 / Math.PI + 90;
        if (e.shiftKey) angle = Math.round(angle / 15) * 15;
        setRotation(region, angle);
        fromTableDo(() => render());
        syncBox(region);
        return;
      }
      if (!drag.region) {
        if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < MIN_PX) return;
        drag.region = { shape: tool, role: NEW_REGION_ROLE, x: 0, y: 0, w: 0.001, h: 0.001, label: "", children: [] };
        if (drag.found?._annoSource) drag.region._annoSource = drag.found._annoSource;
        (drag.found ? drag.found.children : root.children).push(drag.region);
      }
      const cur = toLocal(e, drag.path);
      const clamp = (n) => Math.min(1, Math.max(0, n));
      const x0 = clamp(drag.start.x), y0 = clamp(drag.start.y);
      const x1 = clamp(cur.x), y1 = clamp(cur.y);
      Object.assign(drag.region, {
        x: Math.min(x0, x1),
        y: Math.min(y0, y1),
        w: Math.max(Math.abs(x1 - x0), 0.001),
        h: Math.max(Math.abs(y1 - y0), 0.001),
      });
      render();
    });

    layer.addEventListener("pointerup", () => {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (d.wedge) {
        if (wedgeDraft) wedgeMessage("Move and click the end ray; Esc cancels.");
        else wedgeMessage("Drag farther to create a wedge.");
        return;
      }
      if (d.angle) {
        if (d.moved) state.save();
        return;
      }
      if (d.move || d.spin) {
        if (d.moved) state.save();
        return;
      }
      select(d.region || d.found);
      if (d.region) editLabel(state, d.region);
      state.save();
    });
    layer.addEventListener("pointercancel", () => {
      if (drag?.wedge) cancelWedge();
      else if (drag) {
        if (drag.angle) Object.assign(drag.angle, { startAngle: drag.originalStart, sweepAngle: drag.originalSweep });
        drag = null;
        render();
      }
    });

    // Every region is a tab stop (outline order). Focusing one makes it the current region.
    const refocus = (region) => state.nodes.get(region)?.focus({ preventScroll: true });
    layer.addEventListener("focusin", (e) => {
      const region = nodeRegion.get(e.target);
      if (!region) return;
      if (reading) return showStatus(region, false);
      if (region === selected) return;
      select(region);
      refocus(region);
    });
    // Reading mode: hover and tap/click show a region's path; click pins its label (tap on touch screens).
    const regionAt = (e) => {
      const node = e.target.closest && e.target.closest("[data-anno-region]");
      return node ? nodeRegion.get(node) : null;
    };
    layer.addEventListener("pointerover", (e) => {
      const region = reading && regionAt(e);
      if (region) showStatus(region, false);
    });
    layer.addEventListener("click", (e) => {
      const region = reading && regionAt(e);
      if (!region) return;
      togglePin(region);
      showStatus(region, true);
    });
    layer.addEventListener("keydown", (e) => {
      const region = nodeRegion.get(e.target);
      if (!region || e.ctrlKey || e.metaKey) return;
      if (e.altKey) {
        // Alt+Up: parent, Alt+Down: first child, Alt+Left/Right: previous/next sibling.
        const loc = locate(region);
        const index = loc ? loc.list.indexOf(region) : -1;
        const target = loc && {
          ArrowUp: loc.chain[loc.chain.length - 2],
          ArrowDown: region.children[0],
          ArrowLeft: loc.list[index - 1],
          ArrowRight: loc.list[index + 1],
        }[e.key];
        if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        if (target) {
          if (reading) state.nodes.get(target)?.focus();
          else {
            select(target);
            refocus(target);
          }
        }
        return;
      }
      if (reading) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          togglePin(region);
          showStatus(region, true);
        }
        return;
      }
      if (e.key === "Enter" || e.key === "F2") {
        e.preventDefault();
        e.stopPropagation();
        return editLabel(state, region);
      }
      const turn = { "[": -1, "]": 1, "{": -15, "}": 15 }[e.key];
      if (turn && region.shape === "rect") {
        e.preventDefault();
        e.stopPropagation();
        setRotation(region, rotationOf(region) + turn);
        state.save();
        render();
        refocus(region);
        return;
      }
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      const step = 0.01;
      if (e.shiftKey) {
        if (d[0]) setBox(region, "w", region.w + d[0] * step);
        if (d[1]) setBox(region, "h", region.h + d[1] * step);
      } else {
        if (d[0]) setBox(region, "x", region.x + d[0] * step);
        if (d[1]) setBox(region, "y", region.y + d[1] * step);
      }
      state.save();
      render();
      refocus(region);
    });

    layer.addEventListener("dblclick", (e) => {
      if (!active || reading) return;
      if (selected && e.target.closest?.("[data-anno-rotate]")) {
        setRotation(selected, 0);
        state.save();
        render();
        return;
      }
      const p = layerPoint(e);
      const found = hit(p.x, p.y);
      if (found) editLabel(state, found);
    });

    return state;
  };

  const select = (region) => {
    selected = region;
    layers.forEach((l) => l.render());
  };

  const editLabel = (state, region) => {
    const node = state.nodes.get(region);
    const label = node?.querySelector(":scope > [data-anno-label]");
    if (!label) return;
    const clipped = [];
    for (let parent = node; parent && parent !== state.layer; parent = parent.parentElement) {
      if (parent.style.overflow === "hidden") {
        clipped.push([parent, parent.style.overflow]);
        parent.style.overflow = "visible";
      }
    }
    css(label, { display: "block", pointerEvents: "auto", minWidth: "min(160px, 90vw)", maxWidth: "min(320px, 90vw)", outline: "2px solid #fff" });
    if (region.labelFormat === "html") label.textContent = region.label;
    label.contentEditable = "plaintext-only";
    label.focus();
    const range = document.createRange();
    range.selectNodeContents(label);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    let cancelled = false;
    label.addEventListener("blur", () => {
      clipped.forEach(([parent, overflow]) => { parent.style.overflow = overflow; });
      if (!cancelled) region.label = label.textContent.trim();
      state.render();
      state.save();
    }, { once: true });
    label.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); label.blur(); }
      if (e.key === "Escape") { cancelled = true; label.blur(); }
    });
  };

  const removeRegion = (region) => {
    for (const l of layers) {
      const drop = (list) => {
        const i = list.indexOf(region);
        if (i >= 0) { list.splice(i, 1); return true; }
        return list.some((r) => drop(r.children));
      };
      if (drop(l.root.children)) { l.save(); break; }
    }
    select(selected && contains(region, selected) ? null : selected);
  };

  const removeSelected = () => selected && removeRegion(selected);

  // A container spans its parent and only groups what is inside it (a main, a feed, a list).
  const addContainer = (layer, parent = null) => {
    const target = layer || layers[0];
    if (!target) return null;
    const region = { shape: "container", role: "group", x: 0, y: 0, w: 1, h: 1, label: "", tags: [], children: [] };
    if (parent?._annoSource) region._annoSource = parent._annoSource;
    (parent ? parent.children : target.root.children).push(region);
    target.save();
    select(region);
    return region;
  };

  // Adds a default-sized region inside `parent`, or at the top level of `layer`.
  const addRegion = (layer, parent) => {
    const region = { shape: tool, role: NEW_REGION_ROLE, x: 0.25, y: 0.25, w: 0.5, h: 0.5, ...(tool === "wedge" ? wedgeDefaults() : {}), label: "", children: [] };
    if (parent?._annoSource) region._annoSource = parent._annoSource;
    (parent ? parent.children : layer.root.children).push(region);
    layer.save();
    select(region);
    return region;
  };

  // Toolbar lives in a shadow root so page styles can't affect it.
  const host = el("div", { "data-anno-toolbar": "" }, {
    position: "fixed", top: "12px", right: "12px", zIndex: 2147483647, maxWidth: "calc(100vw - 24px)",
  });
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = toolbarHTML();
  const panel = shadow.querySelector(".panel");
  const form = shadow.querySelector("form");
  const tbody = shadow.querySelector("tbody");
  const outlineEl = shadow.querySelector(".outline");
  let rowRegions = [];
  // While the user types in the table, update layers without rebuilding it (keeps focus).
  let fromTable = false;
  const fromTableDo = (fn) => {
    fromTable = true;
    try { fn(); } finally { fromTable = false; }
  };
  const BOX_KEYS = ["x", "y", "w", "h"];
  // Rows ticked for bulk editing (distinct from the single highlighted `selected` region).
  const picked = new Set();
  let lastPick = -1;
  const bulk = shadow.querySelector(".bulk");
  const pickAll = shadow.querySelector('input[name="pick-all"]');
  const updateBulk = () => {
    bulk.hidden = picked.size === 0;
    bulk.querySelector(".count").textContent = `${picked.size} selected`;
    pickAll.checked = rowRegions.length > 0 && picked.size === rowRegions.length;
    pickAll.indeterminate = picked.size > 0 && picked.size < rowRegions.length;
    tbody.querySelectorAll("tr[data-row]").forEach((tr) => {
      const on = picked.has(rowRegions[+tr.dataset.row]);
      if (on) tr.dataset.picked = "true"; else delete tr.dataset.picked;
      const box = tr.querySelector('input[name="pick"]');
      if (box) box.checked = on;
    });
  };
  // Set one box field (a fraction of the parent) and keep the region inside its parent.
  const setBox = (region, k, v) => {
    if (isContainer(region)) return;
    const size = k === "x" || k === "w" ? "w" : "h";
    const pos = size === "w" ? "x" : "y";
    if (k === pos) region[k] = Math.min(Math.max(v, 0), 1 - region[size]);
    else region[k] = Math.min(Math.max(v, 0.001), 1 - region[pos]);
  };
  // Rotation in degrees clockwise (rectangles only; 0 removes it).
  const setRotation = (region, deg) => {
    if (region.shape !== "rect") return;
    const a = wrapAngle(deg);
    if (a) region.rotation = a; else delete region.rotation;
  };
  // Show a region's current box in its table row without rebuilding the table.
  const syncBox = (region) => {
    const tr = tbody.querySelector(`tr[data-row="${rowRegions.indexOf(region)}"]`);
    for (const k of BOX_KEYS) {
      const input = tr?.querySelector(`input[name="${k}"]`);
      if (input) input.value = String(+(region[k] * 100).toFixed(1));
    }
    const spin = tr?.querySelector('input[name="rotation"]');
    if (spin) {
      spin.value = String(rotationOf(region));
      spin.disabled = region.shape !== "rect";
    }
    const angles = tr?.querySelector("[data-wedge-fields]");
    if (angles) {
      angles.hidden = region.shape !== "wedge";
      if (region.shape === "wedge") {
        angles.querySelector('[name="startAngle"]').value = String(+region.startAngle.toFixed(2));
        angles.querySelector('[name="sweepAngle"]').value = String(+region.sweepAngle.toFixed(2));
      }
    }
    for (const k of BOX_KEYS) {
      const input = tr?.querySelector(`input[name="${k}"]`);
      if (input) input.disabled = isContainer(region);
    }
  };
  // A container has no box of its own: it always spans its parent.
  const setShape = (region, shape) => {
    if (shape === "wedge" && region.shape !== "wedge") Object.assign(region, wedgeDefaults());
    if (shape !== "wedge") { delete region.startAngle; delete region.sweepAngle; }
    region.shape = shape;
    if (shape === "container") Object.assign(region, { x: 0, y: 0, w: 1, h: 1 });
    if (shape !== "rect") delete region.rotation;
  };
  const layerOf = (region) => layers.find((l) => l.nodes.has(region));
  // Move keyboard focus from a toolbar control to the region itself in the overlay.
  const focusRegion = (region) => {
    if (region !== selected) fromTableDo(() => select(region));
    const node = layerOf(region)?.nodes.get(region);
    if (!node) return;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  // ---- Outline: the regions as editable nested lists (label, role, level, move, indent) ----
  const itemRegion = new WeakMap();
  const itemOf = new Map();
  const OUTLINE_ACTIONS = [
    ["outdent", "←", "Outdent"],
    ["indent", "→", "Indent under the item above"],
    ["up", "▲", "Move up (Alt+Shift+Up)"],
    ["down", "▼", "Move down (Alt+Shift+Down)"],
    ["focus", "⌖", "Focus this region in the overlay"],
    ["add-child", "+", "Add a nested region"],
    ["add-container", "▣", "Add a nested container"],
    ["remove", "✕", "Remove region and its children"],
  ];

  const buildOutline = () => {
    itemOf.clear();
    const build = (list, depth) => {
      const ul = el("ul");
      if (depth) ul.style.borderLeftColor = depthColor(depth - 1);
      list.forEach((r, i) => {
        const li = el("li");
        const item = el("div", { class: "item" });
        markCurrent(item, r === selected);
        itemRegion.set(item, r);
        itemOf.set(r, item);
        const maxLevel = MAX_LEVEL - heightOf(r) + 1;

        const label = el("textarea", {
          name: "o-label", rows: "1", placeholder: "label", "aria-label": `Label, level ${depth + 1}`,
        });
        label.value = r.label || "";
        const role = el("select", { name: "o-role", "aria-label": "Role" });
        fillRoleSelect(role, r.role || "group");
        const level = el("input", {
          type: "number", name: "o-level", min: "1", max: String(maxLevel), step: "1",
          "aria-label": "Level", title: `Nesting level (1 to ${maxLevel})`,
        });
        level.value = String(depth + 1);
        const tags = el("input", {
          type: "text", name: "o-tags", placeholder: "tags, comma separated", "aria-label": `Tags, level ${depth + 1}`,
        });
        tags.value = cleanTags(r.tags).join(", ");
        const labelFormat = el("select", { name: "o-labelFormat", "aria-label": `Label format, level ${depth + 1}` });
        for (const value of ["text", "html"]) {
          const option = el("option", { value });
          option.textContent = value === "text" ? "Text" : "HTML";
          labelFormat.appendChild(option);
        }
        labelFormat.value = r.labelFormat || "text";
        item.append(label, labelFormat, role, level, tags);
        if (r._annoSource) {
          const source = el("small");
          source.textContent = `Session source: ${r._annoSource}`;
          item.appendChild(source);
        }

        const disabled = {
          outdent: depth === 0,
          indent: i === 0 || depth + 1 >= maxLevel,
          up: i === 0,
          down: i === list.length - 1,
          "add-child": depth + 1 >= MAX_LEVEL,
          "add-container": depth + 1 >= MAX_LEVEL,
          remove: false,
        };
        for (const [act, text, title] of OUTLINE_ACTIONS) {
          const b = el("button", { type: "button", "data-o-act": act, title, "aria-label": title.replace(/ \(.*\)$/, "") });
          b.textContent = text;
          b.disabled = disabled[act];
          item.appendChild(b);
        }
        li.appendChild(item);
        if (r.children.length) li.appendChild(build(r.children, depth + 1));
        ul.appendChild(li);
      });
      return ul;
    };

    const parts = [];
    if (detached.length) {
      const last = detached[detached.length - 1];
      const undoDetachBtn = el("button", { type: "button", "data-o-act": "undo-detach", title: "Reattach the overlay and its regions (Ctrl+Z also works at the start of history)" });
      undoDetachBtn.textContent = `Undo detach: ${last.name}`;
      parts.push(undoDetachBtn);
    }
    layers.forEach((l, i) => {
      {
        const title = el("div", { class: "img-title" });
        const name = el("span");
        name.textContent = `${l.inside ? "Container" : "Image"} ${i + 1}: ${l.name}`;
        name.title = l.src;
        title.appendChild(name);
        const roleSelect = el("select", { name: "o-layer-role", "data-layer": String(i), "aria-label": `Role of the overlay container for ${l.name}`, title: "Role of the overlay container" });
        const none = el("option", { value: "" });
        none.textContent = "container role: default";
        roleSelect.appendChild(none);
        fillRoleSelect(roleSelect, l.role);
        if (!l.role) none.selected = true;
        title.appendChild(roleSelect);
        if (l.picked) {
          const detach = el("button", { type: "button", "data-o-act": "detach", "data-layer": String(i), title: "Remove the overlay from this element (its saved regions are kept)" });
          detach.textContent = "Detach";
          title.appendChild(detach);
        }
        parts.push(title);
      }
      if (l.root.children.length) parts.push(build(l.root.children, 0));
    });
    if (!parts.some((n) => n.tagName === "UL")) {
      const none = el("div", { class: "none" });
      none.textContent = layers.length ? "No regions yet." : "No overlay yet. Use ⌖ Pick to attach one to any element.";
      parts.push(none);
    }
    const add = el("button", { type: "button", "data-o-act": "add-root", title: "Add a top-level region" });
    add.textContent = "+ Add region";
    parts.push(add);
    outlineEl.replaceChildren(...parts);
  };

  // Keep the matching fields in the table row and the outline item equal without rebuilding either.
  const syncFields = (region, source) => {
    const values = { label: region.label || "", labelFormat: region.labelFormat || "text", tags: cleanTags(region.tags).join(", "), role: region.role || "group", shape: region.shape };
    const tr = tbody.querySelector(`tr[data-row="${rowRegions.indexOf(region)}"]`);
    const item = itemOf.get(region);
    for (const [name, value] of Object.entries(values)) {
      for (const ctl of [tr?.querySelector(`[name="${name}"]`), item?.querySelector(`[name="o-${name}"]`)]) {
        if (ctl && ctl !== source && ctl.value !== value) ctl.value = value;
      }
    }
  };

  const regionOfItem = (e) => itemRegion.get(e.target.closest?.(".item"));
  const focusItem = (region, selector) => {
    const item = itemOf.get(region);
    (item?.querySelector(`${selector}:not([disabled])`) || item?.querySelector("textarea"))?.focus();
  };

  const addSiblingAfter = (region) => {
    const loc = locate(region);
    if (!loc) return;
    const sibling = { shape: tool, role: NEW_REGION_ROLE, x: 0.25, y: 0.25, w: 0.5, h: 0.5, ...(tool === "wedge" ? wedgeDefaults() : {}), label: "", children: [] };
    const parent = loc.chain[loc.chain.length - 2];
    if (parent?._annoSource) sibling._annoSource = parent._annoSource;
    loc.list.splice(loc.list.indexOf(region) + 1, 0, sibling);
    loc.layer.save();
    select(sibling);
    focusItem(sibling, "textarea");
  };

  const outlineAct = (region, act, fromKeyboard) => {
    const loc = locate(region);
    if (!loc) return;
    const level = loc.chain.length;
    const index = loc.list.indexOf(region);
    // Keyboard shortcuts keep focus in the label; buttons keep it on themselves.
    const back = fromKeyboard ? "textarea" : `[data-o-act="${act}"]`;
    if (act === "indent" && index > 0 && setLevel(region, level + 1)) focusItem(region, back);
    else if (act === "outdent" && level > 1 && setLevel(region, level - 1)) focusItem(region, back);
    else if (act === "up" && moveTo(region, index - 1)) focusItem(region, back);
    else if (act === "down" && moveTo(region, index + 1)) focusItem(region, back);
    else if (act === "add-child" && level < MAX_LEVEL) focusItem(addRegion(loc.layer, region), "textarea");
    else if (act === "add-container" && level < MAX_LEVEL) focusItem(addContainer(loc.layer, region), "textarea");
    else if (act === "remove") removeRegion(region);
  };

  let outlineLevelKey = false;
  outlineEl.addEventListener("input", (e) => {
    const region = regionOfItem(e);
    const l = region && layerOf(region);
    if (!l) return;
    if (e.target.name === "o-label") region.label = e.target.value.trim();
    else if (e.target.name === "o-labelFormat") {
      if (e.target.value === "html") region.labelFormat = "html"; else delete region.labelFormat;
    }
    else if (e.target.name === "o-role") region.role = e.target.value;
    else if (e.target.name === "o-tags") region.tags = cleanTags(e.target.value);
    else return;
    fromTableDo(() => l.render());
    l.save();
    syncFields(region, e.target);
  });
  outlineEl.addEventListener("change", (e) => {
    if (e.target.name === "o-layer-role") {
      layers[+e.target.dataset.layer]?.setRole(e.target.value);
      return;
    }
    const region = regionOfItem(e);
    if (!region || e.target.name !== "o-level") return;
    const keep = outlineLevelKey;
    outlineLevelKey = false;
    const level = Math.round(e.target.valueAsNumber);
    if (Number.isFinite(level) && setLevel(region, level)) {
      if (keep) focusItem(region, 'input[name="o-level"]');
    } else {
      e.target.value = String(locate(region)?.chain.length ?? 1);
    }
  });
  outlineEl.addEventListener("focusin", (e) => {
    const region = regionOfItem(e);
    if (region && region !== selected && e.target.matches?.("input, select, textarea")) fromTableDo(() => select(region));
  });
  outlineEl.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-o-act]");
    if (!b) return;
    if (b.dataset.oAct === "undo-detach") return undoDetach();
    if (b.dataset.oAct === "detach") {
      const l = layers[+b.dataset.layer];
      if (l) detachLayer(l);
      return;
    }
    if (b.dataset.oAct === "add-root") {
      const layer = (selected && layerOf(selected)) || layers[0];
      if (layer) focusItem(addRegion(layer, null), "textarea");
      return;
    }
    const region = regionOfItem(e);
    if (region && b.dataset.oAct === "focus") return focusRegion(region);
    if (region) outlineAct(region, b.dataset.oAct, false);
  });
  outlineEl.addEventListener("keydown", (e) => {
    e.stopPropagation();
    const region = regionOfItem(e);
    if (!region) return;
    if (e.target.name === "o-label" && e.key === "Enter" && !e.shiftKey && !e.altKey && !e.isComposing) {
      e.preventDefault();
      return addSiblingAfter(region);
    }
    // Alt+Up/Down moves focus to the same column in the row above/below.
    if (e.altKey && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const items = [...outlineEl.querySelectorAll(".item")];
      const next = items[items.indexOf(e.target.closest(".item")) + (e.key === "ArrowUp" ? -1 : 1)];
      const column = e.target.name ? `[name="${e.target.name}"]` : `[data-o-act="${e.target.dataset?.oAct}"]`;
      const target = next && (next.querySelector(`${column}:not([disabled])`) || next.querySelector("textarea"));
      target?.focus();
      if (target?.select && target.tagName !== "SELECT") target.select();
      return;
    }
    // Alt+Shift+Up/Down reorders among siblings. Left/Right are left to text editing; use the ← → buttons to outdent or indent.
    const act = e.altKey && {
      ArrowUp: e.shiftKey && "up", ArrowDown: e.shiftKey && "down",
    }[e.key];
    if (act) {
      e.preventDefault();
      return outlineAct(region, act, true);
    }
    if (e.target.name === "o-level" && ["Enter", "ArrowUp", "ArrowDown"].includes(e.key)) outlineLevelKey = true;
  });

  // ---- History: snapshots of every layer's regions, for undo/redo and rolling back to a state ----
  const HISTORY_MAX = 100;
  const COALESCE_MS = 1000;
  const history = { entries: [], index: -1 };
  let restoring = false;
  const snapshot = () => layers.map((l) => JSON.stringify(l.root.children));

  const flatten = (snap) =>
    snap.flatMap((json) => {
      const out = [];
      const walk = (list, d) => list.forEach((r) => {
        out.push({ d, label: r.label, labelFormat: r.labelFormat || "text", tags: (r.tags || []).join(), role: r.role, shape: r.shape, angles: r.shape === "wedge" ? [r.startAngle, r.sweepAngle].join() : "", box: [r.x, r.y, r.w, r.h].map((v) => +v.toFixed(4)).join() });
        walk(r.children, d + 1);
      });
      walk(JSON.parse(json), 0);
      return out;
    });

  // Summarise what changed between two snapshots. `kind` decides whether quick edits merge.
  const describe = (prev, next) => {
    const a = flatten(prev), b = flatten(next);
    const plural = (n) => `${n} region${n === 1 ? "" : "s"}`;
    if (b.length > a.length) return { kind: "add", text: `Added ${plural(b.length - a.length)}` };
    if (b.length < a.length) return { kind: "remove", text: `Removed ${plural(a.length - b.length)}` };
    const key = (r) => JSON.stringify(r);
    const sortedKeys = (list) => list.map(key).sort().join("|");
    const changed = a.map((r, i) => i).filter((i) => key(a[i]) !== key(b[i]));
    if (!changed.length) return null;
    if (sortedKeys(a) === sortedKeys(b)) return { kind: "order", text: "Reordered regions" };
    const sameButDepth = changed.every((i) => key({ ...a[i], d: 0 }) === key({ ...b[i], d: 0 }));
    if (sameButDepth) return { kind: "nest", text: "Changed nesting" };
    if (changed.length > 1) return { kind: "edit", text: `Edited ${plural(changed.length)}` };
    const x = a[changed[0]], y = b[changed[0]];
    if (x.label !== y.label) return { kind: "label", text: `Label: ${y.label ? `“${y.label.slice(0, 24)}”` : "(empty)"}` };
    if (x.labelFormat !== y.labelFormat) return { kind: "edit", text: `Label format: ${y.labelFormat}` };
    if (x.role !== y.role) return { kind: "edit", text: `Role: ${y.role}` };
    if (x.tags !== y.tags) return { kind: "edit", text: `Tags: ${y.tags || "none"}` };
    if (x.shape !== y.shape) return { kind: "edit", text: `Shape: ${y.shape}` };
    if (x.angles !== y.angles) return { kind: "edit", text: `Wedge angles: ${y.angles}` };
    return { kind: "edit", text: `Moved or resized “${(y.label || y.shape).slice(0, 24)}”` };
  };

  const stamp = (t) => new Date(t).toLocaleTimeString([], { hour12: false });

  const saveHistory = () => {
    if (reading || sessionSources.size || !layers.some((l) => l.persist)) return;
    let entries = history.entries, index = history.index;
    // Only the localStorage fallback can run out of space; then drop the oldest half and retry.
    while (!storage.set("history", "", { index, entries })) {
      if (entries.length <= 2) return;
      const cut = Math.ceil(entries.length / 2);
      entries = entries.slice(cut);
      index = Math.max(0, index - cut);
    }
  };

  // Resume the saved history only if its current state matches what was just loaded.
  const loadHistory = () => {
    if (!layers.some((l) => l.persist)) return false;
    try {
      const saved = storage.get("history", "");
      const top = saved?.entries?.[saved.index];
      if (!top || top.snap.join("\u0001") !== snapshot().join("\u0001")) return false;
      if (!saved.entries.every((e) => Array.isArray(e.snap) && e.snap.length === layers.length)) return false;
      history.entries = saved.entries.slice(-HISTORY_MAX);
      history.index = Math.min(saved.index, history.entries.length - 1);
      return true;
    } catch {
      return false;
    }
  };

  const record = (initial = false) => {
    if (restoring) return;
    const snap = snapshot();
    const top = history.entries[history.index];
    if (top && snap.join("\u0001") === top.snap.join("\u0001")) return;
    const now = Date.now();
    const info = initial || !top ? { kind: "init", text: "Initial state" } : describe(top.snap, snap);
    if (!info) return;
    // Typing or dragging produces many saves in a row; fold them into one entry.
    const prevEntry = history.entries[history.index - 1];
    if (
      !initial && top && prevEntry && history.index === history.entries.length - 1 &&
      (info.kind === "label" || info.kind === "edit") && top.kind === info.kind && now - top.t < COALESCE_MS
    ) {
      const again = describe(prevEntry.snap, snap);
      Object.assign(top, { snap, t: now, text: again ? again.text : info.text });
      if (!again) { history.entries.splice(history.index, 1); history.index--; }
    } else {
      history.entries.splice(history.index + 1);
      history.entries.push({ snap, t: now, kind: info.kind, text: info.text });
      if (history.entries.length > HISTORY_MAX) history.entries.shift();
      history.index = history.entries.length - 1;
    }
    updateHistoryUI();
    saveHistory();
  };

  const selectedPath = () => {
    for (let li = 0; li < layers.length; li++) {
      const find = (list, trail) => {
        for (let i = 0; i < list.length; i++) {
          if (list[i] === selected) return [...trail, i];
          const f = find(list[i].children, [...trail, i]);
          if (f) return f;
        }
        return null;
      };
      const p = find(layers[li].root.children, []);
      if (p) return [li, p];
    }
    return null;
  };

  const restoreTo = (index) => {
    const entry = history.entries[index];
    if (!entry || index === history.index) return;
    const path = selectedPath();
    restoring = true;
    try {
      layers.forEach((l, i) => { l.root.children = JSON.parse(entry.snap[i]).map(normalize); });
      selected = null;
      if (path) {
        let list = layers[path[0]].root.children, found = null;
        for (const i of path[1]) { found = list?.[i]; list = found?.children; }
        selected = found || null;
      }
      layers.forEach((l) => { l.save(); l.render(); });
    } finally {
      restoring = false;
    }
    history.index = index;
    updateHistoryUI();
    saveHistory();
  };
  const undo = () => (history.index <= 0 && detached.length ? undoDetach() : restoreTo(history.index - 1));
  const redo = () => restoreTo(history.index + 1);

  const historyList = shadow.querySelector(".history");
  const historyCount = shadow.querySelector(".hcount");
  const undoBtn = shadow.querySelector('[data-act="undo"]');
  const redoBtn = shadow.querySelector('[data-act="redo"]');
  function updateHistoryUI() {
    undoBtn.disabled = history.index <= 0 && !detached.length;
    redoBtn.disabled = history.index >= history.entries.length - 1;
    historyCount.textContent = `${history.entries.length} state${history.entries.length === 1 ? "" : "s"}`;
    const items = history.entries.map((entry, i) => {
      const li = el("li");
      const b = el("button", { type: "button", "data-history": String(i), title: i === history.index ? "Current state" : "Restore this state" });
      if (i === history.index) b.setAttribute("aria-current", "step");
      if (i > history.index) b.className = "undone";
      const time = el("time");
      time.textContent = stamp(entry.t);
      const text = el("span");
      text.textContent = entry.text;
      b.append(time, text);
      li.appendChild(b);
      return li;
    });
    historyList.replaceChildren(...items.reverse());
  }
  historyList.addEventListener("click", (e) => {
    const b = e.target.closest("[data-history]");
    if (b) restoreTo(+b.dataset.history);
  });
  historyList.addEventListener("keydown", (e) => e.stopPropagation());
  onSaved = () => record();

  onChange = () => {
    if (fromTable) {
      for (const tr of tbody.rows) {
        if (tr.dataset.row) markCurrent(tr, rowRegions[+tr.dataset.row] === selected);
      }
      outlineEl.querySelectorAll(".item").forEach((item) => markCurrent(item, itemRegion.get(item) === selected));
      return;
    }
    rowRegions = [];
    const rows = [];
    layers.forEach((l, i) => {
      const walk = (list, depth) => list.forEach((r) => {
        rowRegions.push(r);
        const tr = el("tr");
        markCurrent(tr, r === selected);
        tr.dataset.row = rowRegions.length - 1;
        const cell = (text, cls) => {
          const td = el("td");
          if (cls) td.className = cls;
          td.textContent = text;
          tr.appendChild(td);
          return td;
        };
        const pickCell = cell("", "pick");
        pickCell.appendChild(el("input", {
          type: "checkbox", name: "pick", "aria-label": `Select region ${rowRegions.length}`,
        }));
        pickCell.firstChild.checked = picked.has(r);
        if (picked.has(r)) tr.dataset.picked = "true";
        const layerCell = cell(i + 1, "img");
        layerCell.title = l.name;
        const levelInput = el("input", {
          type: "number", name: "level", min: "1", max: String(MAX_LEVEL - heightOf(r) + 1), step: "1",
          "aria-label": `Level of region ${rowRegions.length}. Changing it re-nests the region; levels deeper than the row above get empty wrapper regions.`,
          title: `Nesting level (1 to ${MAX_LEVEL - heightOf(r) + 1})`,
        });
        levelInput.value = String(depth + 1);
        cell("", "level").appendChild(levelInput);
        const shape = cell("", "shp");
        shape.style.paddingLeft = `${5 + depth * 10}px`;
        const dot = el("span", {}, { background: depthColor(depth) });
        dot.className = "dot";
        const select = el("select", { name: "shape", "aria-label": `Shape of region ${rowRegions.length}` });
        for (const v of ["rect", "circle", "wedge", "container"]) {
          const o = el("option", { value: v });
          o.textContent = v;
          o.selected = r.shape === v;
          select.appendChild(o);
        }
        const handle = el("span", {
          role: "button", tabindex: "0", draggable: "true", "data-row-act": "reorder", class: "handle",
          "aria-label": `Reorder region ${rowRegions.length}. Press Up or Down arrow to move among siblings.`,
          title: "Drag to reorder (or Up/Down; Alt+Up/Down from any field)",
        });
        handle.textContent = "⠿";
        const index = list.indexOf(r);
        const mover = (act, text, label, disabled) => {
          const b = el("button", {
            type: "button", class: "mv", "data-row-act": act, title: label,
            "aria-label": `${label} (region ${rowRegions.length})`,
          });
          b.textContent = text;
          b.disabled = disabled;
          return b;
        };
        shape.append(
          handle,
          mover("move-up", "▲", "Move up", index === 0),
          mover("move-down", "▼", "Move down", index === list.length - 1),
          dot,
          select,
        );
        const angles = el("span", { "data-wedge-fields": "" });
        angles.hidden = r.shape !== "wedge";
        for (const [name, title, value] of [["startAngle", "Start angle", r.startAngle], ["sweepAngle", "Sweep angle", r.sweepAngle]]) {
          const label = el("label");
          label.textContent = `${title}° `;
          const input = el("input", { type: "number", name, step: "any", "aria-label": `${title} of region ${rowRegions.length}, degrees clockwise`, ...(name === "sweepAngle" ? { min: "0.000001", max: "360" } : {}) });
          input.value = String(value ?? "");
          label.appendChild(input);
          angles.appendChild(label);
        }
        shape.appendChild(angles);
        const roleCell = cell("", "rol");
        const roleSelect = el("select", { name: "role", "aria-label": `Role of region ${rowRegions.length}` });
        fillRoleSelect(roleSelect, r.role || "group");
        roleCell.appendChild(roleSelect);
        const text = cell("", "lab");
        const input = el("textarea", {
          name: "label", rows: "1", placeholder: "label", "aria-label": `Label of region ${rowRegions.length}`,
        });
        input.value = r.label || "";
        const labelFormat = el("select", { name: "labelFormat", "aria-label": `Label format of region ${rowRegions.length}` });
        for (const value of ["text", "html"]) {
          const option = el("option", { value });
          option.textContent = value === "text" ? "Text" : "HTML";
          labelFormat.appendChild(option);
        }
        labelFormat.value = r.labelFormat || "text";
        const tagInput = el("input", {
          type: "text", name: "tags", placeholder: "tags", "aria-label": `Tags of region ${rowRegions.length}`,
        });
        tagInput.value = cleanTags(r.tags).join(", ");
        text.append(input, labelFormat, tagInput);
        for (const k of ["x", "y", "w", "h"]) {
          const num = el("input", {
            type: "number", name: k, min: k === "w" || k === "h" ? "0.1" : "0", max: "100", step: "0.1",
            "aria-label": `${k.toUpperCase()} of region ${rowRegions.length}, percent of parent`,
          });
          num.value = String(+(r[k] * 100).toFixed(1));
          if (isContainer(r)) num.disabled = true;
          const box = cell("", `box ${k}`);
          box.dataset.label = k.toUpperCase();
          box.appendChild(num);
        }
        const rotCell = cell("", "box rot");
        rotCell.dataset.label = "Rot°";
        const rot = el("input", {
          type: "number", name: "rotation", min: "-180", max: "180", step: "1",
          "aria-label": `Rotation of region ${rowRegions.length}, degrees clockwise`,
        });
        rot.value = String(rotationOf(r));
        if (r.shape !== "rect") rot.disabled = true;
        rotCell.appendChild(rot);
        const actions = cell("", "act");
        for (const [act, text, title] of [["focus", "⌖", "Focus this region in the overlay"], ["add-child", "+", "Add a nested region"], ["duplicate", "⧉", "Duplicate region and its children"], ["remove", "✕", "Remove region and its children"]]) {
          const b = el("button", { type: "button", "data-row-act": act, title, "aria-label": `${title} (region ${rowRegions.length})` });
          b.textContent = text;
          if (act === "add-child" && depth + 1 >= MAX_LEVEL) {
            b.disabled = true;
            b.title = `Regions can be nested ${MAX_LEVEL} levels deep`;
          }
          actions.appendChild(b);
        }
        rows.push(tr);
        walk(r.children, depth + 1);
      });
      walk(l.root.children, 0);
    });
    if (!rows.length) {
      const tr = el("tr", {}, { cursor: "default" });
      const td = el("td", { colspan: "12" });
      td.className = "empty";
      td.textContent = "No regions yet. Drag on an image to draw one.";
      tr.appendChild(td);
      rows.push(tr);
    }
    tbody.replaceChildren(...rows);
    panel.classList.toggle("single", layers.length < 2);
    for (const r of [...picked]) if (!rowRegions.includes(r)) picked.delete(r);
    updateBulk();
    buildOutline();
  };

  const regionOfEvent = (e) => {
    const tr = e.target.closest("tr[data-row]");
    return tr && rowRegions[+tr.dataset.row];
  };
  form.addEventListener("submit", (e) => e.preventDefault());
  form.addEventListener("click", (e) => {
    const region = regionOfEvent(e);
    const bulkAct = e.target.closest("[data-bulk]")?.dataset.bulk;
    if (bulkAct) return runBulk(bulkAct);
    if (e.target.name === "pick-all") {
      picked.clear();
      if (e.target.checked) rowRegions.forEach((r) => picked.add(r));
      return updateBulk();
    }
    if (e.target.name === "pick" && region) {
      // Shift-click ticks the whole range since the last tick.
      const i = rowRegions.indexOf(region);
      const range = e.shiftKey && lastPick >= 0 ? [Math.min(i, lastPick), Math.max(i, lastPick)] : [i, i];
      for (let n = range[0]; n <= range[1]; n++) {
        if (e.target.checked) picked.add(rowRegions[n]); else picked.delete(rowRegions[n]);
      }
      lastPick = i;
      return updateBulk();
    }
    const act = e.target.closest("[data-row-act]")?.dataset.rowAct;
    if (act === "duplicate" && region) {
      duplicateRegion(region);
      tbody.querySelector(`tr[data-row="${rowRegions.indexOf(region)}"] [data-row-act="duplicate"]`)?.focus();
      return;
    }
    if (act === "focus" && region) return focusRegion(region);
    if (act === "remove" && region) return removeRegion(region);
    if ((act === "move-up" || act === "move-down") && region) {
      const loc = locate(region);
      moveTo(region, loc.list.indexOf(region) + (act === "move-up" ? -1 : 1));
      return refocusMover(region, act);
    }
    if (act === "add-child" && region) return focusNewRow(addRegion(layerOf(region), region));
    if (act === "add-root") {
      const layer = (selected && layerOf(selected)) || layers[0];
      return layer && focusNewRow(addRegion(layer, null));
    }
    if (region) fromTableDo(() => select(region));
  });
  // Copy a region (with its children) right after itself, nudged so the copy is visible.
  const duplicateRegion = (region) => {
    const loc = locate(region);
    const copy = JSON.parse(JSON.stringify(region));
    copy.x = Math.min(region.x + 0.03, 1 - region.w);
    copy.y = Math.min(region.y + 0.03, 1 - region.h);
    loc.list.splice(loc.list.indexOf(region) + 1, 0, copy);
    loc.layer.save();
    loc.layer.render();
    return copy;
  };

  const runBulk = (act) => {
    const regions = rowRegions.filter((r) => picked.has(r));
    if (!regions.length) return;
    if (act === "clear") {
      picked.clear();
      return updateBulk();
    }
    if (act === "remove") {
      regions.forEach(removeRegion);
      return;
    }
    if (act === "duplicate") {
      // A picked parent already brings its picked children along.
      const tops = regions.filter((r) => !regions.some((a) => a !== r && contains(a, r)));
      const copies = tops.map(duplicateRegion);
      picked.clear();
      copies.forEach((c) => picked.add(c));
      layers.forEach((l) => l.render());
      return;
    }
    if (act !== "apply") return;
    const field = (name) => bulk.querySelector(`[name="bulk-${name}"]`);
    const value = (name) => field(name).value.trim();
    const num = (name) => {
      const v = field(name).valueAsNumber;
      return Number.isFinite(v) ? v / 100 : null;
    };
    const shape = value("shape"), role = value("role"), label = value("label");
    const level = field("level").valueAsNumber;
    for (const r of regions) {
      if (shape) setShape(r, shape);
      if (role) r.role = role;
      if (label) r.label = label;
      // Size before position so the clamping sees the final size.
      for (const k of ["w", "h", "x", "y"]) {
        const v = num(k);
        if (v !== null) setBox(r, k, v);
      }
    }
    if (Number.isFinite(level)) regions.forEach((r) => setLevel(r, Math.round(level)));
    layers.forEach((l) => { l.save(); l.render(); });
    bulk.querySelectorAll("input").forEach((i) => { i.value = ""; });
    bulk.querySelectorAll("select").forEach((i) => { i.value = ""; });
  };

  const focusNewRow = (region) => {
    const i = rowRegions.indexOf(region);
    tbody.querySelector(`tr[data-row="${i}"] textarea[name="label"]`)?.focus();
  };
  form.addEventListener("focusin", (e) => {
    const region = regionOfEvent(e);
    const field = e.target.matches?.('input:not([type="checkbox"]), select, textarea');
    if (region && field && region !== selected) fromTableDo(() => select(region));
  });
  form.addEventListener("input", (e) => {
    const region = regionOfEvent(e);
    const l = region && layerOf(region);
    if (!l || e.target.type === "checkbox") return;
    if (e.target.name === "label") region.label = e.target.value.trim();
    else if (e.target.name === "labelFormat") {
      if (e.target.value === "html") region.labelFormat = "html"; else delete region.labelFormat;
    }
    else if (e.target.name === "tags") region.tags = cleanTags(e.target.value);
    else if (e.target.name === "shape") {
      setShape(region, e.target.value);
      syncBox(region);
    } else if (e.target.name === "rotation") {
      const v = e.target.valueAsNumber;
      if (!Number.isFinite(v)) return;
      setRotation(region, v);
    }
    else if (e.target.name === "startAngle" || e.target.name === "sweepAngle") {
      const v = e.target.valueAsNumber;
      if (!Number.isFinite(v) || (e.target.name === "sweepAngle" && (v <= 0 || v > 360))) {
        e.target.setCustomValidity("Enter a finite angle; sweep must be greater than 0 and at most 360 degrees.");
        return;
      }
      e.target.setCustomValidity("");
      region[e.target.name] = e.target.name === "startAngle" ? positiveAngle(v) : v;
    }
    else if (e.target.name === "role") region.role = e.target.value;
    else if (BOX_KEYS.includes(e.target.name)) {
      const v = e.target.valueAsNumber / 100;
      if (!Number.isFinite(v)) return;
      setBox(region, e.target.name, v);
    }
    fromTableDo(() => l.render());
    l.save();
    syncFields(region, e.target);
  });
  // Show the clamped value once the user leaves a box field.
  form.addEventListener("change", (e) => {
    const region = regionOfEvent(e);
    if (!region) return;
    if (BOX_KEYS.includes(e.target.name)) {
      e.target.value = String(+(region[e.target.name] * 100).toFixed(1));
    } else if (e.target.name === "rotation") {
      e.target.value = String(rotationOf(region));
    } else if (e.target.name === "startAngle" || e.target.name === "sweepAngle") {
      if (!e.target.checkValidity()) e.target.reportValidity();
      e.target.setCustomValidity("");
      e.target.value = String(+region[e.target.name].toFixed(2));
    } else if (e.target.name === "level") {
      const keepFocus = levelKey;
      levelKey = false;
      const level = Math.round(e.target.valueAsNumber);
      if (Number.isFinite(level) && setLevel(region, level)) {
        if (keepFocus) tbody.querySelector(`tr[data-row="${rowRegions.indexOf(region)}"] input[name="level"]`)?.focus();
      } else {
        const loc = locate(region);
        e.target.value = String(loc ? loc.chain.length : 1);
      }
    }
  });
  // Enter or arrow keys in the level field commit a change; keep focus there afterwards.
  let levelKey = false;

  // Reordering: siblings only (their order is the stacking order on the image).
  const locate = (target) => {
    for (const layer of layers) {
      const chain = [];
      const walk = (list) => {
        for (const r of list) {
          chain.push(r);
          if (r === target) return list;
          const found = walk(r.children);
          if (found) return found;
          chain.pop();
        }
        return null;
      };
      const list = walk(layer.root.children);
      if (list) return { layer, list, chain };
    }
    return null;
  };

  // Re-nest `region` (with its children) to `level`, following the row above it in outline order.
  // The region keeps its place on the image where it fits inside the new parent.
  const setLevel = (region, level) => {
    const loc = locate(region);
    if (!loc) return false;
    const flat = [];
    const walk = (list, chain) => list.forEach((r) => {
      const c = [...chain, r];
      flat.push({ region: r, chain: c });
      walk(r.children, c);
    });
    walk(loc.layer.root.children, []);
    const i = flat.findIndex((f) => f.region === region);
    const prev = flat[i - 1];
    const target = Math.min(Math.max(level, 1), MAX_LEVEL - heightOf(region) + 1);
    if (target === loc.chain.length) return false;

    // Boxes are carried between parents without rotation maths, so a turned ancestor on either side drops the turn.
    const turned = (chain) => chain.some((a) => rotationOf(a));
    // Box in image fractions, then in the new parent's frame.
    let box = { x: region.x, y: region.y, w: region.w, h: region.h };
    for (const a of loc.chain.slice(0, -1).reverse()) {
      box = { x: a.x + box.x * a.w, y: a.y + box.y * a.h, w: box.w * a.w, h: box.h * a.h };
    }
    // Follow the row above as far as it goes; fill any remaining depth with empty wrapper regions.
    const keep = prev ? Math.min(target - 1, prev.chain.length) : 0;
    const gap = target - 1 - keep;
    const newChain = prev ? prev.chain.slice(0, keep) : [];
    const newParent = newChain[newChain.length - 1];
    if (newParent?._annoSource && !region._annoSource) {
      alert("A saved region cannot be nested inside a session-only imported region.");
      return false;
    }
    if (turned(loc.chain.slice(0, -1)) || turned(newChain)) delete region.rotation;
    for (const a of newChain) {
      box = { x: (box.x - a.x) / a.w, y: (box.y - a.y) / a.h, w: box.w / a.w, h: box.h / a.h };
    }
    const w = Math.min(Math.max(box.w, 0.001), 1);
    const h = Math.min(Math.max(box.h, 0.001), 1);
    const placed = { w, h, x: Math.min(Math.max(box.x, 0), 1 - w), y: Math.min(Math.max(box.y, 0), 1 - h) };

    let top = region;
    if (gap > 0) {
      Object.assign(region, { x: 0, y: 0, w: 1, h: 1 });
      for (let k = 0; k < gap; k++) {
        top = { shape: "rect", role: NEW_REGION_ROLE, x: 0, y: 0, w: 1, h: 1, label: "", children: [top] };
        if (region._annoSource) top._annoSource = region._annoSource;
      }
    }
    Object.assign(top, placed);

    loc.list.splice(loc.list.indexOf(region), 1);
    const parent = newChain[newChain.length - 1];
    const siblings = parent ? parent.children : loc.layer.root.children;
    const anchor = prev && prev.chain[keep];
    siblings.splice(anchor ? siblings.indexOf(anchor) + 1 : 0, 0, top);
    loc.layer.save();
    loc.layer.render();
    return true;
  };

  const moveTo = (region, index) => {
    const loc = locate(region);
    if (!loc) return false;
    const from = loc.list.indexOf(region);
    const to = Math.min(Math.max(index, 0), loc.list.length - 1);
    if (from === to) return false;
    loc.list.splice(from, 1);
    loc.list.splice(to, 0, region);
    loc.layer.save();
    loc.layer.render();
    return true;
  };

  // After a move the pressed button may be disabled (region reached an end); use its twin then.
  const refocusMover = (region, act) => {
    const row = tbody.querySelector(`tr[data-row="${rowRegions.indexOf(region)}"]`);
    const same = row?.querySelector(`[data-row-act="${act}"]`);
    const twin = row?.querySelector(`[data-row-act="${act === "move-up" ? "move-down" : "move-up"}"]`);
    (same && !same.disabled ? same : twin)?.focus();
  };

  const refocus = (region, control) => {
    const sel = control.name ? `[name="${control.name}"]` : `[data-row-act="${control.dataset.rowAct}"]`;
    tbody.querySelector(`tr[data-row="${rowRegions.indexOf(region)}"] ${sel}`)?.focus();
  };

  form.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" && e.target.closest?.(".bulk") && e.target.tagName === "INPUT") {
      e.preventDefault();
      return runBulk("apply");
    }
    if (e.target.name === "level" && ["Enter", "ArrowUp", "ArrowDown"].includes(e.key)) levelKey = true;
    const isHandle = e.target.dataset?.rowAct === "reorder";
    if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || !(isHandle || e.altKey)) return;
    const region = regionOfEvent(e);
    const loc = region && locate(region);
    if (!loc) return;
    e.preventDefault();
    moveTo(region, loc.list.indexOf(region) + (e.key === "ArrowUp" ? -1 : 1));
    refocus(region, e.target);
  });

  let dragged = null;
  const clearDrop = () => tbody.querySelectorAll(".drop, .dragging").forEach((t) => t.classList.remove("drop", "dragging"));
  // The sibling of the dragged region that the hovered row belongs to (itself or an ancestor).
  const dropTarget = (e) => {
    const over = regionOfEvent(e);
    const loc = dragged && over && locate(over);
    const sibling = loc && loc.chain.find((r) => r !== dragged && locate(dragged)?.list.includes(r));
    return sibling || null;
  };
  form.addEventListener("dragstart", (e) => {
    if (e.target.dataset?.rowAct !== "reorder") return;
    dragged = regionOfEvent(e);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragged?.label || "region");
    const tr = e.target.closest("tr");
    e.dataTransfer.setDragImage(tr, 0, 0);
    tr.classList.add("dragging");
  });
  form.addEventListener("dragover", (e) => {
    const target = dropTarget(e);
    tbody.querySelectorAll(".drop").forEach((t) => t.classList.remove("drop"));
    if (!target) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    tbody.querySelector(`tr[data-row="${rowRegions.indexOf(target)}"]`)?.classList.add("drop");
  });
  form.addEventListener("drop", (e) => {
    const target = dropTarget(e);
    if (!target) return;
    e.preventDefault();
    const region = dragged;
    dragged = null;
    moveTo(region, locate(target).list.indexOf(target));
  });
  form.addEventListener("dragend", () => {
    dragged = null;
    clearDrop();
  });
  shadow.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.exportAction) return handleExport(shadow, b);
    if (b.dataset.tool) {
      layers.forEach((l) => l.cancelWedge());
      tool = b.dataset.tool;
      shadow.querySelector("[data-wedge-parent-control]").hidden = tool !== "wedge";
      shadow.querySelectorAll("[data-tool]").forEach((t) => t.setAttribute("aria-pressed", String(t === b)));
    } else if (b.dataset.act === "read") setReading(true);
    else if (b.dataset.act === "pick") togglePick();
    else if (b.dataset.view) setView(b.dataset.view);
    else if (b.dataset.act === "undo") undo();
    else if (b.dataset.act === "redo") redo();
    else if (b.dataset.act === "delete") removeSelected();
    else if (b.dataset.act === "container") {
      const region = addContainer(selected && layerOf(selected));
      if (region) focusItem(region, "textarea");
    } else if (b.dataset.act === "hide") toggle();
    else if (b.dataset.act === "close") destroy();
  });
  shadow.querySelector("[data-wedge-parent]").addEventListener("change", (e) => {
    layers.forEach((l) => l.cancelWedge());
    wedgeParent = e.target.value;
  });
  wedgeMessage = (message) => { shadow.querySelector("[data-wedge-status]").textContent = message; };
  document.documentElement.appendChild(host);

  // Move the toolbar by dragging or with arrow keys on the grip; keep it on screen and remember it.
  const POS_KEY = "anno:toolbar-pos";
  const placeHost = (left, top) => {
    // The grip sits at the left edge, so keep that edge on screen.
    const L = Math.min(Math.max(left, 0), Math.max(0, innerWidth - 80));
    const T = Math.min(Math.max(top, 0), innerHeight - 30);
    css(host, { left: `${L}px`, top: `${T}px`, right: "auto" });
  };
  const savePos = () => {
    const r = host.getBoundingClientRect();
    try { localStorage.setItem(POS_KEY, JSON.stringify({ left: r.left, top: r.top })); } catch {}
  };
  const moved = () => host.style.right === "auto";
  try {
    const pos = JSON.parse(localStorage.getItem(POS_KEY));
    if (pos && Number.isFinite(pos.left) && Number.isFinite(pos.top)) placeHost(pos.left, pos.top);
  } catch {}
  // Resizing: the wrap gets an explicit size; the table panel fills what the bar leaves.
  const SIZE_KEY = "anno:toolbar-size";
  const wrap = shadow.querySelector(".wrap");
  const resizeHandle = shadow.querySelector(".resize");
  let size = null;
  // Table views: wide table, narrow cards, compact cards. Auto picks by available width.
  const VIEW_KEY = "anno:toolbar-view";
  const WIDE_MIN = 860;
  let view = "auto";
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    if (["auto", "wide", "narrow", "compact"].includes(saved)) view = saved;
  } catch {}
  const viewButtons = [...shadow.querySelectorAll("[data-view]")];
  const updateView = () => {
    viewButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
    const width = size ? size.w : innerWidth - 24;
    const resolved = view === "auto" ? (width >= WIDE_MIN ? "wide" : "narrow") : view;
    wrap.dataset.view = resolved;
    panel.dataset.view = resolved;
  };
  const setView = (next) => {
    view = next;
    try { localStorage.setItem(VIEW_KEY, view); } catch {}
    updateView();
  };
  const applySize = (w, h) => {
    const r = host.getBoundingClientRect();
    const maxW = innerWidth - 24;
    const maxH = innerHeight - Math.max(r.top, 0) - 8;
    size = { w: Math.round(Math.min(Math.max(w, 300), maxW)), h: Math.round(Math.min(Math.max(h, 110), maxH)) };
    css(wrap, { width: `${size.w}px`, height: active ? `${size.h}px` : "" });
    wrap.classList.add("sized");
    updateView();
  };
  const resetSize = () => {
    size = null;
    css(wrap, { width: "", height: "" });
    wrap.classList.remove("sized");
    updateView();
    try { localStorage.removeItem(SIZE_KEY); } catch {}
  };
  const saveSize = () => {
    try { localStorage.setItem(SIZE_KEY, JSON.stringify(size)); } catch {}
  };
  try {
    const saved = JSON.parse(localStorage.getItem(SIZE_KEY));
    if (saved && Number.isFinite(saved.w) && Number.isFinite(saved.h)) applySize(saved.w, saved.h);
  } catch {}

  updateView();

  const updateEditLabelSize = () => {
    const width = host.getBoundingClientRect().width;
    if (!width || !innerWidth) return;
    editLabelSize = editingFontSize(width, innerWidth);
    layers.forEach((l) => l.layer.style.setProperty("--anno-edit-label-size", `${editLabelSize}px`));
  };
  const toolbarObserver = new ResizeObserver(updateEditLabelSize);
  toolbarObserver.observe(host);
  updateEditLabelSize();

  const onResize = () => {
    const r = host.getBoundingClientRect();
    if (moved()) placeHost(r.left, r.top);
    if (size) applySize(size.w, size.h);
    else updateView();
    updateEditLabelSize();
  };
  addEventListener("resize", onResize);

  let sizing = null;
  resizeHandle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const r = wrap.getBoundingClientRect();
    sizing = { x: e.clientX, y: e.clientY, w: r.width, h: r.height };
    resizeHandle.setPointerCapture(e.pointerId);
  });
  resizeHandle.addEventListener("pointermove", (e) => {
    if (sizing) applySize(sizing.w + e.clientX - sizing.x, sizing.h + e.clientY - sizing.y);
  });
  resizeHandle.addEventListener("pointerup", () => {
    if (!sizing) return;
    sizing = null;
    saveSize();
  });
  resizeHandle.addEventListener("dblclick", resetSize);
  resizeHandle.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); return resetSize(); }
    const step = e.shiftKey ? 40 : 10;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const r = wrap.getBoundingClientRect();
    applySize((size?.w ?? r.width) + d[0], (size?.h ?? r.height) + d[1]);
    saveSize();
  });

  const grip = shadow.querySelector(".grip");
  let grab = null;
  grip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const r = host.getBoundingClientRect();
    grab = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener("pointermove", (e) => {
    if (grab) placeHost(e.clientX - grab.dx, e.clientY - grab.dy);
  });
  grip.addEventListener("pointerup", () => {
    if (!grab) return;
    grab = null;
    savePos();
  });
  grip.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 40 : 10;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const r = host.getBoundingClientRect();
    placeHost(r.left + d[0], r.top + d[1]);
    savePos();
  });

  const onKey = (e) => {
    if (reading) {
      if (e.key === "Escape" && pinned) togglePin(pinned);
      return;
    }
    if (e.key === "Escape" && layers.some((l) => l.cancelWedge())) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const t = e.composedPath()[0];
    const typing = t.isContentEditable || t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && t.type !== "checkbox");
    // In text fields the browser's own undo handles typing, which then flows into the history.
    if (active && !typing && (e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "z" || k === "y") layers.forEach((l) => l.cancelWedge());
      if (k === "z") { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
      if (k === "y") { e.preventDefault(); return redo(); }
    }
    if (!active || t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      if (selected) { e.preventDefault(); removeSelected(); }
    } else if (e.key === "Escape") select(null);
  };
  document.addEventListener("keydown", onKey, true);
  const onWedgeOutside = (e) => {
    const path = e.composedPath();
    layers.forEach((l) => { if (!path.includes(l.layer)) l.cancelWedge(); });
  };
  document.addEventListener("pointerdown", onWedgeOutside, true);

  const toggle = () => {
    layers.forEach((l) => l.cancelWedge());
    active = !active;
    layers.forEach((l) => css(l.layer, { display: active ? "" : "none" }));
    css(panel, { display: active ? "" : "none" });
    css(resizeHandle, { display: active ? "" : "none" });
    if (size) css(wrap, { height: active ? `${size.h}px` : "" });
    syncReaderHide();
  };

  const destroy = () => {
    destroyed = true;
    stopPick();
    toolbarObserver.disconnect();
    layers.forEach((l) => {
      l.cancelWedge();
      l.observer.disconnect();
      l.svgObserver?.disconnect();
      l.fitObserver.disconnect();
      l.layer.remove();
      if (l.restorePosition) l.restorePosition.style.position = "";
    });
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("pointerdown", onWedgeOutside, true);
    removeEventListener("resize", onResize);
    removeEventListener("pagehide", flushOnHide);
    storage.flush();
    focusStyle.remove();
    readerHost.remove();
    host.remove();
    delete window[KEY];
  };

  // ---- Reading mode: a quiet interface for readers (no editing tools) ----
  const readerHost = el("div", { "data-anno-reader": "" }, {
    position: "fixed", left: "12px", bottom: "12px", zIndex: 2147483647, maxWidth: "calc(100vw - 24px)", display: "none",
  });
  const rshadow = readerHost.attachShadow({ mode: "open" });
  rshadow.innerHTML = readerHTML();
  document.documentElement.appendChild(readerHost);
  const rstatus = rshadow.querySelector(".rstatus");
  const rlive = rshadow.querySelector(".sr");
  const rlist = rshadow.querySelector(".rlist");
  const rhide = rshadow.querySelector('[data-r="hide"]');
  const rcontents = rshadow.querySelector('[data-r="contents"]');
  const rpanel = rshadow.querySelector(".reader");
  const rcollapse = rshadow.querySelector('[data-r="collapse"]');
  rshadow.querySelector('[data-r="overlay"]').checked = overlay;
  const COLLAPSE_KEY = "anno:reader-collapsed";
  const setCollapsed = (on, save) => {
    rpanel.toggleAttribute("data-collapsed", on);
    rcollapse.setAttribute("aria-expanded", String(!on));
    rcollapse.textContent = on ? "▸ anno" : "▾ anno";
    if (save) try { localStorage.setItem(COLLAPSE_KEY, on ? "1" : "0"); } catch {}
  };
  // The reading bar starts collapsed to a small pill unless the reader expanded it before.
  let startCollapsed = true;
  try { startCollapsed = localStorage.getItem(COLLAPSE_KEY) !== "0"; } catch {}
  setCollapsed(startCollapsed, false);
  const HINT = "Hover, tap or Tab to a shape to read its annotation.";

  const nameOf = (r) => labelContent(r).text || (isContainer(r) ? `${r.role === "group" ? "" : r.role + " "}container` : `${r.shape} region`);
  // "Illustration › Sun › Sunspot, note, level 3": where the region sits in the nesting.
  const readText = (region) => {
    const chain = locate(region)?.chain || [region];
    const role = region.role && region.role !== "group" ? `, ${region.role}` : "";
    return `${chain.map(nameOf).join(" › ")}${role}, level ${chain.length}`;
  };
  function showStatus(region, announce) {
    const text = readText(region);
    rstatus.textContent = text;
    if (announce) rlive.textContent = text;
  }
  function togglePin(region) {
    pinned = pinned === region ? null : region;
    layers.forEach((l) => l.nodes.forEach((n, r) => n.toggleAttribute("data-anno-pinned", r === pinned)));
  }
  function syncReaderHide() {
    rhide.setAttribute("aria-pressed", String(!active));
    rhide.textContent = active ? "Hide" : "Show";
  }

  const listRegion = new WeakMap();
  const buildReaderList = () => {
    const build = (list) => {
      const ul = el("ul");
      for (const r of list) {
        const li = el("li");
        const b = el("button", { type: "button" });
        b.textContent = nameOf(r);
        if (r.role && r.role !== "group") {
          const small = el("small");
          small.textContent = r.role;
          b.appendChild(small);
        }
        if (cleanTags(r.tags).length) {
          const small = el("small");
          small.textContent = `tags: ${cleanTags(r.tags).join(", ")}`;
          b.appendChild(small);
        }
        listRegion.set(b, r);
        li.appendChild(b);
        if (r._annoSource) {
          const source = el("small");
          source.textContent = `Session source: ${r._annoSource}`;
          li.appendChild(source);
        }
        if (r.children.length) li.appendChild(build(r.children));
        ul.appendChild(li);
      }
      return ul;
    };
    const parts = [];
    layers.forEach((l, i) => {
      if (!l.root.children.length) return;
      if (layers.length > 1) {
        const t = el("div", { class: "rt" });
        t.textContent = `${l.inside ? "Container" : "Image"} ${i + 1}: ${l.name}`;
        parts.push(t);
      }
      parts.push(build(l.root.children));
    });
    if (!parts.length) {
      const none = el("p");
      none.textContent = "No annotations to show on this page.";
      parts.push(none);
    }
    rlist.replaceChildren(...parts);
  };

  // Jump to a region from the contents list: scroll to it, focus it and show its label.
  const goTo = (region) => {
    const layer = layers.find((l) => l.nodes.has(region));
    const node = layer && layer.nodes.get(region);
    if (!node) return;
    if (!active) toggle();
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.scrollIntoView({ block: "center", inline: "center", behavior: calm ? "auto" : "smooth" });
    node.focus({ preventScroll: true });
    if (pinned !== region) togglePin(region);
    showStatus(region, true);
  };

  rshadow.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.exportAction) return handleExport(rshadow, b);
    const region = listRegion.get(b);
    if (region) return goTo(region);
    if (b.dataset.r === "collapse") setCollapsed(!rpanel.hasAttribute("data-collapsed"), true);
    else if (b.dataset.r === "contents") {
      const open = rlist.hidden;
      rlist.hidden = !open;
      b.setAttribute("aria-expanded", String(open));
    } else if (b.dataset.r === "hide") toggle();
    else if (b.dataset.r === "edit") setReading(false);
    else if (b.dataset.r === "close") destroy();
  });
  rshadow.addEventListener("change", (e) => {
    if (e.target.dataset?.r !== "overlay") return;
    overlay = e.target.checked;
    try { localStorage.setItem(OVERLAY_KEY, overlay ? "1" : "0"); } catch {}
    applyMode();
    layers.forEach((l) => l.render());
  });
  rshadow.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape" && !rlist.hidden) {
      rlist.hidden = true;
      rcontents.setAttribute("aria-expanded", "false");
      rcontents.focus();
    }
  });
  for (const selector of ["[data-export-format]", "[data-copy-format]"]) {
    const editSelect = shadow.querySelector(selector);
    const readSelect = rshadow.querySelector(selector);
    editSelect.addEventListener("change", () => { readSelect.value = editSelect.value; });
    readSelect.addEventListener("change", () => { editSelect.value = readSelect.value; });
  }

  // Switch the page between the editing tools and the reading interface.
  const applyMode = () => {
    css(host, { display: reading ? "none" : "" });
    css(readerHost, { display: reading ? "" : "none" });
    layers.forEach((l) => {
      css(l.layer, { pointerEvents: reading ? "none" : "auto", touchAction: reading ? "auto" : "none" });
      l.layer.toggleAttribute("data-anno-reading", reading);
      l.layer.toggleAttribute("data-anno-plain", reading && !overlay);
      l.applyRole();
    });
    if (reading) {
      rstatus.textContent = HINT;
      buildReaderList();
    }
    syncReaderHide();
  };
  const setReading = (on) => {
    if (on === reading) return;
    layers.forEach((l) => l.cancelWedge());
    reading = on;
    selected = null;
    pinned = null;
    stopPick();
    applyMode();
    layers.forEach((l) => l.render());
  };

  // ---- Attaching to any container ----
  const readPicked = () => {
    try {
      const list = storage.get("containers", "");
      return Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
    } catch {
      return [];
    }
  };
  const writePicked = () => {
    storage.set("containers", "", layers.filter((l) => l.picked).map((l) => cssPath(l.img)));
  };

  // Layers changed: the saved history no longer lines up, so start it afresh.
  const layersChanged = () => {
    history.entries = [];
    history.index = -1;
    onChange();
    record(true);
  };

  const attach = (node, picked) => {
    if (layers.some((l) => l.img === node)) return null;
    const layer = createLayer(node, identFor(node));
    layer.picked = picked;
    layers.push(layer);
    return layer;
  };

  let importing = false;
  const importPanels = [shadow, rshadow];
  const importStatus = (message) => importPanels.forEach((root) => {
    root.querySelector("[data-import-status]").textContent = message;
  });
  const showImportSources = () => importPanels.forEach((root) => {
    const container = root.querySelector("[data-import-sources]");
    container.replaceChildren();
    if (!sessionSources.size) return;
    const title = el("strong");
    title.textContent = "Session sources:";
    const list = el("ul");
    sessionSources.forEach((source) => {
      const item = el("li");
      item.textContent = source;
      list.appendChild(item);
    });
    container.append(title, list);
  });

  let pendingImport = null;
  const showPending = () => importPanels.forEach((root) => {
    const box = root.querySelector("[data-import-reassign]");
    box.hidden = !pendingImport;
    if (pendingImport) root.querySelector("[data-import-pending]").textContent =
      `Unmatched: ${pendingImport.entries[0].src} (${pendingImport.entries.length} remaining)`;
  });
  const applyEntries = (source, matches) => {
    sessionSources.add(source);
    let addedLayer = false;
    for (const { node, regions, role } of matches) {
      let layer = layers.find((item) => item.img === node);
      if (!layer) { layer = attach(node, false); addedLayer = true; }
      if (role && !layer.role && ROLES.includes(role)) { layer.role = role; layer.applyRole(); }
      layer.root.children.push(...regions.map((region) => sessionRegion(normalize(region), source)));
      layer.render();
    }
    stopPick();
    if (addedLayer) layersChanged();
    else record();
    applyMode();
    showImportSources();
  };
  const reassignPending = () => {
    if (!pendingImport) return;
    const { source, entries } = pendingImport;
    stopPick();
    importStatus(`Choose the element for ${entries[0].src}. Tap it, then confirm (Enter).`);
    startPick((node) => {
      const [entry, ...rest] = pendingImport.entries;
      applyEntries(source, [{ node, regions: entry.regions, role: entry.role }]);
      pendingImport = rest.length ? { source, entries: rest } : null;
      showPending();
      importStatus(pendingImport ? `Reassigned ${entry.src}. ${rest.length} target(s) still unmatched.` : `Reassigned ${entry.src}. All targets placed.`);
    });
  };
  const skipPending = () => {
    if (!pendingImport) return;
    const [entry, ...rest] = pendingImport.entries;
    pendingImport = rest.length ? { source: pendingImport.source, entries: rest } : null;
    showPending();
    importStatus(`Skipped ${entry.src}.`);
  };

  let pastedImportCount = 0;
  const importAnnotations = async (input, pasted) => {
    if (importing) return;
    importing = true;
    importPanels.forEach((root) => {
      root.querySelector("[data-import-load]").disabled = true;
      root.querySelector("[data-import-paste]").disabled = true;
    });
    try {
      if (pendingImport) throw new Error("Reassign or skip the unmatched targets before loading another annotation.");
      if (!input.trim()) throw new Error(pasted ? "Paste anno JSON." : "Enter an annotation JSON URL.");
      importStatus("Loading annotations…");
      let source, data;
      if (pasted) {
        data = validateAnnoData(JSON.parse(input));
        source = `Pasted JSON ${++pastedImportCount}`;
      } else {
        source = new URL(input.trim(), document.baseURI).href;
        if (sessionSources.has(source)) throw new Error("This URL has already been loaded in this session.");
        data = await loadPublished(null, source, null);
      }
      if (destroyed) return;
      const replaced = [...document.querySelectorAll(replacedSelector)].filter((node) =>
        !node.closest("[data-anno-layer], [data-anno-toolbar], [data-anno-reader]"));
      const targets = new Map(replaced.map((node) => [identFor(node).id, node]));
      const matches = [], missing = [];
      for (const entry of data.images) {
        let node = targets.get(entry.src);
        if (!node) {
          try { node = entryNode(entry); } catch { node = null; }
        }
        if (node) matches.push({ node, regions: entry.regions, role: entry.role });
        else missing.push(entry);
      }
      const names = missing.map((entry) => entry.src).join(", ");
      pendingImport = missing.length ? { source, entries: missing } : null;
      showPending();
      if (!matches.length) {
        throw new Error(`No targets from this annotation match the page. Missing: ${names}. Page layouts differ between desktop and mobile sites; use "Reassign to element…" to choose where it belongs.`);
      }
      applyEntries(source, matches);
      importStatus(`Loaded ${matches.length} target(s). Imports and their edits last only for this session.${missing.length ? ` Unmatched targets: ${names}` : ""}`);
    } catch (error) {
      console.error("anno: could not import annotations:", error);
      importStatus(`Could not load annotations: ${error.message}`);
    } finally {
      importing = false;
      importPanels.forEach((root) => {
        root.querySelector("[data-import-load]").disabled = false;
        root.querySelector("[data-import-paste]").disabled = false;
      });
    }
  };
  importPanels.forEach((root) => {
    root.querySelector("[data-import-load]").addEventListener("click", () =>
      importAnnotations(root.querySelector("[data-import-url]").value, false));
    root.querySelector("[data-import-paste]").addEventListener("click", () =>
      importAnnotations(root.querySelector("[data-import-text]").value, true));
    root.querySelector("[data-import-pick]").addEventListener("click", reassignPending);
    root.querySelector("[data-import-skip]").addEventListener("click", skipPending);
  });

  const detachLayer = (l) => {
    detached.push({ node: l.img, picked: l.picked, name: l.name, regions: JSON.stringify(l.root.children) });
    l.observer.disconnect();
    l.svgObserver?.disconnect();
    l.shapeObserver?.disconnect();
    l.fitObserver.disconnect();
    l.layer.remove();
    if (l.restorePosition) l.restorePosition.style.position = "";
    layers.splice(layers.indexOf(l), 1);
    if (selected && !layers.some((x) => x.nodes.has(selected))) selected = null;
    writePicked();
    layersChanged();
  };

  const undoDetach = () => {
    const d = detached.pop();
    if (!d) return false;
    if (!d.node.isConnected || layers.some((l) => l.img === d.node)) return undoDetach();
    const layer = attach(d.node, d.picked);
    layer.root.children = JSON.parse(d.regions).map(normalize);
    layer.save();
    layer.render();
    writePicked();
    layersChanged();
    return true;
  };

  let pick = null;
  const stopPick = () => {
    if (!pick) return;
    for (const [type, fn] of pick.listeners) removeEventListener(type, fn, true);
    pick.box.remove();
    pick = null;
    shadow.querySelector('[data-act="pick"]')?.setAttribute("aria-pressed", "false");
  };

  const startPick = (onPick) => {
    if (pick) return;
    const box = el("div", { "data-anno-pick": "" }, {
      position: "fixed", zIndex: 2147483646, pointerEvents: "none", boxSizing: "border-box",
      border: "2px dashed #2a9d8f", background: "rgba(42,157,143,.15)", display: "none",
    });
    const tip = el("div", {}, {
      position: "absolute", left: "0", top: "0", transform: "translateY(-100%)", whiteSpace: "nowrap",
      font: "12px/1.4 system-ui, sans-serif", color: "#fff", background: "#2a9d8f", padding: "2px 6px", borderRadius: "3px",
    });
    box.appendChild(tip);
    document.documentElement.appendChild(box);
    pick = { box, tip, chain: [], listeners: [] };
    shadow.querySelector('[data-act="pick"]')?.setAttribute("aria-pressed", "true");

    const current = () => pick.chain[pick.chain.length - 1];
    const draw = (note) => {
      const node = current();
      if (!node) { box.style.display = "none"; return; }
      const r = node.getBoundingClientRect();
      css(box, { display: "block", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      const exists = layers.some((l) => l.img === node);
      tip.textContent = `${note || (exists ? "Already has an overlay: " : "")}${describeEl(node)}  ${Math.round(r.width)}×${Math.round(r.height)}  ·  click or Enter to attach · ↑ parent · ↓ child · Esc cancels`;
      // Keep the hint on screen even when the element starts above or left of the viewport.
      css(tip, {
        top: r.top < 28 ? `${Math.max(0, -r.top) + 2}px` : "0",
        left: `${Math.max(0, -r.left) + 2}px`,
        transform: r.top < 28 ? "none" : "translateY(-100%)",
        maxWidth: "calc(100vw - 12px)",
        whiteSpace: "normal",
      });
    };
    const owned = (n) => n.closest("[data-anno-layer], [data-anno-toolbar], [data-anno-reader], [data-anno-pick]");
    const under = (e) => document.elementsFromPoint(e.clientX, e.clientY).find((n) => n !== document.documentElement && !owned(n)) || null;

    const on = (type, fn) => {
      pick.listeners.push([type, fn]);
      addEventListener(type, fn, true);
    };
    const swallow = (e) => {
      // Events from inside the toolbar's shadow roots must pass, or screen-reader taps never reach the buttons.
      if (e.composedPath().some((n) => n instanceof Element && owned(n))) return false;
      e.preventDefault();
      e.stopImmediatePropagation();
      return true;
    };
    on("mousemove", (e) => {
      const node = under(e);
      if (node && node !== current()) { pick.chain = [node]; draw(); }
    });
    for (const type of ["pointerdown", "mousedown", "mouseup", "pointerup"]) on(type, swallow);
    on("click", (e) => {
      if (!swallow(e)) return;
      confirmPick();
    });
    on("scroll", () => draw());
    on("resize", () => draw());
    on("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); return stopPick(); }
      if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); return confirmPick(); }
      const up = e.key === "ArrowUp" || e.key === "[";
      const down = e.key === "ArrowDown" || e.key === "]";
      if (!up && !down) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (up) {
        const parent = current()?.parentElement;
        if (parent && parent !== document.documentElement) pick.chain.push(parent);
      } else if (pick.chain.length > 1) pick.chain.pop();
      draw();
    });

    const confirmPick = () => {
      const node = current();
      if (!node) return;
      if (!onPick && layers.some((l) => l.img === node)) return draw();
      stopPick();
      if (onPick) return onPick(node);
      const layer = attach(node, true);
      writePicked();
      layersChanged();
      layer?.layer.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    };
    draw("Hover an element. ");
  };
  const togglePick = () => (pick ? stopPick() : startPick());

  // Attach only explicit targets: markup, published annotations, or previous picks.
  document.querySelectorAll("[data-anno], [data-anno-regions]").forEach((n) => {
    if (!n.closest("[data-anno-layer], [data-anno-toolbar], [data-anno-reader]")) attach(n, false);
  });
  document.querySelectorAll(replacedSelector).forEach((n) => {
    if (n.closest("[data-anno-layer], [data-anno-toolbar], [data-anno-reader]") || layers.some((l) => l.img === n)) return;
    const regions = publishedRegions(identFor(n), n);
    if (Array.isArray(regions) && regions.length) attach(n, false);
  });
  for (const selector of readPicked()) {
    try {
      const node = document.querySelector(selector);
      if (node && !node.closest("[data-anno-layer], [data-anno-toolbar]") && !layers.some((l) => l.img === node)) attach(node, true);
    } catch {}
  }
  // Containers named in published annotations ("container:<css path>") are attached too.
  for (const entry of publishedImages) {
    if (!entry || typeof entry.src !== "string") continue;
    const node = entryNode(entry);
    if (node && !layers.some((l) => l.img === node)) attach(node, false);
  }
  onChange();
  if (loadHistory()) updateHistoryUI();
  else record(true);
  applyMode();
  if (!layers.length && !reading) startPick();
  // Forget everything saved for this page: regions, history and picked containers.
  const forgetPage = async () => {
    await storage.clearPage();
  };

  window[KEY] = {
    toggle, destroy, export: exportAll, forgetPage, storage: storage.mode,
    setMode: (mode) => setReading(mode === "read"),
    get mode() { return reading ? "read" : "edit"; },
  };
})();
