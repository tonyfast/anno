export const css = (node, styles) => Object.assign(node.style, styles);

export const el = (tag, attrs = {}, styles = {}) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  css(node, styles);
  return node;
};

// The current region is flagged with aria-current, on its table row and on the image.
export const markCurrent = (node, on) => {
  if (on) node.setAttribute("aria-current", "true");
  else node.removeAttribute("aria-current");
};

export const pct = (n) => `${(n * 100).toFixed(3)}%`;

// A short readable name: aria-label, alt, #id, or tag.class.
export const describeEl = (node) => {
  const tag = node.tagName.toLowerCase();
  const first = typeof node.className === "string" ? node.className.trim().split(/\s+/)[0] : "";
  return node.getAttribute("aria-label") || node.getAttribute("alt") || (node.id ? `${tag}#${node.id}` : first ? `${tag}.${first}` : tag);
};
