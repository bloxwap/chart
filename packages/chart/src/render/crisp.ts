/**
 * Device-pixel stroke coordinate snapping shared by `render/drawings.ts`
 * and `render/price-lines.ts` without coupling price lines to drawing rendering.
 *
 * @module
 */

/**
 * Snaps a coordinate so a stroke of `width` CSS px lands on whole device
 * pixels: odd device widths center on pixel middles, even ones on edges.
 */
export function crisp(v: number, width: number, pixelRatio: number): number {
  const device = Math.max(1, Math.round(width * pixelRatio));
  const scaled = v * pixelRatio;
  return (device % 2 === 1 ? Math.floor(scaled) + 0.5 : Math.round(scaled)) / pixelRatio;
}
