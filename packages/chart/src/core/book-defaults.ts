/**
 * Pure primitive default constants shared by `config.ts`, `core/heatmap.ts`,
 * and `core/inline-book.ts` so `config.ts` never pulls heatmap/inline-book
 * runtime classes into tree-shaken core bundles.
 *
 * @module
 */

/** Default wall-clock bucket width: at most one retained snapshot per second. */
export const DEFAULT_HEATMAP_BUCKET_MS = 1000;

/** Default retained buckets; at 1s buckets about eight minutes of book history. */
export const DEFAULT_HEATMAP_MAX_BUCKETS = 500;

/** Default levels kept per side per snapshot (best-first). */
export const DEFAULT_HEATMAP_MAX_LEVELS = 50;

/** Default ramp color at zero intensity. */
export const DEFAULT_HEATMAP_COLOR_LOW = '#2962ff';

/** Default ramp color at full intensity. */
export const DEFAULT_HEATMAP_COLOR_HIGH = '#ffd54f';

/** Default peak cell alpha at full intensity. */
export const DEFAULT_HEATMAP_OPACITY = 0.85;

/** Default cell alpha at zero intensity (the ramp fades out entirely). */
export const DEFAULT_HEATMAP_MIN_OPACITY = 0;

/**
 * One color stop of a custom heatmap gradient. A bare color string is placed
 * evenly by its index among the stops; `at` pins a stop to an intensity (0-1).
 * A stop color's own alpha scales the ramp's alpha there, so `rgba(...)`
 * stops can fade parts of the gradient.
 */
export type HeatmapStop = string | { readonly color: string; readonly at?: number };

/** Default intensity curve exponent; below 1 lifts small sizes (sqrt by default). */
export const DEFAULT_HEATMAP_GAMMA = 0.5;

/** Levels shown per side of the ladder by default. */
export const DEFAULT_INLINE_BOOK_MAX_LEVELS = 16;

/** Default bid color: the `'up'` token, following the theme's `series.upColor`. */
export const DEFAULT_INLINE_BOOK_BID_COLOR = 'up';

/** Default ask color: the `'down'` token, following the theme's `series.downColor`. */
export const DEFAULT_INLINE_BOOK_ASK_COLOR = 'down';

/** Default width in CSS pixels of the docked inline book pane. */
export const DEFAULT_INLINE_BOOK_WIDTH = 96;
