/**
 * Annotation and icon tools: text, anchored text, note, anchored note,
 * price note, pin, table, callout, comment, price label, signpost, flag
 * mark, image, emoji, sticker, icon.
 *
 * @module
 */

import { drawing } from './define.js';
import type { DrawingMeta, DrawPrimitive } from './types.js';
import { clampIndex, poly, seg, spansPlot, text, type FullView, type Pt, ellipse, rect } from './geom.js';

/** `meta.text`, or `fallback` when empty. */
function body(meta: DrawingMeta, fallback: string): string {
  return meta.text === '' ? fallback : meta.text;
}

/** Plain text at a data point. */
export const textDrawing = /*#__PURE__*/ drawing('text', 1, ([a], _v, _pts, meta) => [text(body(meta, 'Text'), a!, { font: 'sans', size: 14 })], { wantsText: true });

/** Text pinned to a screen position (survives scrolling/zooming). */
export const anchoredTextDrawing = /*#__PURE__*/ drawing('anchored-text', 1, ([a], _v, _pts, meta) => [text(body(meta, 'Text'), a!, { font: 'sans', size: 14 })], { anchored: true, wantsText: true });

/** A marker dot at `at` with a note box above it. */
function noteAt(at: Pt, value: string): DrawPrimitive[] {
  return [
    seg(at, { x: at.x, y: at.y - 14 }),
    ellipse(at.x, at.y, 4, 4, { fill: true, fillAlpha: 1 }),
    text(value, { x: at.x, y: at.y - 14 }, { align: 'center', baseline: 'bottom', bg: true, font: 'sans', pad: 6 }),
  ];
}

/** Note: a marker with a text box, attached to a data point. */
export const noteDrawing = /*#__PURE__*/ drawing('note', 1, ([a], _v, _pts, meta) => noteAt(a!, body(meta, 'Note')), { wantsText: true });

/** Note pinned to a screen position. */
export const anchoredNoteDrawing = /*#__PURE__*/ drawing('anchored-note', 1, ([a], _v, _pts, meta) => noteAt(a!, body(meta, 'Note')), { anchored: true, wantsText: true });

/** Price note (2 points): a leader line from the priced point to a label with that price. */
export const priceNoteDrawing = /*#__PURE__*/ drawing('price-note', 2, ([a, b], v, pts) => [
    seg(a!, b!),
    ellipse(a!.x, a!.y, 3, 3, { fill: true, fillAlpha: 1 }),
    text(v.formatPrice(pts[0]!.price), b!, { align: b!.x >= a!.x ? 'left' : 'right', bg: true, inside: spansPlot(a!.x, b!.x, v.width) }),
  ]);

/** Pin: a map-pin glyph; its text shows beside it. */
export const pinDrawing = /*#__PURE__*/ drawing('pin', 1, ([a], _v, _pts, meta) => [
    poly([a!, { x: a!.x - 7, y: a!.y - 14 }, { x: a!.x + 7, y: a!.y - 14 }], { closed: true, fill: true, fillAlpha: 1 }),
    ellipse(a!.x, a!.y - 18, 8, 8, { fill: true, fillAlpha: 1 }),
    ellipse(a!.x, a!.y - 18, 3, 3, { fill: '#ffffff', fillAlpha: 1, noStroke: true }),
    ...(meta.text === '' ? [] : [text(meta.text, { x: a!.x + 12, y: a!.y - 18 }, { bg: true, font: 'sans' })]),
  ], { wantsText: true });

/** Approximate advance of `s` at `size` px (sans, averaged). */
function textWidth(s: string, size: number): number {
  return s.length * size * 0.6;
}

/** Bounds on table annotation dimensions to prevent quadratic allocation. */
const MAX_TABLE_ROWS = 100;
const MAX_TABLE_COLS = 50;
const MAX_TABLE_CELLS = 1_000;

/** Table: rows split on newlines, cells on `|`; the first row is the header. */
export const tableDrawing = /*#__PURE__*/ drawing('table', 1, ([a], _v, _pts, meta) => {
    const rawRows = body(meta, 'Metric|Value\nOpen|—\nClose|—')
      .split('\n', MAX_TABLE_ROWS)
      .map((r) => r.split('|', MAX_TABLE_COLS));
    let cols = 1;
    for (const row of rawRows) if (row.length > cols) cols = row.length;
    const rows = rawRows.slice(0, Math.max(1, Math.floor(MAX_TABLE_CELLS / cols)));
    const size = 12;
    const rowH = size + 10;
    const widths: number[] = [];
    for (let c = 0; c < cols; c++) {
      let w = 40;
      for (const row of rows) {
        const cw = textWidth(row[c] ?? '', size) + 16;
        if (cw > w) w = cw;
      }
      widths.push(w);
    }
    const total = widths.reduce((s, w) => s + w, 0);
    const out: DrawPrimitive[] = [
      rect(a!.x, a!.y, total, rowH * rows.length, { fill: true, fillAlpha: 0.06 }),
      rect(a!.x, a!.y, total, rowH, { fill: true, fillAlpha: 0.25, noStroke: true }),
    ];
    for (let r = 1; r < rows.length; r++) out.push(seg({ x: a!.x, y: a!.y + r * rowH }, { x: a!.x + total, y: a!.y + r * rowH }, { alpha: 0.4 }));
    let x = a!.x;
    widths.forEach((w, c) => {
      if (c > 0) out.push(seg({ x, y: a!.y }, { x, y: a!.y + rowH * rows.length }, { alpha: 0.4 }));
      rows.forEach((row, r) => {
        out.push(text(row[c] ?? '', { x: x + 8, y: a!.y + r * rowH + rowH / 2 }, { font: 'sans', size, bold: r === 0 }));
      });
      x += w;
    });
    return out;
  }, { wantsText: true });

