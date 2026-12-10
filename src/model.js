import { ROLES } from "./roles.js";

// Region model: { shape, x, y, w, h, label, children } with fractions (0..1)
// of the parent region (or of the image for top-level regions).
export const insideRegion = (r, px, py) => {
  if (r.shape === "circle" || r.shape === "wedge") {
    const dx = (px - (r.x + r.w / 2)) / (r.w / 2);
    const dy = (py - (r.y + r.h / 2)) / (r.h / 2);
    return insideRound(r, dx, dy);
  }
  if (r.shape === "container") return false;
  return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
};

// Tags are short free-form strings, unique and stored in the order given.
export const cleanTags = (value) => {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return [...new Set(list.filter((t) => typeof t === "string").map((t) => t.trim().replace(/\s+/g, " ")).filter(Boolean))];
};

// Degrees clockwise in (-180, 180]; anything that is not a finite number is 0.
export const wrapAngle = (deg) => {
  if (!Number.isFinite(+deg) || deg === null || deg === "") return 0;
  const a = ((+deg % 360) + 360) % 360;
  return +(a > 180 ? a - 360 : a).toFixed(2);
};

export const positiveAngle = (deg) => ((deg % 360) + 360) % 360;
export const wedgeDefaults = () => ({ startAngle: 0, sweepAngle: 90 });
export const validWedge = (r) => Number.isFinite(r.startAngle) && Number.isFinite(r.sweepAngle) &&
  r.sweepAngle > 0 && r.sweepAngle <= 360;
const insideRound = (r, dx, dy) => {
  if (dx * dx + dy * dy > 1 + 1e-12) return false;
  if (r.shape !== "wedge" || r.sweepAngle === 360 || Math.hypot(dx, dy) < 1e-12) return true;
  const angle = positiveAngle(Math.atan2(dx, -dy) * 180 / Math.PI);
  return positiveAngle(angle - r.startAngle) <= r.sweepAngle + 1e-9;
};

// Coordinates in the ellipse's unit box, with zero at twelve o'clock.
export const wedgePoint = (angle) => {
  const radians = angle * Math.PI / 180;
  return [0.5 + 0.5 * Math.sin(radians), 0.5 - 0.5 * Math.cos(radians)];
};
export const wedgePoints = (r) => {
  const steps = Math.max(1, Math.ceil(64 * r.sweepAngle / 360));
  const arc = Array.from({ length: steps + 1 }, (_, i) => wedgePoint(r.startAngle + r.sweepAngle * i / steps));
  return r.sweepAngle === 360 ? arc.slice(0, -1) : [[0.5, 0.5], ...arc];
};
export const wedgeClip = (r) => `polygon(${wedgePoints(r).map(([x, y]) => `${x * 100}% ${y * 100}%`).join(",")})`;
export const wedgePath = (r, x = 0, y = 0, w = 1, h = 1) => {
  const at = (a) => {
    const [u, v] = wedgePoint(a);
    return `${x + u * w} ${y + v * h}`;
  };
  const start = at(r.startAngle);
  const rx = w / 2, ry = h / 2;
  if (r.sweepAngle === 360) {
    return `M ${start} A ${rx} ${ry} 0 1 1 ${at(r.startAngle + 180)} A ${rx} ${ry} 0 1 1 ${start} Z`;
  }
  return `M ${x + w / 2} ${y + h / 2} L ${start} A ${rx} ${ry} 0 ${r.sweepAngle > 180 ? 1 : 0} 1 ${at(r.startAngle + r.sweepAngle)} Z`;
};

// Only rectangles rotate; a circle keeps its axis-aligned box.
export const isContainer = (r) => r.shape === "container";
export const rotationOf = (r) => (r.shape !== "rect" ? 0 : wrapAngle(r.rotation));

