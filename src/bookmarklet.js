// anno: a semantic annotation layer over images, comics, and visualizations.
// Selected elements get an overlay layer. Nested
// rectangular and elliptical regions are drawn on the layer and labelled.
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
  let destroyed = false;

  // Visible keyboard focus for regions (they sit in the page, outside the toolbar's shadow root).
  const focusStyle = document.createElement("style");
  focusStyle.textContent =
    "[data-anno-region]:focus{outline:none}" +
    "[data-anno-region]:focus-visible{outline:3px solid #fff;outline-offset:-3px;box-shadow:0 0 0 2px #000}" +
    // Reading mode: labels appear on hover, keyboard focus or tap (pin); the shape is lightly highlighted.
    "[data-anno-reading] [data-anno-region]:hover>[data-anno-label]:not([data-empty])," +
    "[data-anno-reading] [data-anno-region]:focus-within>[data-anno-label]:not([data-empty])," +
    "[data-anno-reading] [data-anno-pinned]>[data-anno-label]:not([data-empty]){display:block!important;opacity:1!important}" +
    "[data-anno-reading] [data-anno-region]:hover>[data-anno-shape]," +
    "[data-anno-reading] [data-anno-region]:focus>[data-anno-shape]," +
    "[data-anno-reading] [data-anno-pinned]>[data-anno-shape]{background:rgba(255,255,255,.22)!important}" +
    // Forced-colors / high-contrast modes drop box-shadows, so draw outlines instead.
    "@media (forced-colors:active){[data-anno-shape]{box-shadow:none!important;outline:2px solid CanvasText;outline-offset:-2px}}";
  document.head.appendChild(focusStyle);

  const MIN_PX = 8;
  const MAX_LEVEL = 6;
  const NEW_REGION_ROLE = "presentation";
  const editingFontSize = (toolbarWidth, viewportWidth) => 12 * Math.min(2, Math.max(1, viewportWidth / (2 * toolbarWidth)));
  const COLORS = ["#e63946", "#2a9d8f", "#f4a261", "#457b9d", "#8e44ad", "#d4a017"];
  // Everything is stored per page (URL without the #fragment), and per element within the page.
  const pageKey = location.href.split("#")[0];
  const storeKey = (id) => `anno:${pageKey}|${id}`;
  const historyKey = `anno:history:${pageKey}`;

  // ---- Storage: IndexedDB, one record per page+container (regions), plus per-page history and
  // picked containers. Older versions used localStorage, which is read once and migrated.
  // If IndexedDB is unavailable, everything falls back to localStorage. ----
  const storage = (() => {
    const DB = "anno", STORE = "records";
    const cache = new Map();      // "kind|id" -> data
    const pending = new Map();    // "kind|id" -> record waiting to be written
    let db = null;
    let timer = 0;
    let frozen = false;
    const recordKey = (kind, id) => `${pageKey}|${kind}|${id}`;
    const clone = (v) => JSON.parse(JSON.stringify(v));

    const open = () => new Promise((resolve) => {
      let settled = false;
      const done = (v) => { if (!settled) { settled = true; resolve(v); } };
      try {
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => {
          const store = req.result.createObjectStore(STORE, { keyPath: "key" });
          store.createIndex("page", "page");
        };
        req.onsuccess = () => done(req.result);
        req.onerror = () => done(null);
        req.onblocked = () => done(null);
        setTimeout(() => done(null), 2000);
      } catch {
        done(null);
      }
    });

    const init = async () => {
      db = await open();
      if (!db) return;
      try {
        const rows = await new Promise((resolve, reject) => {
          const req = db.transaction(STORE).objectStore(STORE).index("page").getAll(IDBKeyRange.only(pageKey));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        for (const row of rows) cache.set(`${row.kind}|${row.id}`, row.data);
      } catch {
        db = null;
      }
    };

    const flush = () => {
      clearTimeout(timer);
      timer = 0;
      if (!db || !pending.size || frozen) return;
      const rows = [...pending.values()];
      pending.clear();
      try {
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        rows.forEach((row) => store.put(row));
      } catch {}
    };

    const legacyRead = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };

    return {
      init,
      flush,
      get mode() { return db ? "indexeddb" : "localstorage"; },
      // `legacy` lists old localStorage keys to migrate from when there is no saved record yet.
      get(kind, id, legacy = []) {
        const key = `${kind}|${id}`;
        if (cache.has(key)) return clone(cache.get(key));
        for (const old of legacy) {
          const value = legacyRead(old);
          if (value !== null && value !== undefined) {
            if (db) {
              this.set(kind, id, value);
              try { localStorage.removeItem(old); } catch {}
            }
            return clone(value);
          }
        }
        return null;
      },
      // Returns false only when a localStorage fallback write failed (out of space).
      set(kind, id, data, legacyKey) {
        if (frozen) return true;
        const key = `${kind}|${id}`;
        const value = clone(data);
        cache.set(key, value);
        if (!db) {
          try { localStorage.setItem(legacyKey, JSON.stringify(value)); return true; } catch { return false; }
        }
        pending.set(key, { key: recordKey(kind, id), page: pageKey, kind, id, data: value, updated: Date.now() });
        clearTimeout(timer);
        timer = setTimeout(flush, 150);
        return true;
      },
      // Forget everything saved for this page (used to reset an example).
      async clearPage(legacyKeys = []) {
        frozen = true;
        clearTimeout(timer);
        pending.clear();
        cache.clear();
        legacyKeys.forEach((k) => { try { localStorage.removeItem(k); } catch {} });
        if (!db) return;
        await new Promise((resolve) => {
          const tx = db.transaction(STORE, "readwrite");
          const req = tx.objectStore(STORE).index("page").openCursor(IDBKeyRange.only(pageKey));
          req.onsuccess = () => {
            const cursor = req.result;
            if (cursor) { cursor.delete(); cursor.continue(); }
          };
          tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
        });
      },
    };
  })();
  await storage.init();
  const loadPublished = async (globalData, dataURL, dataId) => {
    if (dataURL !== null && dataId !== null) throw new Error("Use either data-anno-src or data-anno-json, not both.");
    let data = globalData;
    if (!data && dataId !== null) {
      const node = document.getElementById(dataId);
      if (!node || node.tagName !== "SCRIPT" || node.getAttribute("type")?.trim().toLowerCase() !== "application/json") {
        throw new Error(`data-anno-json must reference an existing <script type="application/json"> by ID: ${dataId}`);
      }
      data = JSON.parse(node.textContent);
    } else if (!data && dataURL !== null) {
      const response = await fetch(new URL(dataURL, document.baseURI), { credentials: "omit" });
      if (!response.ok) throw new Error(`Annotation request failed (HTTP ${response.status}).`);
      data = await response.json();
    }
    if ((data === null || data === undefined) && dataURL === null && dataId === null) return null;
    const validRegions = (regions) => Array.isArray(regions) && regions.every((region) =>
      region && typeof region === "object" && !Array.isArray(region) &&
      (region.children === undefined || validRegions(region.children)));
    if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.images) ||
        !data.images.every((entry) => entry && typeof entry.src === "string" && validRegions(entry.regions) &&
          (entry.selectors === undefined || (Array.isArray(entry.selectors) && entry.selectors.every((c) => typeof c === "string"))))) {
      throw new Error("Expected anno JSON with an images array containing src and regions; other export formats are not supported.");
    }
    return data;
  };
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
  const publishedRegions = (ident, node) => {
    const entry = publishedImages.find((i) => i && i.src === ident.id) ||
      (node && publishedImages.find((i) => i && entryNode(i) === node));
    return entry ? entry.regions : null;
  };
  const flushOnHide = () => storage.flush();
  addEventListener("pagehide", flushOnHide);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") storage.flush(); });

  // Repeated sources are numbered in document order, independently of selection order.
  const replacedSelector = "img,svg,canvas,video,iframe,object,embed,input,textarea,select,table,thead,tbody,tfoot,tr,colgroup";
  const idBase = (node) => node.currentSrc || node.src || (node.id ? `#${node.id}` : node.tagName.toLowerCase());
  const stableId = (node) => {
    const base = idBase(node);
    const candidates = [...document.querySelectorAll(replacedSelector)].filter((n) =>
      !n.closest("[data-anno-layer], [data-anno-toolbar], [data-anno-reader]") && idBase(n) === base);
    const n = candidates.indexOf(node);
    if (n < 0) throw new Error("Cannot identify a detached annotation target.");
    return { id: n ? `${base}~${n}` : base, legacy: node.currentSrc || node.src || node.id || "element" };
  };

  let tool = "rect";
  let active = true;
  let selected = null;
  let editLabelSize = 12;
  const layers = [];
  let onChange = () => {};
  let onSaved = () => {};

  const css = (node, styles) => Object.assign(node.style, styles);
  const el = (tag, attrs = {}, styles = {}) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    css(node, styles);
    return node;
  };

  // Region model: { shape, x, y, w, h, label, children } with fractions (0..1)
  // of the parent region (or of the image for top-level regions).
  const insideRegion = (r, px, py) => {
    if (r.shape === "circle") {
      const dx = (px - (r.x + r.w / 2)) / (r.w / 2);
      const dy = (py - (r.y + r.h / 2)) / (r.h / 2);
      return dx * dx + dy * dy <= 1;
    }
    return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
  };

  // ARIA roles offered for a region.
  const ROLE_GROUPS = [
    ["General", ["group", "presentation", "img", "figure", "caption", "note"]],
    ["Landmarks", ["banner", "complementary", "contentinfo", "form", "main", "navigation", "region", "search"]],
    ["Document structure", [
      "article", "document", "heading", "paragraph", "blockquote", "code", "math", "time",
      "term", "definition", "emphasis", "strong", "subscript", "superscript", "deletion", "insertion",
      "separator", "list", "listitem", "feed",
    ]],
    ["Table structure", ["table", "rowgroup", "row", "columnheader", "rowheader", "cell"]],
    ["Other", ["status", "tooltip"]],
  ];
  const ROLES = ROLE_GROUPS.flatMap(([, roles]) => roles);
  const fillRoleSelect = (select, value) => {
    for (const [name, roles] of ROLE_GROUPS) {
      const optgroup = el("optgroup", { label: name });
      for (const v of roles) {
        const o = el("option", { value: v });
        o.textContent = v;
        o.selected = value === v;
        optgroup.appendChild(o);
      }
      select.appendChild(optgroup);
    }
  };
  const roleOptions = () =>
    ROLE_GROUPS.map(([name, roles]) =>
      `<optgroup label="${name}">${roles.map((r) => `<option value="${r}">${r}</option>`).join("")}</optgroup>`).join("");

  const normalize = (r) => {
    const num = (v, d) => (Number.isFinite(+v) ? Math.min(1, Math.max(0, +v)) : d);
    return {
      shape: r.shape === "circle" ? "circle" : "rect",
      role: ROLES.includes(r.role) ? r.role : "group",
      x: num(r.x, 0), y: num(r.y, 0), w: Math.max(num(r.w, 1), 0.001), h: Math.max(num(r.h, 1), 0.001),
      label: typeof r.label === "string" ? r.label : "",
      tags: cleanTags(r.tags),
      children: Array.isArray(r.children) ? r.children.map(normalize) : [],
      ...(sessionSources.has(r._annoSource) ? { _annoSource: r._annoSource } : {}),
    };
  };

  const sessionSources = new Set();
  const sessionRegion = (region, source) => {
    region._annoSource = source;
    region.children.forEach((child) => sessionRegion(child, source));
    return region;
  };
  const persistentRegions = (regions) => regions
    .filter((region) => !region._annoSource)
    .map((region) => ({ ...region, children: persistentRegions(region.children) }));

  // The current region is flagged with aria-current, on its table row and on the image.
  const markCurrent = (node, on) => {
    if (on) node.setAttribute("aria-current", "true");
    else node.removeAttribute("aria-current");
  };

  const pct = (n) => `${(n * 100).toFixed(3)}%`;
  const depthColor = (depth) => COLORS[depth % COLORS.length];

  // Elements that cannot hold child elements get their overlay appended to a container instead.
  const NO_CHILDREN = /^(img|svg|canvas|video|iframe|object|embed|input|textarea|select|table|thead|tbody|tfoot|tr|colgroup)$/i;
  const isReplaced = (node) => NO_CHILDREN.test(node.tagName);

  // A short readable name: aria-label, alt, #id, or tag.class.
  const describeEl = (node) => {
    const tag = node.tagName.toLowerCase();
    const first = typeof node.className === "string" ? node.className.trim().split(/\s+/)[0] : "";
    return node.getAttribute("aria-label") || node.getAttribute("alt") || (node.id ? `${tag}#${node.id}` : first ? `${tag}.${first}` : tag);
  };

  // A CSS selector that finds this element again on a later visit.
  const cssPath = (node) => {
    const parts = [];
    for (let n = node; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement) {
      if (n.id && document.querySelectorAll(`#${CSS.escape(n.id)}`).length === 1) {
        parts.unshift(`#${CSS.escape(n.id)}`);
        break;
      }
      if (n === document.body) { parts.unshift("body"); break; }
      const same = [...n.parentElement.children].filter((c) => c.tagName === n.tagName);
      const tag = n.tagName.toLowerCase();
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(n) + 1})` : tag);
    }
    return parts.join(" > ");
  };

  // Container targets are exported with several selectors, most specific first, so a page whose
  // markup differs (another device or layout) can still match one of them.
  const selectorsFor = (node) => {
    const unique = (sel) => {
      try { const found = document.querySelectorAll(sel); return found.length === 1 && found[0] === node; } catch { return false; }
    };
    const tag = node.tagName.toLowerCase();
    const classes = [...node.classList].filter((c) => !/^\d|\d{3,}/.test(c)).map((c) => `.${CSS.escape(c)}`);
    const attrs = ["role", "aria-label", "name", "itemprop", "data-testid", "data-id"]
      .filter((a) => node.getAttribute(a)).map((a) => `[${a}="${CSS.escape(node.getAttribute(a))}"]`);
    let anchor = null;
    for (let a = node.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      if (a.id && document.querySelectorAll(`#${CSS.escape(a.id)}`).length === 1) { anchor = `#${CSS.escape(a.id)}`; break; }
    }
    const candidates = [
      node.id && `#${CSS.escape(node.id)}`,
      ...attrs.map((a) => `${tag}${a}`),
      ...attrs,
      classes.length && `${tag}${classes.join("")}`,
      classes.length && classes.join(""),
      ...classes.map((c) => `${tag}${c}`),
      ...classes,
      anchor && classes.length && `${anchor} ${tag}${classes.join("")}`,
      anchor && `${anchor} > ${tag}`,
      cssPath(node),
    ];
    return [...new Set(candidates.filter(Boolean))].filter(unique).slice(0, 8);
  };
  const candidateNode = (candidate) => {
    const sel = candidate.startsWith("container:") ? candidate.slice(10) : candidate;
    try {
      const n = document.querySelector(sel);
      return n && !n.closest("[data-anno-layer], [data-anno-toolbar], [data-anno-reader]") ? n : null;
    } catch { return null; }
  };
  // An entry's selectors are tried in order after its src; the first that matches wins.
  const entryNode = (entry) => {
    const alternates = Array.isArray(entry.selectors) ? entry.selectors.filter((c) => typeof c === "string") : [];
    const list = entry.src.startsWith("container:") ? [entry.src, ...alternates] : alternates;
    for (const candidate of list) {
      const n = candidateNode(candidate);
      if (n) return n;
    }
    return null;
  };

  // Saved id for a target: images, SVGs, canvases and videos use their source/id; any other
  // container is identified by where it sits in the page.
  const identFor = (node) => {
    if (isReplaced(node)) return stableId(node);
    const id = `container:${cssPath(node)}`;
    return { id, legacy: id };
  };

  // Nearest non-inline ancestor so the absolutely positioned layer has a real box.
  const containerFor = (img) => {
    let p = img.parentElement;
    while (p && p !== document.body && getComputedStyle(p).display === "inline") {
      p = p.parentElement;
    }
    return p || document.body;
  };

  // SVG artwork can be letterboxed or cropped within its viewport by preserveAspectRatio.
  const annotationBox = (img) => {
    const viewport = img.getBoundingClientRect();
    const viewportBox = () => ({ left: viewport.left, top: viewport.top, width: viewport.width, height: viewport.height, clip: "" });
    if (img.tagName.toLowerCase() !== "svg" || !img.hasAttribute("viewBox")) return viewportBox();
    const box = img.viewBox.baseVal;
    const matrix = img.getScreenCTM();
    if (!matrix || !box.width || !box.height || matrix.b || matrix.c || matrix.a <= 0 || matrix.d <= 0) {
      return viewportBox();
    }
    const left = matrix.e + box.x * matrix.a, top = matrix.f + box.y * matrix.d;
    const width = box.width * matrix.a, height = box.height * matrix.d;
    const inset = (distance, size) => `${Math.max(0, Math.min(100, 100 * distance / size))}%`;
    const clip = `inset(${inset(viewport.top - top, height)} ${inset(left + width - viewport.right, width)} ${inset(top + height - viewport.bottom, height)} ${inset(viewport.left - left, width)})`;
    return { left, top, width, height, clip };
  };

  const createLayer = (img, ident) => {
    // A container hosts its own overlay and covers all of its content (including scrolled content);
    // an image-like element gets an overlay on top of it, hosted by its parent.
    const inside = !isReplaced(img);
    const parent = inside ? img : containerFor(img);
    const restorePosition = getComputedStyle(parent).position === "static" ? parent : null;
    if (restorePosition) restorePosition.style.position = "relative";

    const src = ident.id;
    const root = { children: [] };
    const layerLabel = `Annotations for ${inside ? describeEl(img) : img.alt || img.getAttribute("aria-label") || src}`;
    const layer = el(
      "div",
      // In reading mode the layer is a plain wrapper: no role and no name, so only the regions are announced.
      reading ? { "data-anno-layer": "" } : { "data-anno-layer": "", role: "group", "aria-label": layerLabel },
      { position: "absolute", zIndex: 2147483000, pointerEvents: "auto", touchAction: "none" },
    );
    layer.style.setProperty("--anno-edit-label-size", `${editLabelSize}px`);
    parent.appendChild(layer);

    const nodeRegion = new WeakMap();
    const state = { img, inside, layerLabel, name: inside ? describeEl(img) : img.alt || img.getAttribute("aria-label") || src, tag: img.tagName.toLowerCase(), picked: false, parent, layer, root, src, restorePosition, nodes: new Map(), nodeRegion, persist: img.getAttribute("data-anno-persist") !== "false" };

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
        const pr = host.getBoundingClientRect();
        const nr = node.getBoundingClientRect();
        if (!pr.width || !pr.height) return;
        const w = Math.min(Math.max(nr.width / pr.width, 0.001), 1 - region.x);
        const h = Math.min(Math.max(nr.height / pr.height, 0.001), 1 - region.y);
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
        // A labelled terminal (leaf) region carries its label as real text content, not an aria-label.
        const textLeaf = !!region.label && !region.children.length;
        const node = el(
          "div",
          {
            "data-anno-region": region.shape,
            "data-anno-level": depth + 1,
            role: region.role || "group",
            ...(textLeaf ? {} : { "aria-label": region.label || `${region.shape} region` }),
            tabindex: "0",
          },
          {
            position: "absolute",
            left: pct(region.x),
            top: pct(region.y),
            width: pct(region.w),
            height: pct(region.h),
            boxSizing: "border-box",
            pointerEvents: reading || isCurrent ? "auto" : "none",
            // The current region is resizable with CSS `resize`; its size is read back into the model.
            ...(isCurrent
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
          boxShadow: `inset 0 0 0 2px ${color}`,
          borderRadius: region.shape === "circle" ? "50%" : "2px",
          background: isCurrent ? `${color}33` : "transparent",
          pointerEvents: "none",
        }));
        if (isCurrent) {
          const handle = el("div", { "data-anno-handle": "", "aria-hidden": "true", title: "Drag to move (or drag its edge, or Alt-drag anywhere)" }, {
            position: "absolute", right: "3px", top: "3px", width: "18px", height: "18px", boxSizing: "border-box",
            font: "12px/18px system-ui, sans-serif", textAlign: "center", color: "#fff", background: color,
            borderRadius: "3px", cursor: "move", pointerEvents: "auto", userSelect: "none", touchAction: "none",
          });
          handle.textContent = "✥";
          node.appendChild(handle);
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
            left: reading || isCurrent ? "0" : "50%",
            top: "0",
            transform: reading || isCurrent ? "none" : "translate(-50%, -100%)",
            maxWidth: reading || isCurrent ? "100%" : "240px",
            boxSizing: "border-box",
            padding: "1px 6px",
            font: reading ? "12px/1.4 system-ui, sans-serif" : "var(--anno-edit-label-size, 12px)/1.4 system-ui, sans-serif",
            color: "#fff",
            background: color,
            borderRadius: "3px",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            pointerEvents: "none",
            display: region.label ? "block" : "none",
            ...(reading ? { maxHeight: "100%", overflow: "hidden" } : {}),
          },
        );
        label.textContent = region.label || "";
        if (!region.label) label.setAttribute("data-empty", "");
        // Reading mode: hide the chip from view until hover, focus or tap reveals it. A text leaf keeps it
        // in the accessibility tree (transparent, not display:none); other regions are named by aria-label.
        if (reading) {
          if (textLeaf) css(label, { opacity: "0" });
          else {
            label.setAttribute("aria-hidden", "true");
            css(label, { display: "none" });
          }
        }
        node.appendChild(label);
        host.appendChild(node);
        state.nodes.set(region, node);
        nodeRegion.set(node, region);
        if (isCurrent) watchResize(region, node, host);
        region.children.forEach((c) => walk(c, node, depth + 1));
      };
      root.children.forEach((r) => walk(r, layer, 0));
      onChange();
    };
    state.render = render;

    const persist = img.getAttribute("data-anno-persist") !== "false";
    state.save = () => {
      onSaved();
      if (!persist) return;
      storage.set("regions", src, persistentRegions(root.children), storeKey(src));
    };

    // Regions come from saved data, else from the element's data-anno-regions JSON.
    const load = (json) => {
      try {
        const list = JSON.parse(json);
        return Array.isArray(list) ? list.map(normalize) : null;
      } catch {
        return null;
      }
    };
    // Older versions keyed id-less elements as "element" and kept data in localStorage; still read that.
    const oldKeys = [storeKey(src)];
    if (src === ident.legacy || src === img.tagName.toLowerCase()) oldKeys.push(storeKey(ident.legacy));
    const saved = persist && load(JSON.stringify(storage.get("regions", src, oldKeys)));
    const fromPublished = load(JSON.stringify(publishedRegions(ident, img) || null));
    const fromAttr = load(img.getAttribute("data-anno-regions"));
    // Readers see what was published first; editors see their own saved work first.
    root.children = (reading ? fromPublished || saved : saved || fromPublished) || fromAttr || [];
    render();

    // Deepest region containing a point (in layer fractions).
    const hit = (px, py) => {
      let list = root.children;
      let found = null;
      for (;;) {
        const next = [...list].reverse().find((r) => insideRegion(r, px, py));
        if (!next) return found;
        found = next;
        px = (px - next.x) / next.w;
        py = (py - next.y) / next.h;
        list = next.children;
      }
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

    // Pointer position as fractions of the innermost region along `path`.
    const toLocal = (e, path) => {
      const rect = layer.getBoundingClientRect();
      let x = (e.clientX - rect.left) / rect.width;
      let y = (e.clientY - rect.top) / rect.height;
      for (const r of path) {
        x = (x - r.x) / r.w;
        y = (y - r.y) / r.h;
      }
      return { x, y };
    };

    const layerPoint = (e) => {
      const rect = layer.getBoundingClientRect();
      return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
    };

    let drag = null;
    layer.addEventListener("pointerdown", (e) => {
      if (reading || !active || e.button !== 0 || e.target.closest("[contenteditable]")) return;
      const current = selected && state.nodes.get(selected);
      if (current) {
        const r = current.getBoundingClientRect();
        const onCorner = e.clientX > r.right - 18 && e.clientX <= r.right + 2 && e.clientY > r.bottom - 18 && e.clientY <= r.bottom + 2;
        if (onCorner) return;
      }
      e.preventDefault();
      e.stopPropagation();
      document.activeElement?.blur?.();
      const p = layerPoint(e);
      const deepest = hit(p.x, p.y);

      // Moving: grab the handle or the edge of the current region, or Alt-drag any region.
      let mover = null;
      if (selected && state.nodes.has(selected) && (e.target.closest?.("[data-anno-handle]") || onEdge(e))) mover = selected;
      else if (e.altKey && deepest) mover = deepest;
      if (mover) {
        if (mover !== selected) select(mover);
        const loc = locate(mover);
        const parentRegion = loc && loc.chain[loc.chain.length - 2];
        const rect = (parentRegion ? state.nodes.get(parentRegion) : layer).getBoundingClientRect();
        drag = { move: mover, rect, sx: e.clientX, sy: e.clientY, ox: mover.x, oy: mover.y, moved: false };
        layer.setPointerCapture(e.pointerId);
        return;
      }
      const path = pathTo(deepest).slice(0, MAX_LEVEL - 1);
      const found = path[path.length - 1] || null;
      drag = { path, found, start: toLocal(e, path), region: null, sx: e.clientX, sy: e.clientY };
      layer.setPointerCapture(e.pointerId);
    });

    // Within a few pixels of the current region's outline (not its resize corner).
    const onEdge = (e) => {
      const node = selected && state.nodes.get(selected);
      if (!node) return false;
      const r = node.getBoundingClientRect();
      const band = 7;
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (!inside) return false;
      const nearEdge = e.clientX - r.left < band || r.right - e.clientX < band || e.clientY - r.top < band || r.bottom - e.clientY < band;
      const inCorner = e.clientX > r.right - 18 && e.clientY > r.bottom - 18;
      return nearEdge && !inCorner;
    };

    layer.addEventListener("pointermove", (e) => {
      if (!drag) {
        layer.style.cursor = active && (e.altKey || onEdge(e)) ? "move" : "";
        return;
      }
      if (drag.move) {
        if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 3) return;
        drag.moved = true;
        const region = drag.move;
        setBox(region, "x", drag.ox + (e.clientX - drag.sx) / drag.rect.width);
        setBox(region, "y", drag.oy + (e.clientY - drag.sy) / drag.rect.height);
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
      if (d.move) {
        if (d.moved) state.save();
        return;
      }
      select(d.region || d.found);
      if (d.region) editLabel(state, d.region);
      state.save();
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

  // Number of levels in a region's subtree (a leaf is 1).
  const heightOf = (region) => 1 + Math.max(0, ...region.children.map(heightOf));

  const contains = (region, target) =>
    region === target || region.children.some((c) => contains(c, target));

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

  // Adds a default-sized region inside `parent`, or at the top level of `layer`.
  const addRegion = (layer, parent) => {
    const region = { shape: tool, role: NEW_REGION_ROLE, x: 0.25, y: 0.25, w: 0.5, h: 0.5, label: "", children: [] };
    if (parent?._annoSource) region._annoSource = parent._annoSource;
    (parent ? parent.children : layer.root.children).push(region);
    layer.save();
    select(region);
    return region;
  };

  const strip = (r) => ({
    shape: r.shape,
    role: r.role || "group",
    x: +r.x.toFixed(4), y: +r.y.toFixed(4), w: +r.w.toFixed(4), h: +r.h.toFixed(4),
    label: r.label,
    ...(cleanTags(r.tags).length ? { tags: cleanTags(r.tags) } : {}),
    children: r.children.map(strip),
  });

  const exportAll = () => ({
    page: location.href,
    title: document.title,
    images: layers.map((l) => {
      const selectors = l.src.startsWith("container:") ? selectorsFor(l.img) : [];
      return { src: l.src, ...(selectors.length ? { selectors } : {}), tag: l.tag, regions: l.root.children.map(strip) };
    }),
  });

  const escapeMarkup = (value) => String(value)
    .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "\ufffd")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  // Tags are short free-form strings, unique and stored in the order given.
  const cleanTags = (value) => {
    const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
    return [...new Set(list.filter((t) => typeof t === "string").map((t) => t.trim().replace(/\s+/g, " ")).filter(Boolean))];
  };
  const number = (n) => +n.toPrecision(12);
  const imageURL = (layer) => layer.tag === "img" ? layer.img.currentSrc || layer.img.src : "";

  // Walk in image coordinates, retaining the original nesting for presentation exports.
  const walkBoxes = (regions, parent, visit, parentId = null) => {
    regions.forEach((region) => {
      const box = {
        x: parent.x + region.x * parent.w, y: parent.y + region.y * parent.h,
        w: region.w * parent.w, h: region.h * parent.h,
      };
      const id = visit(region, box, parentId);
      walkBoxes(region.children, box, visit, id);
    });
  };
  const polygonFor = (box) => Array.from({ length: 64 }, (_, i) => {
    const angle = 2 * Math.PI * i / 64;
    return [number(box.x + box.w * (1 + Math.cos(angle)) / 2), number(box.y + box.h * (1 + Math.sin(angle)) / 2)];
  });

  const imageDataset = () => {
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

  const exportVision = (format) => {
    const { images, omitted } = imageDataset();
    const categories = new Map(), annotations = [];
    const category = (label) => {
      const name = label || "(unlabeled)";
      if (!categories.has(name)) categories.set(name, categories.size + 1);
      return categories.get(name);
    };
    images.forEach((image, index) => {
      image.annotations = [];
      walkBoxes(image.layer.root.children, { x: 0, y: 0, w: image.width, h: image.height }, (region, box) => {
        const points = region.shape === "circle" ? polygonFor(box) : [
          [number(box.x), number(box.y)], [number(box.x + box.w), number(box.y)],
          [number(box.x + box.w), number(box.y + box.h)], [number(box.x), number(box.y + box.h)],
        ];
        const annotation = { id: annotations.length + 1, image_id: index + 1, category_id: category(region.label),
          bbox: [box.x, box.y, box.w, box.h].map(number),
          area: number(Math.abs(points.reduce((sum, p, i) => {
            const next = points[(i + 1) % points.length];
            return sum + (p[0] - box.x) * (next[1] - box.y) - (next[0] - box.x) * (p[1] - box.y);
          }, 0)) / 2), segmentation: [points.flat()], iscrowd: 0, points, label: region.label || "(unlabeled)", tags: cleanTags(region.tags) };
        annotations.push(annotation);
        image.annotations.push(annotation);
      });
    });
    if (format === "coco") {
      const data = {
        info: { description: document.title || "anno annotations" },
        images: images.map((i, index) => ({ id: index + 1, file_name: i.filename, width: i.width, height: i.height, coco_url: i.url })),
        categories: [...categories].map(([name, id]) => ({ id, name, supercategory: "" })),
        annotations: annotations.map(({ points, label, tags, ...annotation }) => tags.length ? { ...annotation, tags } : annotation),
      };
      return { text: JSON.stringify(data, null, 2), filename: "anno-coco.json", type: "application/json", omitted };
    }
    const esc = escapeMarkup;
    const labels = [...categories.keys()].map((name) => `<label><name>${esc(name)}</name><type>any</type><attributes><attribute><name>tags</name><mutable>False</mutable><input_type>text</input_type><default_value></default_value><values></values></attribute></attributes></label>`).join("");
    const tagXML = (a) => a.tags.length ? `<attribute name="tags">${esc(a.tags.join(","))}</attribute>` : "";
    const shapeXML = (a, tag, attrs, order) => `<${tag} label="${esc(a.label)}" ${attrs} occluded="0" z_order="${order}"${a.tags.length ? `>${tagXML(a)}</${tag}>` : "/>"}`;
    const imageXML = images.map((image, index) => `<image id="${index}" name="${esc(image.filename)}" width="${image.width}" height="${image.height}">` +
      image.annotations.map((a, order) => a.points.length === 4
        ? shapeXML(a, "box", `xtl="${a.bbox[0]}" ytl="${a.bbox[1]}" xbr="${number(a.bbox[0] + a.bbox[2])}" ybr="${number(a.bbox[1] + a.bbox[3])}"`, order)
        : shapeXML(a, "polygon", `points="${a.points.map((p) => p.join(",")).join(";")}"`, order)).join("") + "</image>").join("");
    return { text: `<?xml version="1.0" encoding="utf-8"?>\n<annotations><version>1.1</version><meta><task><name>${esc(document.title || "anno annotations")}</name><size>${images.length}</size><mode>annotation</mode><labels>${labels}</labels></task></meta>${imageXML}</annotations>`,
      filename: "annotations.xml", type: "application/xml", omitted };
  };

  const visualLayers = () => layers.map((layer) => {
    const rect = layer.layer.getBoundingClientRect();
    if ((!rect.width || !rect.height) && layer.root.children.length) {
      throw new Error(`Cannot export the hidden or zero-sized layer "${layer.name}". Show it before exporting.`);
    }
    return { layer, width: rect.width || 320, height: rect.height || 200 };
  });

  const svgFor = (visuals) => {
    const width = Math.max(320, ...visuals.map((v) => v.width));
    const height = Math.max(1, visuals.reduce((sum, v) => sum + v.height + 35, 0));
    let offset = 0, clipId = 0;
    const esc = escapeMarkup;
    const regionSVG = (regions, parent, depth) => regions.map((r) => {
      const box = { x: parent.x + r.x * parent.w, y: parent.y + r.y * parent.h, w: r.w * parent.w, h: r.h * parent.h };
      const color = depthColor(depth), id = `clip-${++clipId}`;
      const shape = r.shape === "circle"
        ? `<ellipse cx="${number(box.x + box.w / 2)}" cy="${number(box.y + box.h / 2)}" rx="${number(box.w / 2)}" ry="${number(box.h / 2)}"/>`
        : `<rect x="${number(box.x)}" y="${number(box.y)}" width="${number(box.w)}" height="${number(box.h)}"/>`;
      const tags = cleanTags(r.tags);
      return `<g role="${esc(r.role || "group")}"${tags.length ? ` data-anno-tags="${esc(tags.join(","))}"` : ""} aria-label="${esc(r.label || `${r.shape} region`)}"><title>${esc(r.label || `${r.shape} region`)}</title>` +
        `<g fill="none" stroke="${color}" stroke-width="2">${shape}</g>` +
        `<clipPath id="${id}"><rect x="${number(box.x)}" y="${number(box.y)}" width="${number(box.w)}" height="${number(box.h)}"/></clipPath>` +
        (r.label ? `<text x="${number(box.x + 3)}" y="${number(box.y + 13)}" clip-path="url(#${id})" fill="${color}" font-family="sans-serif" font-size="12">${esc(r.label)}</text>` : "") +
        regionSVG(r.children, box, depth + 1) + "</g>";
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

  const exportVisual = (format) => {
    const visuals = visualLayers().filter(({ layer }) => layer.root.children.length);
    if (format === "svg") return { text: `<?xml version="1.0" encoding="utf-8"?>\n${svgFor(visuals)}`, filename: "anno.svg", type: "image/svg+xml" };
    const unnamedRoles = new Set(["presentation", "caption", "code", "deletion", "emphasis", "insertion", "paragraph", "strong", "subscript", "superscript"]);
    const regionHTML = (regions, depth) => regions.map((r) => {
      const role = r.role || "group";
      const presentation = role === "presentation";
      const named = !unnamedRoles.has(role);
      const name = named ? ` aria-label="${escapeMarkup(r.label || `${r.shape} region`)}"` : "";
      const focus = presentation ? "" : ' tabindex="0"';
      const level = role === "heading" ? ` aria-level="${Math.min(depth + 1, 6)}"` : "";
      const tags = cleanTags(r.tags);
      const tagAttr = tags.length ? ` data-anno-tags="${escapeMarkup(tags.join(","))}"` : "";
      const style = `left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%;--color:${depthColor(depth)};--radius:${r.shape === "circle" ? "50%" : "2px"}`;
      const label = r.label ? `<span class="anno-label"${named ? ' aria-hidden="true"' : ""}>${escapeMarkup(r.label)}</span>` : "";
      return `<div class="anno-region" data-anno-region="${escapeMarkup(r.shape)}" data-anno-level="${depth + 1}" role="${escapeMarkup(role)}"${name}${level}${tagAttr}${focus} style="${style}">${label}${regionHTML(r.children, depth + 1)}</div>`;
    }).join("");
    const content = visuals.map(({ layer, width, height }) => {
      const url = imageURL(layer);
      const background = url ? `<img class="anno-background" src="${escapeMarkup(url)}" alt="" aria-hidden="true">` : "";
      return `<div class="anno-layer" style="aspect-ratio:${number(width)} / ${number(height)}">${background}${regionHTML(layer.root.children, 0)}</div>`;
    }).join("");
    const text = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeMarkup(document.title || "Annotations")}</title><style>body{margin:1rem;font:12px/1.4 system-ui,sans-serif}.anno-layer{position:relative;width:100%;background:#eee;margin-bottom:1rem}.anno-background{position:absolute;width:100%;height:100%;inset:0}.anno-region{position:absolute;box-sizing:border-box}.anno-region::before{content:"";position:absolute;inset:0;box-shadow:inset 0 0 0 2px var(--color);border-radius:var(--radius);pointer-events:none}.anno-label{position:absolute;inset:0;box-sizing:border-box;overflow:hidden;overflow-wrap:anywhere;white-space:pre-wrap;color:#fff;text-shadow:0 1px 2px #000,0 0 3px #000;pointer-events:none}@media (forced-colors:active){.anno-region::before{box-shadow:none;outline:2px solid CanvasText;outline-offset:-2px}}</style></head><body>${content}</body></html>`;
    return { text, filename: "anno.html", type: "text/html" };
  };

  const prepareExport = (format) => {
    const result = format === "json"
      ? { text: JSON.stringify(exportAll(), null, 2), filename: "anno.json", type: "application/json" }
      : format === "coco" || format === "cvat" ? exportVision(format) : exportVisual(format);
    if (result.omitted?.length && !confirm(`These annotated layers cannot be represented accurately in ${format.toUpperCase()} and will be omitted:\n\n${result.omitted.join("\n")}\n\nExport the remaining images?`)) return null;
    return result;
  };
  const exportDataURI = (result) => `data:${result.type};charset=utf-8,${encodeURIComponent(result.text)}`;
  const downloadExport = (result) => {
    const url = URL.createObjectURL(new Blob([result.text], { type: `${result.type};charset=utf-8` }));
    const link = el("a", { href: url, download: result.filename });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const exportOptions = `<option value="html">HTML</option><option value="json">JSON</option>
    <option value="coco">COCO JSON</option><option value="cvat">CVAT XML</option><option value="svg">SVG</option>`;
  const exportControls = `<select aria-label="Export format" data-export-format>${exportOptions}</select>
    <button type="button" data-export-action="download" title="Download the selected export">Export</button>
    <button type="button" data-export-action="copy" title="Copy the selected export as a data URI">Copy data URI</button>`;
  const exportFallback = `<div data-export-fallback hidden><label>Clipboard unavailable. Select and copy the data URI:
    <textarea data-export-uri readonly aria-label="Export data URI"></textarea></label></div>`;
  const importControls = `<details data-import>
    <summary>Load URL</summary>
    <label>Annotation JSON URL <input data-import-url type="url" placeholder="https://example.com/annotations.json"></label>
    <button type="button" data-import-load>Load annotations</button>
    <div data-import-status role="status" aria-live="polite"></div>
    <div data-import-reassign hidden>
      <span data-import-pending></span>
      <button type="button" data-import-pick>Reassign to element…</button>
      <button type="button" data-import-skip>Skip</button>
    </div>
    <div data-import-sources></div>
  </details>`;
  const handleExport = (root, button) => {
    try {
      const result = prepareExport(root.querySelector("[data-export-format]").value);
      if (!result) return;
      if (button.dataset.exportAction === "download") return downloadExport(result);
      const uri = exportDataURI(result);
      const fallback = root.querySelector("[data-export-fallback]");
      const field = root.querySelector("[data-export-uri]");
      fallback.hidden = true;
      field.value = "";
      const failed = (error) => {
        console.error("anno: could not copy the export data URI:", error);
        field.value = uri;
        fallback.hidden = false;
        field.focus();
        field.select();
      };
      if (!navigator.clipboard?.writeText) return failed(new Error("Clipboard API unavailable"));
      let copy;
      try {
        copy = navigator.clipboard.writeText(uri);
      } catch (error) {
        return failed(error);
      }
      Promise.resolve(copy).then(() => {
        button.textContent = "Copied!";
        setTimeout(() => { button.textContent = "Copy data URI"; }, 1200);
      }, failed);
    } catch (error) {
      console.error("anno export failed:", error);
      alert(`anno: export failed: ${error.message}`);
    }
  };

  // Toolbar lives in a shadow root so page styles can't affect it.
  const host = el("div", { "data-anno-toolbar": "" }, {
    position: "fixed", top: "12px", right: "12px", zIndex: 2147483647, maxWidth: "calc(100vw - 24px)",
  });
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      .wrap { position:relative; display:flex; flex-direction:column; box-sizing:border-box }
      .wrap.sized .panel { max-height:none }
      .bar { flex:none; flex-wrap:wrap }
      .bar button, .bar .grip { white-space:nowrap }
      .resize { position:absolute; right:3px; bottom:3px; width:16px; height:16px; cursor:nwse-resize;
                color:#aaa; font:12px/16px system-ui, sans-serif; text-align:center; user-select:none;
                touch-action:none; background:#222d; border-radius:3px }
      .resize:hover { color:#fff }
      .resize:focus-visible { outline:2px solid #2a9d8f }
      .bar { display:flex; gap:4px; padding:6px; background:#222; border-radius:8px;
             font:12px system-ui, sans-serif; box-shadow:0 2px 10px #0006; align-items:center }
      button { all:unset; cursor:pointer; padding:4px 8px; border-radius:5px; color:#eee; background:#444 }
      button:hover { background:#555 }
      button[aria-pressed="true"] { background:#2a9d8f; color:#fff }
      .bar > span { color:#aaa; padding:0 4px }
      .grip { cursor:grab; user-select:none; touch-action:none; border-radius:3px }
      .grip:hover { color:#fff }
      .grip:focus-visible { outline:2px solid #2a9d8f }
      .grip:active { cursor:grabbing }
      .panel { margin-top:6px; max-height:40vh; overflow:auto; flex:1 1 auto; min-height:0; background:#222; color:#ddd;
               border-radius:8px; font:12px system-ui, sans-serif; box-shadow:0 2px 10px #0006 }
      table { border-collapse:collapse; width:100% }
      th, td { text-align:left; padding:3px 5px; white-space:nowrap }
      th { position:sticky; top:0; background:#333; color:#aaa; font-weight:600 }
      input, select, textarea { font:inherit; color:#eee; background:#111; border:1px solid #555;
                      border-radius:4px; padding:2px 4px; box-sizing:border-box }
      [data-export-fallback] { padding:6px; color:#eee }
      [data-export-fallback] textarea { display:block; width:100%; min-height:5em }
      [data-export-fallback][hidden] { display:none }
      [data-import] { padding:6px 8px; overflow-wrap:anywhere }
      [data-import-url] { max-width:100%; box-sizing:border-box }
      input:focus, select:focus, textarea:focus { outline:2px solid #2a9d8f; border-color:transparent }
      textarea[name="label"] { width:110px; min-height:24px; resize:vertical; display:block }
      input[name="tags"] { width:110px; box-sizing:border-box; display:block; margin-top:2px }
      input[name="o-tags"] { flex:1 1 100px; min-width:80px }
      input[type="number"] { width:54px }
      input[name="level"] { width:44px }
      .outline-wrap { padding:6px 8px 10px; border-top:1px solid #333 }
      .outline-wrap summary { cursor:pointer; color:#fff; font-weight:600 }
      .history-wrap { padding:6px 8px 10px; border-top:1px solid #333 }
      .history-wrap summary { cursor:pointer; color:#fff; font-weight:600 }
      .history-wrap summary small { color:#999; font-weight:400; margin-left:6px }
      .history { list-style:none; margin:4px 0 0; padding:0; max-height:160px; overflow:auto }
      .history li { margin:0 }
      .history button { all:unset; box-sizing:border-box; width:100%; cursor:pointer; padding:3px 6px; border-radius:4px;
                        display:flex; gap:8px; color:#ddd }
      .history button:hover { background:#333 }
      .history button:focus-visible { outline:2px solid #2a9d8f }
      .history button[aria-current="step"] { background:#2a9d8f55; color:#fff }
      .history .undone { opacity:.5 }
      .history time { color:#999; flex:none; font-variant-numeric:tabular-nums }
      .bar button[disabled] { opacity:.35; cursor:default }
      .outline-wrap summary small { color:#999; font-weight:400; margin-left:6px }
      .outline ul { list-style:none; margin:2px 0 0 6px; padding:0 0 0 10px; border-left:2px solid #555 }
      .outline > ul, .outline > div > ul { margin-left:0; padding-left:0; border-left:none }
      .outline .item { display:flex; flex-wrap:wrap; gap:4px; align-items:center; padding:2px 3px; border-radius:5px }
      .outline .item[aria-current="true"] { background:#2a9d8f33 }
      .outline textarea { flex:1 1 130px; min-width:90px; field-sizing:content; resize:none; min-height:24px }
      .outline select { max-width:104px }
      .outline input[type="number"] { width:44px }
      .outline .item button { padding:1px 6px }
      .outline button[disabled] { opacity:.3; cursor:default }
      .outline .img-title { color:#aaa; margin:6px 0 2px; font-weight:600; display:flex; gap:8px; align-items:center }
      .outline .img-title button { margin-left:auto; padding:1px 6px; font-weight:400 }
      .outline .none { color:#999; margin:4px 0 }
      .bulk { display:flex; flex-wrap:wrap; gap:6px 8px; align-items:flex-end; padding-bottom:6px; margin-bottom:6px;
              border-bottom:1px solid #333 }
      .bulk[hidden] { display:none }
      .bulk label { display:flex; flex-direction:column; gap:2px; font-size:10px; color:#999 }
      .bulk input[type="number"] { width:54px }
      .bulk input[type="text"] { width:90px }
      .bulk .count { color:#fff; align-self:center }
      .bulk-actions { display:flex; flex-wrap:wrap; gap:4px; margin-left:auto }
      .foot-row { display:flex; flex-wrap:wrap; gap:6px 12px; align-items:center }
      .all { color:#aaa; display:flex; gap:4px; align-items:center; cursor:pointer }
      input[type="checkbox"] { width:14px; height:14px; padding:0; margin:0; accent-color:#2a9d8f }
      tbody tr[data-picked="true"] { background:#457b9d44 }
      td.pick { width:1px }
      [data-view="narrow"] td.pick, [data-view="compact"] td.pick { order:0 }
      .foot { padding:6px 8px;
              position:sticky; bottom:0; left:0; background:#222; border-top:1px solid #333 }
      .views { display:flex; flex-wrap:wrap; gap:4px; align-items:center }
      .views > span { color:#aaa; padding:0 2px }
      .foot button { white-space:nowrap }

      /* Narrow and compact views reflow each table row into a small card. */
      [data-view="narrow"] thead, [data-view="compact"] thead { display:none }
      [data-view="narrow"] table, [data-view="narrow"] tbody,
      [data-view="compact"] table, [data-view="compact"] tbody { display:block }
      [data-view="narrow"] tr, [data-view="compact"] tr {
        display:flex; flex-wrap:wrap; align-items:center; gap:4px 6px; padding:6px 8px; border-bottom:1px solid #333 }
      [data-view="narrow"] td, [data-view="compact"] td { padding:0 }
      [data-view="narrow"] td.img, [data-view="compact"] td.img { order:0; color:#aaa }
      [data-view="narrow"] td.level, [data-view="compact"] td.level { order:1; text-align:left }
      td.level::before { content:"L"; margin-right:3px }
      [data-view="wide"] td.level::before { content:none }
      [data-view="narrow"] td.shp, [data-view="compact"] td.shp { order:2; display:flex; align-items:center; flex:1 1 auto; padding-left:0 !important }
      [data-view="narrow"] td.act, [data-view="compact"] td.act { order:3; margin-left:auto }
      [data-view="narrow"] td.lab, [data-view="compact"] td.lab { order:4; flex:1 0 100% }
      [data-view="narrow"] textarea[name="label"], [data-view="compact"] textarea[name="label"], [data-view="narrow"] input[name="tags"], [data-view="compact"] input[name="tags"] { width:100%; box-sizing:border-box }
      [data-view="narrow"] td.box { order:5; flex:1 1 20%; min-width:0 }
      [data-view="narrow"] td.box::before { content:attr(data-label); display:block; font-size:10px; color:#999 }
      [data-view="narrow"] td.box input { width:100% }
      [data-view="narrow"] td.rol { order:2; flex:0 1 auto }
      [data-view="compact"] td.rol, [data-view="compact"] td.box { display:none }
      [data-view="narrow"] td.empty, [data-view="compact"] td.empty { flex:1 0 100% }
      .wrap[data-view="narrow"]:not(.sized), .wrap[data-view="compact"]:not(.sized) { width:min(360px, calc(100vw - 24px)) }
      tbody tr { cursor:pointer }
      tbody tr:hover { background:#333 }
      tbody tr[aria-current="true"] { background:#2a9d8f55 }
      .dot { display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:6px }
      .single .img { display:none }
      td.level { text-align:center; color:#aaa }
      .empty { color:#999; cursor:default }
      .handle { cursor:grab; color:#999; padding:0 6px 0 0; user-select:none; border-radius:3px }
      .handle:hover { color:#fff }
      .handle:focus-visible { outline:2px solid #2a9d8f }
      button.mv { padding:1px 4px; margin-right:2px; font-size:10px; line-height:1.4 }
      button.mv[disabled] { opacity:.3; cursor:default }
      tbody tr.drop td { box-shadow:inset 0 2px #2a9d8f }
      tbody tr.dragging { opacity:.4 }
    </style>
    <div class="wrap">
    <div class="bar" role="toolbar" aria-label="anno">
      <span class="grip" role="button" tabindex="0" aria-label="Move anno toolbar. Drag, or use arrow keys (Shift for larger steps)." title="Drag to move (or arrow keys)">⠿ anno</span>
      <button data-tool="rect" aria-pressed="true" title="Draw rectangles">▭ Rect</button>
      <button data-tool="circle" aria-pressed="false" title="Draw circles / ellipses">◯ Circle</button>
      <button data-act="pick" aria-pressed="false" title="Attach the overlay to any element: hover and click (Up/Down = parent/child, Esc cancels)">⌖ Pick</button>
      <button data-act="undo" title="Undo (Ctrl/Cmd+Z)" aria-label="Undo" disabled>↶</button>
      <button data-act="redo" title="Redo (Ctrl/Cmd+Shift+Z)" aria-label="Redo" disabled>↷</button>
      <button data-act="delete" title="Delete selected region (Del)">🗑</button>
      <button data-act="copy" title="Copy annotations as JSON">Copy JSON</button>
      ${exportControls}
      <button data-act="read" title="Reading mode: hide the editing tools and just read the annotations">👓 Read</button>
      <button data-act="hide" title="Show/hide layers">👁</button>
      <button data-act="close" title="Remove anno">✕</button>
    </div>
    <div class="panel">
      ${exportFallback}
      ${importControls}
      <form aria-label="Annotated regions" autocomplete="off">
        <table>
          <thead><tr><th class="pick"></th><th class="img">Layer</th><th title="Nesting depth: 1 = top level">Level</th><th>Shape</th><th title="ARIA role of the region">Role</th><th>Label</th>
            <th title="% of parent">X</th><th title="% of parent">Y</th><th title="% of parent">W</th><th title="% of parent">H</th><th></th></tr></thead>
          <tbody></tbody>
        </table>
        <div class="foot">
          <div class="bulk" hidden role="group" aria-label="Edit selected regions">
            <strong class="count" aria-live="polite">0 selected</strong>
            <label>Shape
              <select name="bulk-shape"><option value="">keep</option><option value="rect">rect</option><option value="circle">circle</option></select>
            </label>
            <label>Role <select name="bulk-role"><option value="">keep</option>${roleOptions()}</select></label>
            <label>Level <input type="number" name="bulk-level" min="1" step="1" placeholder="keep"></label>
            <label>Label <input type="text" name="bulk-label" placeholder="keep"></label>
            <label>X <input type="number" name="bulk-x" min="0" max="100" step="0.1" placeholder="keep"></label>
            <label>Y <input type="number" name="bulk-y" min="0" max="100" step="0.1" placeholder="keep"></label>
            <label>W <input type="number" name="bulk-w" min="0.1" max="100" step="0.1" placeholder="keep"></label>
            <label>H <input type="number" name="bulk-h" min="0.1" max="100" step="0.1" placeholder="keep"></label>
            <span class="bulk-actions">
              <button type="button" data-bulk="apply" title="Apply the filled-in fields to every selected region">Apply</button>
              <button type="button" data-bulk="duplicate" title="Duplicate the selected regions">⧉ Duplicate</button>
              <button type="button" data-bulk="remove" title="Delete the selected regions">✕ Delete</button>
              <button type="button" data-bulk="clear" title="Clear the selection">Clear</button>
            </span>
          </div>
          <div class="foot-row">
          <button type="button" data-row-act="add-root" title="Add a region">+ Add region</button>
          <label class="all"><input type="checkbox" name="pick-all"> Select all</label>
          <div class="views" role="group" aria-label="Table view">
            <span>View</span>
            <button type="button" data-view="auto" aria-pressed="true" title="Switch between wide and narrow by toolbar width">Auto</button>
            <button type="button" data-view="wide" aria-pressed="false" title="Wide: full table">▤ Wide</button>
            <button type="button" data-view="narrow" aria-pressed="false" title="Narrow: a card per region">▥ Narrow</button>
            <button type="button" data-view="compact" aria-pressed="false" title="Compact: shape and label only">▦ Compact</button>
          </div>
          </div>
        </div>
      </form>
      <details class="outline-wrap" open>
        <summary>Outline <small>Enter adds a sibling; Alt+Up/Down changes row; Alt+Left/Right indents</small></summary>
        <div class="outline"></div>
      </details>
      <details class="history-wrap">
        <summary>History <small class="hcount"></small></summary>
        <ol class="history" reversed aria-label="Saved states, newest first"></ol>
      </details>
    </div>
    <span class="resize" role="button" tabindex="0" aria-label="Resize anno toolbar. Drag, or use arrow keys (Shift for larger steps). Double-click or press Enter to reset." title="Drag to resize (double-click to reset)">◢</span>
    </div>`;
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
    const size = k === "x" || k === "w" ? "w" : "h";
    const pos = size === "w" ? "x" : "y";
    if (k === pos) region[k] = Math.min(Math.max(v, 0), 1 - region[size]);
    else region[k] = Math.min(Math.max(v, 0.001), 1 - region[pos]);
  };
  // Show a region's current box in its table row without rebuilding the table.
  const syncBox = (region) => {
    const tr = tbody.querySelector(`tr[data-row="${rowRegions.indexOf(region)}"]`);
    for (const k of BOX_KEYS) {
      const input = tr?.querySelector(`input[name="${k}"]`);
      if (input) input.value = String(+(region[k] * 100).toFixed(1));
    }
  };
  const layerOf = (region) => layers.find((l) => l.nodes.has(region));

  // ---- Outline: the regions as editable nested lists (label, role, level, move, indent) ----
  const itemRegion = new WeakMap();
  const itemOf = new Map();
  const OUTLINE_ACTIONS = [
    ["outdent", "←", "Outdent (Alt+Left)"],
    ["indent", "→", "Indent under the item above (Alt+Right)"],
    ["up", "▲", "Move up (Alt+Shift+Up)"],
    ["down", "▼", "Move down (Alt+Shift+Down)"],
    ["add-child", "+", "Add a nested region"],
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
        item.append(label, role, level, tags);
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
    layers.forEach((l, i) => {
      if (layers.length > 1 || l.picked || l.inside) {
        const title = el("div", { class: "img-title" });
        const name = el("span");
        name.textContent = `${l.inside ? "Container" : "Image"} ${i + 1}: ${l.name}`;
        name.title = l.src;
        title.appendChild(name);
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
    const values = { label: region.label || "", tags: cleanTags(region.tags).join(", "), role: region.role || "group", shape: region.shape };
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
    const sibling = { shape: tool, role: NEW_REGION_ROLE, x: 0.25, y: 0.25, w: 0.5, h: 0.5, label: "", children: [] };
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
    else if (act === "remove") removeRegion(region);
  };

  let outlineLevelKey = false;
  outlineEl.addEventListener("input", (e) => {
    const region = regionOfItem(e);
    const l = region && layerOf(region);
    if (!l) return;
    if (e.target.name === "o-label") region.label = e.target.value.trim();
    else if (e.target.name === "o-role") region.role = e.target.value;
    else if (e.target.name === "o-tags") region.tags = cleanTags(e.target.value);
    else return;
    fromTableDo(() => l.render());
    l.save();
    syncFields(region, e.target);
  });
  outlineEl.addEventListener("change", (e) => {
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
    // Alt+Shift+Up/Down reorders among siblings; Alt+Left/Right outdents or indents.
    const act = e.altKey && {
      ArrowUp: e.shiftKey && "up", ArrowDown: e.shiftKey && "down", ArrowLeft: "outdent", ArrowRight: "indent",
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
        out.push({ d, label: r.label, tags: (r.tags || []).join(), role: r.role, shape: r.shape, box: [r.x, r.y, r.w, r.h].map((v) => +v.toFixed(4)).join() });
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
    if (x.role !== y.role) return { kind: "edit", text: `Role: ${y.role}` };
    if (x.tags !== y.tags) return { kind: "edit", text: `Tags: ${y.tags || "none"}` };
    if (x.shape !== y.shape) return { kind: "edit", text: `Shape: ${y.shape}` };
    return { kind: "edit", text: `Moved or resized “${(y.label || y.shape).slice(0, 24)}”` };
  };

  const stamp = (t) => new Date(t).toLocaleTimeString([], { hour12: false });

  const saveHistory = () => {
    if (reading || sessionSources.size || !layers.some((l) => l.persist)) return;
    let entries = history.entries, index = history.index;
    // Only the localStorage fallback can run out of space; then drop the oldest half and retry.
    while (!storage.set("history", "", { index, entries }, historyKey)) {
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
      const saved = storage.get("history", "", [historyKey]);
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
  const undo = () => restoreTo(history.index - 1);
  const redo = () => restoreTo(history.index + 1);

  const historyList = shadow.querySelector(".history");
  const historyCount = shadow.querySelector(".hcount");
  const undoBtn = shadow.querySelector('[data-act="undo"]');
  const redoBtn = shadow.querySelector('[data-act="redo"]');
  function updateHistoryUI() {
    undoBtn.disabled = history.index <= 0;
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
        for (const v of ["rect", "circle"]) {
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
        const roleCell = cell("", "rol");
        const roleSelect = el("select", { name: "role", "aria-label": `Role of region ${rowRegions.length}` });
        fillRoleSelect(roleSelect, r.role || "group");
        roleCell.appendChild(roleSelect);
        const text = cell("", "lab");
        const input = el("textarea", {
          name: "label", rows: "1", placeholder: "label", "aria-label": `Label of region ${rowRegions.length}`,
        });
        input.value = r.label || "";
        const tagInput = el("input", {
          type: "text", name: "tags", placeholder: "tags", "aria-label": `Tags of region ${rowRegions.length}`,
        });
        tagInput.value = cleanTags(r.tags).join(", ");
        text.append(input, tagInput);
        for (const k of ["x", "y", "w", "h"]) {
          const num = el("input", {
            type: "number", name: k, min: k === "w" || k === "h" ? "0.1" : "0", max: "100", step: "0.1",
            "aria-label": `${k.toUpperCase()} of region ${rowRegions.length}, percent of parent`,
          });
          num.value = String(+(r[k] * 100).toFixed(1));
          const box = cell("", `box ${k}`);
          box.dataset.label = k.toUpperCase();
          box.appendChild(num);
        }
        const actions = cell("", "act");
        for (const [act, text, title] of [["add-child", "+", "Add a nested region"], ["duplicate", "⧉", "Duplicate region and its children"], ["remove", "✕", "Remove region and its children"]]) {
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
      const td = el("td", { colspan: "11" });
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
      if (shape) r.shape = shape;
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
    else if (e.target.name === "tags") region.tags = cleanTags(e.target.value);
    else if (e.target.name === "shape") region.shape = e.target.value;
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
      tool = b.dataset.tool;
      shadow.querySelectorAll("[data-tool]").forEach((t) => t.setAttribute("aria-pressed", String(t === b)));
    } else if (b.dataset.act === "read") setReading(true);
    else if (b.dataset.act === "pick") togglePick();
    else if (b.dataset.view) setView(b.dataset.view);
    else if (b.dataset.act === "undo") undo();
    else if (b.dataset.act === "redo") redo();
    else if (b.dataset.act === "delete") removeSelected();
    else if (b.dataset.act === "copy") {
      const json = JSON.stringify(exportAll(), null, 2);
      Promise.resolve()
        .then(() => navigator.clipboard.writeText(json))
        .then(() => (b.textContent = "Copied!"), () => { console.log(json); b.textContent = "See console"; })
        .then(() => setTimeout(() => (b.textContent = "Copy JSON"), 1200));
    } else if (b.dataset.act === "hide") toggle();
    else if (b.dataset.act === "close") destroy();
  });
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
    const t = e.composedPath()[0];
    const typing = t.isContentEditable || t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && t.type !== "checkbox");
    // In text fields the browser's own undo handles typing, which then flows into the history.
    if (active && !typing && (e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "z") { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
      if (k === "y") { e.preventDefault(); return redo(); }
    }
    if (!active || t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      if (selected) { e.preventDefault(); removeSelected(); }
    } else if (e.key === "Escape") select(null);
  };
  document.addEventListener("keydown", onKey, true);

  const toggle = () => {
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
      l.observer.disconnect();
      l.svgObserver?.disconnect();
      l.layer.remove();
      if (l.restorePosition) l.restorePosition.style.position = "";
    });
    document.removeEventListener("keydown", onKey, true);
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
  rshadow.innerHTML = `
    <style>
      .reader { background:#222; color:#eee; border-radius:8px; font:13px/1.4 system-ui, sans-serif; box-shadow:0 2px 10px #0006; max-width:100% }
      .rbar { display:flex; flex-wrap:wrap; gap:6px 8px; align-items:center; padding:6px 8px }
      .rtitle { color:#aaa; font-weight:600 }
      .rstatus { flex:1 1 220px; min-width:0 }
      button { all:unset; cursor:pointer; padding:4px 9px; border-radius:5px; color:#eee; background:#444; white-space:nowrap }
      button:hover { background:#555 }
      button:focus-visible { outline:2px solid #2a9d8f }
      button[aria-pressed="true"], button[aria-expanded="true"] { background:#2a9d8f; color:#fff }
      select, textarea { font:inherit; color:#eee; background:#111; border:1px solid #555; border-radius:4px; padding:2px 4px; box-sizing:border-box }
      [data-import] { padding:6px 8px; overflow-wrap:anywhere }
      [data-import-url] { max-width:100%; box-sizing:border-box }
      [data-export-fallback] { padding:6px 8px }
      [data-export-fallback] textarea { display:block; width:100%; min-height:5em }
      [data-export-fallback][hidden] { display:none }
      .rlist { max-height:40vh; overflow:auto; padding:2px 8px 8px; border-top:1px solid #333 }
      .rlist[hidden] { display:none }
      .rlist ul { list-style:none; margin:0; padding:0 0 0 14px; border-left:2px solid #555 }
      .rlist > ul, .rlist > .rt + ul { padding-left:0; border-left:none }
      .rlist li button { background:none; padding:3px 6px; text-align:left; white-space:normal }
      .rlist li button:hover { background:#333 }
      .rlist small { color:#9ab; margin-left:6px }
      .rt { color:#aaa; font-weight:600; margin:6px 0 2px }
      .sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap }
    </style>
    <div class="reader" role="region" aria-label="anno reading mode">
      <div class="rbar">
        <span class="rtitle">anno</span>
        <span class="rstatus">Hover, tap or Tab to a shape to read its annotation.</span>
        <button type="button" data-r="contents" aria-expanded="false" aria-controls="rlist">☰ Contents</button>
        ${exportControls}
        <button type="button" data-r="hide" aria-pressed="false" title="Hide the annotations to use the page underneath">Hide</button>
        <button type="button" data-r="edit" title="Back to the editing tools">✎ Edit</button>
        <button type="button" data-r="close" aria-label="Close anno" title="Close anno">✕</button>
      </div>
      ${exportFallback}
      ${importControls}
      <div class="rlist" id="rlist" hidden></div>
      <div class="sr" role="status" aria-live="polite"></div>
    </div>`;
  document.documentElement.appendChild(readerHost);
  const rstatus = rshadow.querySelector(".rstatus");
  const rlive = rshadow.querySelector(".sr");
  const rlist = rshadow.querySelector(".rlist");
  const rhide = rshadow.querySelector('[data-r="hide"]');
  const rcontents = rshadow.querySelector('[data-r="contents"]');
  const HINT = "Hover, tap or Tab to a shape to read its annotation.";

  const nameOf = (r) => r.label || `${r.shape} region`;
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
    if (b.dataset.r === "contents") {
      const open = rlist.hidden;
      rlist.hidden = !open;
      b.setAttribute("aria-expanded", String(open));
    } else if (b.dataset.r === "hide") toggle();
    else if (b.dataset.r === "edit") setReading(false);
    else if (b.dataset.r === "close") destroy();
  });
  rshadow.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape" && !rlist.hidden) {
      rlist.hidden = true;
      rcontents.setAttribute("aria-expanded", "false");
      rcontents.focus();
    }
  });
  const editExportFormat = shadow.querySelector("[data-export-format]");
  const readExportFormat = rshadow.querySelector("[data-export-format]");
  editExportFormat.addEventListener("change", () => { readExportFormat.value = editExportFormat.value; });
  readExportFormat.addEventListener("change", () => { editExportFormat.value = readExportFormat.value; });

  // Switch the page between the editing tools and the reading interface.
  const applyMode = () => {
    css(host, { display: reading ? "none" : "" });
    css(readerHost, { display: reading ? "" : "none" });
    layers.forEach((l) => {
      css(l.layer, { pointerEvents: reading ? "none" : "auto", touchAction: reading ? "auto" : "none" });
      l.layer.toggleAttribute("data-anno-reading", reading);
      if (reading) {
        l.layer.removeAttribute("role");
        l.layer.removeAttribute("aria-label");
      } else {
        l.layer.setAttribute("role", "group");
        l.layer.setAttribute("aria-label", l.layerLabel);
      }
    });
    if (reading) {
      rstatus.textContent = HINT;
      buildReaderList();
    }
    syncReaderHide();
  };
  const setReading = (on) => {
    if (on === reading) return;
    reading = on;
    selected = null;
    pinned = null;
    stopPick();
    applyMode();
    layers.forEach((l) => l.render());
  };

  // ---- Attaching to any container ----
  const pickedKey = `anno:containers:${pageKey}`;
  const readPicked = () => {
    try {
      const list = storage.get("containers", "", [pickedKey]);
      return Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
    } catch {
      return [];
    }
  };
  const writePicked = () => {
    storage.set("containers", "", layers.filter((l) => l.picked).map((l) => cssPath(l.img)), pickedKey);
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
    for (const { node, regions } of matches) {
      let layer = layers.find((item) => item.img === node);
      if (!layer) { layer = attach(node, false); addedLayer = true; }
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
      applyEntries(source, [{ node, regions: entry.regions }]);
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

  const importURL = async (input) => {
    if (importing) return;
    importing = true;
    importPanels.forEach((root) => { root.querySelector("[data-import-load]").disabled = true; });
    try {
      if (!input.trim()) throw new Error("Enter an annotation JSON URL.");
      const source = new URL(input.trim(), document.baseURI).href;
      if (sessionSources.has(source)) throw new Error("This URL has already been loaded in this session.");
      importStatus("Loading annotations…");
      const data = await loadPublished(null, source, null);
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
        if (node) matches.push({ node, regions: entry.regions });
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
      importPanels.forEach((root) => { root.querySelector("[data-import-load]").disabled = false; });
    }
  };
  importPanels.forEach((root) => {
    root.querySelector("[data-import-load]").addEventListener("click", () =>
      importURL(root.querySelector("[data-import-url]").value));
    root.querySelector("[data-import-pick]").addEventListener("click", reassignPending);
    root.querySelector("[data-import-skip]").addEventListener("click", skipPending);
  });

  const detachLayer = (l) => {
    l.observer.disconnect();
    l.svgObserver?.disconnect();
    l.shapeObserver?.disconnect();
    l.layer.remove();
    if (l.restorePosition) l.restorePosition.style.position = "";
    layers.splice(layers.indexOf(l), 1);
    if (selected && !layers.some((x) => x.nodes.has(selected))) selected = null;
    writePicked();
    layersChanged();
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
    const legacy = [historyKey, pickedKey, ...layers.map((l) => storeKey(l.src))];
    await storage.clearPage(legacy);
  };

  window[KEY] = {
    toggle, destroy, export: exportAll, forgetPage, storage: storage.mode,
    setMode: (mode) => setReading(mode === "read"),
    get mode() { return reading ? "read" : "edit"; },
  };
})();
