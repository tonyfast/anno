import { el } from "./dom.js";

// ARIA roles offered for a region.
export const ROLE_GROUPS = [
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

export const ROLES = ROLE_GROUPS.flatMap(([, roles]) => roles);

export const fillRoleSelect = (select, value) => {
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

export const roleOptions = () =>
  ROLE_GROUPS.map(([name, roles]) =>
    `<optgroup label="${name}">${roles.map((r) => `<option value="${r}">${r}</option>`).join("")}</optgroup>`).join("");
