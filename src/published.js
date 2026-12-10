import { validWedge } from "./model.js";

export const validateAnnoData = (data) => {
  const validRegions = (regions) => Array.isArray(regions) && regions.every((region) =>
    region && typeof region === "object" && !Array.isArray(region) &&
    (region.shape !== "wedge" || validWedge(region)) &&
    (region.children === undefined || validRegions(region.children)));
  if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.images) ||
      !data.images.every((entry) => entry && typeof entry.src === "string" && validRegions(entry.regions) &&
        (entry.role === undefined || typeof entry.role === "string") &&
          (entry.selectors === undefined || (Array.isArray(entry.selectors) && entry.selectors.every((c) => typeof c === "string"))))) {
    throw new Error("Expected anno JSON with an images array containing src and regions; other export formats are not supported.");
  }
  return data;
};

export const loadPublished = async (globalData, dataURL, dataId) => {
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
  return validateAnnoData(data);
};
