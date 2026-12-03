export const MIN_PX = 8;

export const MAX_LEVEL = 6;

export const NEW_REGION_ROLE = "presentation";

export const editingFontSize = (toolbarWidth, viewportWidth) => 12 * Math.min(2, Math.max(1, viewportWidth / (2 * toolbarWidth)));

// Reading mode text is stepped like clamp(1em, fit, 6em) in .05em increments, where 1em is 12px.
export const READ_FONT = { base: 12, min: 1, max: 6, step: 0.05 };

// The largest size in [min, max] (stepped) for which `fits(size)` holds; the minimum if nothing fits.
export const fitFontSize = (fits, { min, max, step } = READ_FONT) => {
  let lo = 0;
  let hi = Math.round((max - min) / step);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(min + mid * step)) lo = mid;
    else hi = mid - 1;
  }
  return min + lo * step;
};

export const COLORS = ["#e63946", "#2a9d8f", "#f4a261", "#457b9d", "#8e44ad", "#d4a017"];

export const depthColor = (depth) => COLORS[depth % COLORS.length];
