import createDOMPurify from "dompurify";

const purifiers = new WeakMap();
const allowedTags = ["b", "strong", "i", "em", "u", "s", "del", "ins", "sub", "sup", "code", "mark", "small", "span", "br"];

export const labelContent = (region) => {
  const label = region.label || "";
  if (region.labelFormat !== "html") return { text: label, html: null };
  const doc = document;
  const view = doc.defaultView;
  let purifier = purifiers.get(view);
  if (!purifier) {
    purifier = createDOMPurify(view);
    purifiers.set(view, purifier);
  }
  const fragment = purifier.sanitize(label, {
    ALLOWED_TAGS: allowedTags,
    ALLOWED_ATTR: [],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    FORBID_TAGS: ["script", "style", "svg", "math", "iframe", "object", "embed", "template", "form", "textarea", "select", "button"],
    RETURN_DOM_FRAGMENT: true,
  });
  const container = doc.createElement("div");
  container.appendChild(fragment);
  const text = (node) => node.nodeType === 3 ? node.data : node.nodeName === "BR" ? "\n" :
    Array.from(node.childNodes, text).join("");
  return { text: text(container), html: container.innerHTML };
};
