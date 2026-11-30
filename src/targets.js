// Repeated sources are numbered in document order, independently of selection order.
export const replacedSelector = "img,svg,canvas,video,iframe,object,embed,input,textarea,select,table,thead,tbody,tfoot,tr,colgroup";

export const idBase = (node) => node.currentSrc || node.src || (node.id ? `#${node.id}` : node.tagName.toLowerCase());

export const stableId = (node) => {
  const base = idBase(node);
  const candidates = [...document.querySelectorAll(replacedSelector)].filter((n) =>
    !n.closest("[data-anno-layer], [data-anno-toolbar], [data-anno-reader]") && idBase(n) === base);
  const n = candidates.indexOf(node);
  if (n < 0) throw new Error("Cannot identify a detached annotation target.");
  return { id: n ? `${base}~${n}` : base };
};

// Elements that cannot hold child elements get their overlay appended to a container instead.
export const NO_CHILDREN = /^(img|svg|canvas|video|iframe|object|embed|input|textarea|select|table|thead|tbody|tfoot|tr|colgroup)$/i;

export const isReplaced = (node) => NO_CHILDREN.test(node.tagName);

// A CSS selector that finds this element again on a later visit.
export const cssPath = (node) => {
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
export const selectorsFor = (node) => {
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

export const candidateNode = (candidate) => {
  const sel = candidate.startsWith("container:") ? candidate.slice(10) : candidate;
  try {
    const n = document.querySelector(sel);
    return n && !n.closest("[data-anno-layer], [data-anno-toolbar], [data-anno-reader]") ? n : null;
  } catch { return null; }
};

// An entry's selectors are tried in order after its src; the first that matches wins.
export const entryNode = (entry) => {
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
export const identFor = (node) => {
  if (isReplaced(node)) return stableId(node);
  const id = `container:${cssPath(node)}`;
  return { id };
};

// Nearest non-inline ancestor so the absolutely positioned layer has a real box.
export const containerFor = (img) => {
  let p = img.parentElement;
  while (p && p !== document.body && getComputedStyle(p).display === "inline") {
    p = p.parentElement;
  }
  return p || document.body;
};

// SVG artwork can be letterboxed or cropped within its viewport by preserveAspectRatio.
export const annotationBox = (img) => {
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
