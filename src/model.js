import { ROLES } from "./roles.js";

// Region model: { shape, x, y, w, h, label, children } with fractions (0..1)
// of the parent region (or of the image for top-level regions).
export const insideRegion = (r, px, py) => {
  if (r.shape === "circle") {
    const dx = (px - (r.x + r.w / 2)) / (r.w / 2);
    const dy = (py - (r.y + r.h / 2)) / (r.h / 2);
    return dx * dx + dy * dy <= 1;
  }
  return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
};

// Tags are short free-form strings, unique and stored in the order given.
export const cleanTags = (value) => {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return [...new Set(list.filter((t) => typeof t === "string").map((t) => t.trim().replace(/\s+/g, " ")).filter(Boolean))];
};

export const normalize = (r) => {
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

export const sessionSources = new Set();

export const sessionRegion = (region, source) => {
  region._annoSource = source;
  region.children.forEach((child) => sessionRegion(child, source));
  return region;
};

export const persistentRegions = (regions) => regions
  .filter((region) => !region._annoSource)
  .map((region) => ({ ...region, children: persistentRegions(region.children) }));

// Number of levels in a region's subtree (a leaf is 1).
export const heightOf = (region) => 1 + Math.max(0, ...region.children.map(heightOf));

export const contains = (region, target) =>
  region === target || region.children.some((c) => contains(c, target));

export const strip = (r) => ({
  shape: r.shape,
  role: r.role || "group",
  x: +r.x.toFixed(4), y: +r.y.toFixed(4), w: +r.w.toFixed(4), h: +r.h.toFixed(4),
  label: r.label,
  ...(cleanTags(r.tags).length ? { tags: cleanTags(r.tags) } : {}),
  children: r.children.map(strip),
});