/** Callout (2 points): a text box at b with a pointer to a. */
export const calloutDrawing = /*#__PURE__*/ drawing('callout', 2, ([a, b], _v, _pts, meta) => [
    poly([a!, { x: b!.x - 6, y: b!.y }, { x: b!.x + 6, y: b!.y }], { closed: true, fill: true, fillAlpha: 1 }),
    text(body(meta, 'Callout'), b!, { align: 'center', bg: true, font: 'sans', pad: 8 }),
  ], { wantsText: true });

/** Comment: a speech bubble above the point with a tail down to it. */
export const commentDrawing = /*#__PURE__*/ drawing('comment', 1, ([a], _v, _pts, meta) => [
    poly([a!, { x: a!.x, y: a!.y - 16 }, { x: a!.x + 10, y: a!.y - 16 }], { closed: true, fill: true, fillAlpha: 1 }),
    text(body(meta, 'Comment'), { x: a!.x - 6, y: a!.y - 14 }, { baseline: 'bottom', bg: true, font: 'sans', pad: 8, radius: 10 }),
  ], { wantsText: true });

/** Price label: the point's price in a bubble pointing at it. */
export const priceLabelDrawing = /*#__PURE__*/ drawing('price-label', 1, ([a], v, pts) => [
    poly([a!, { x: a!.x - 5, y: a!.y - 10 }, { x: a!.x + 5, y: a!.y - 10 }], { closed: true, fill: true, fillAlpha: 1 }),
    text(v.formatPrice(pts[0]!.price), { x: a!.x, y: a!.y - 9 }, { align: 'center', baseline: 'bottom', bg: true }),
  ]);

/** Top of the bar at a data point (candle high when data exists, else the point). */
function barTop(v: FullView, index: number, fallback: number): number {
  const i = clampIndex(v.candles, index);
  return i < 0 ? fallback : Math.min(fallback, v.priceToY(v.candles[i]!.high));
}

/** Signpost: a pole rising from the bar with a rounded label on top. */
export const signpostDrawing = /*#__PURE__*/ drawing('signpost', 1, ([a], v, pts, meta) => {
    const top = barTop(v, pts[0]!.index, a!.y) - 6;
    return [
      seg({ x: a!.x, y: top }, { x: a!.x, y: top - 36 }, { width: 2 }),
      text(body(meta, 'Signpost'), { x: a!.x, y: top - 36 }, { align: 'center', baseline: 'bottom', bg: true, font: 'sans', radius: 10, pad: 6 }),
    ];
  }, { wantsText: true });

/** Flag mark: a pole with a filled flag at the point. */
export const flagMarkDrawing = /*#__PURE__*/ drawing('flag-mark', 1, ([a]) => [
    seg(a!, { x: a!.x, y: a!.y - 24 }, { width: 2 }),
    poly(
      [
        { x: a!.x, y: a!.y - 24 },
        { x: a!.x + 16, y: a!.y - 20 },
        { x: a!.x, y: a!.y - 14 },
      ],
      { closed: true, fill: true, fillAlpha: 1 },
    ),
  ]);

/** Image (2 points): the drawing's image fitted into the a–b box (a dashed placeholder until set). */
export const imageDrawing = /*#__PURE__*/ drawing('image', 2, ([a, b], _v, _pts, meta) => {
    const x = Math.min(a!.x, b!.x);
    const y = Math.min(a!.y, b!.y);
    const w = Math.abs(b!.x - a!.x);
    const h = Math.abs(b!.y - a!.y);
    if (meta.image === null) {
      return [
        rect(x, y, w, h, { dash: [4, 4], fill: true, fillAlpha: 0.05 }),
        text('Image', { x: x + w / 2, y: y + h / 2 }, { align: 'center', font: 'sans' }),
      ];
    }
    return [{ type: 'image', image: meta.image, x, y, w, h }];
  });

/** Emoji: a glyph centered on the point. */
export const emojiDrawing = /*#__PURE__*/ drawing('emoji', 1, ([a], _v, _pts, meta) => [text(body(meta, '😀'), a!, { align: 'center', font: 'sans', size: 28 })], { wantsText: true });

/** Sticker: a large glyph on a soft round badge. */
export const stickerDrawing = /*#__PURE__*/ drawing('sticker', 1, ([a], _v, _pts, meta) => [
    ellipse(a!.x, a!.y, 32, 32, { fill: true, fillAlpha: 0.18, noStroke: true }),
    text(body(meta, '🚀'), a!, { align: 'center', font: 'sans', size: 40 }),
  ], { wantsText: true });

/** Icon: a monochrome symbol in the drawing color. */
export const iconDrawing = /*#__PURE__*/ drawing('icon', 1, ([a], _v, _pts, meta) => [text(body(meta, '★'), a!, { align: 'center', font: 'sans', size: 24 })], { wantsText: true });

/** All annotation and icon tools, in toolbar order. */
export const ANNOTATION_DRAWINGS = [
  textDrawing,
  anchoredTextDrawing,
  noteDrawing,
  anchoredNoteDrawing,
  priceNoteDrawing,
  pinDrawing,
  tableDrawing,
  calloutDrawing,
  commentDrawing,
  priceLabelDrawing,
  signpostDrawing,
  flagMarkDrawing,
  imageDrawing,
  emojiDrawing,
  stickerDrawing,
  iconDrawing,
] as const;