// A container has no box of its own: it spans its parent and only groups its children (a `main`, a `feed`, a `list`).
export const normalize = (r) => {
  const num = (v, d) => (Number.isFinite(+v) ? Math.min(1, Math.max(0, +v)) : d);
  const container = isContainer(r);
  if (r.shape === "wedge" && !validWedge(r)) throw new Error("A wedge needs finite startAngle and sweepAngle greater than 0 and at most 360.");
  return {
    shape: container ? "container" : ["circle", "wedge"].includes(r.shape) ? r.shape : "rect",
    role: ROLES.includes(r.role) ? r.role : "group",
    ...(container
      ? { x: 0, y: 0, w: 1, h: 1 }
      : { x: num(r.x, 0), y: num(r.y, 0), w: Math.max(num(r.w, 1), 0.001), h: Math.max(num(r.h, 1), 0.001) }),
    ...(r.shape === "wedge" ? { startAngle: positiveAngle(r.startAngle), sweepAngle: r.sweepAngle } : {}),
    ...(r.shape !== "circle" && r.shape !== "wedge" && !container && wrapAngle(r.rotation) ? { rotation: wrapAngle(r.rotation) } : {}),
    label: typeof r.label === "string" ? r.label : "",
    ...(r.labelFormat === "html" ? { labelFormat: "html" } : {}),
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
  ...(rotationOf(r) ? { rotation: rotationOf(r) } : {}),
  ...(r.shape === "wedge" ? { startAngle: r.startAngle, sweepAngle: r.sweepAngle } : {}),
  label: r.label,
  ...(r.labelFormat === "html" ? { labelFormat: "html" } : {}),
  ...(cleanTags(r.tags).length ? { tags: cleanTags(r.tags) } : {}),
  children: r.children.map(strip),
});

// ---- Rotation geometry ----
// A rotated region turns about the centre of its (unrotated) box, and so do its children. Boxes stay in
// "flat" pixel space (each child is placed against its parent's unrotated box); `m` is the affine
// [a, b, c, d, e, f] that carries flat points to the rendered position.
export const IDENTITY = [1, 0, 0, 1, 0, 0];
export const compose = (p, q) => [
  p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1],
  p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3],
  p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5],
];
export const apply = (m, x, y) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
export const invert = (m) => {
  const det = m[0] * m[3] - m[1] * m[2];
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
};
export const rotateAbout = (cx, cy, deg) => {
  const t = deg * Math.PI / 180, cos = Math.cos(t), sin = Math.sin(t);
  return [cos, sin, -sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy];
};

// The flat box and rendered transform of `region` inside `parent` ({ x, y, w, h, m }).
export const placeRegion = (region, parent) => {
  const box = {
    x: parent.x + region.x * parent.w, y: parent.y + region.y * parent.h,
    w: region.w * parent.w, h: region.h * parent.h,
  };
  const angle = rotationOf(region);
  box.m = angle ? compose(parent.m, rotateAbout(box.x + box.w / 2, box.y + box.h / 2, angle)) : parent.m;
  return box;
};

export const cornersOf = (box) => [[0, 0], [1, 0], [1, 1], [0, 1]]
  .map(([u, v]) => apply(box.m, box.x + u * box.w, box.y + v * box.h));

const insideBox = (region, box, p) => {
  const q = apply(invert(box.m), p.x, p.y);
  if (region.shape === "container") return false;
  if (region.shape === "circle" || region.shape === "wedge") {
    const dx = (q.x - (box.x + box.w / 2)) / (box.w / 2), dy = (q.y - (box.y + box.h / 2)) / (box.h / 2);
    return insideRound(region, dx, dy);
  }
  return q.x >= box.x && q.x <= box.x + box.w && q.y >= box.y && q.y <= box.y + box.h;
};

// Deepest region under a point given in layer pixels (the topmost sibling wins).
// Containers are transparent: only their children can be hit.
export const hitRegion = (roots, px, py, width, height) => {
  const search = (list, parent) => {
    for (const r of [...list].reverse()) {
      const b = placeRegion(r, parent);
      if (isContainer(r)) {
        const inner = search(r.children, b);
        if (inner) return inner;
      } else if (insideBox(r, b, { x: px, y: py })) return search(r.children, b) || r;
    }
    return null;
  };
  return search(roots, { x: 0, y: 0, w: width, h: height, m: IDENTITY });
};

// A layer-pixel point as fractions of the innermost region along `path` (undone through its rotations).
// `w` and `h` are that region's unrotated size in pixels.
export const localPoint = (path, px, py, width, height) => {
  let box = { x: 0, y: 0, w: width, h: height, m: IDENTITY };
  for (const r of path) box = placeRegion(r, box);
  const q = apply(invert(box.m), px, py);
  return { x: (q.x - box.x) / box.w, y: (q.y - box.y) / box.h, w: box.w, h: box.h };
};
