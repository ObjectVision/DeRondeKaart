/**
 * Responsive layout arithmetic for the component dashboard. Pure, so it is
 * testable without a DOM.
 */

/** Gap between grid cells, px — matches the `gap-3` the rows render with. */
export const ROW_GAP = 12;

/** Default narrowest column of a row, px, when the layout names none. */
export const DEFAULT_MIN_COLUMN_WIDTH = 220;

/**
 * How many columns a row can show at its current width: as many as fit at
 * `minWidth` each, never more than the row asks for and never fewer than one.
 * Before the row has been measured (`width` null or 0) the requested count is
 * used, so a wide screen renders right on the first frame.
 */
export function effectiveColumns(
  width: number | null,
  columns: number,
  minWidth: number,
  gap: number = ROW_GAP,
): number {
  if (!width || width <= 0) return columns;
  const fit = Math.floor((width + gap) / (minWidth + gap));
  return Math.max(1, Math.min(columns, fit));
}

/**
 * The width to draw a plot at: the container's, capped by the spec's own
 * `width` when it gives one. Null until the container has been measured.
 */
export function plotWidth(container: number | null, specWidth: number | undefined): number | null {
  if (!container || container <= 0) return specWidth ?? null;
  const available = Math.floor(container);
  return specWidth ? Math.min(specWidth, available) : available;
}
