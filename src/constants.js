export const MIN_PX = 8;

export const MAX_LEVEL = 6;

export const NEW_REGION_ROLE = "presentation";

export const editingFontSize = (toolbarWidth, viewportWidth) => 12 * Math.min(2, Math.max(1, viewportWidth / (2 * toolbarWidth)));

export const COLORS = ["#e63946", "#2a9d8f", "#f4a261", "#457b9d", "#8e44ad", "#d4a017"];

export const depthColor = (depth) => COLORS[depth % COLORS.length];
