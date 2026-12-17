/**
 * Pointer hit-testing against drawing primitives, used for selecting,
 * dragging and erasing drawings.
 *
 * @module
 */

import type { DrawPrimitive } from './types.js';
import { slideInside } from './geom.js';

/** Reusable cubic Bezier sample buffer (25 points × 2 coords); avoids per-probe allocation. */
const BEZIER_PTS = new Float64Array(50);

/** Axis-aligned bounding box of a drawing's primitives, including half-stroke widths. */
export interface PrimitiveBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

function dist2ToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  const rx = px - (x1 + t * dx);
  const ry = py - (y1 + t * dy);
  return rx * rx + ry * ry;
}

/** Distance from `(px, py)` to the segment `(x1, y1)–(x2, y2)`. */
export function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  return Math.sqrt(dist2ToSegment(px, py, x1, y1, x2, y2));
}

/** Even-odd point-in-polygon over flat `[x0, y0, …]` coordinates. */
function insidePolygon(pts: ArrayLike<number>, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i]!;
    const yi = pts[i + 1]!;
    const xj = pts[j]!;
    const yj = pts[j + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function nearPolyline(pts: ArrayLike<number>, closed: boolean, x: number, y: number, tol: number): boolean {
  const n = pts.length / 2;
  const segs = closed ? n : n - 1;
  const tol2 = tol * tol;
  for (let k = 0; k < segs; k++) {
    const i = k * 2;
    const j = ((k + 1) % n) * 2;
    if (dist2ToSegment(x, y, pts[i]!, pts[i + 1]!, pts[j]!, pts[j + 1]!) <= tol2) return true;
  }
  return false;
}

function textBox(prim: Extract<DrawPrimitive, { type: 'text' }>, width?: number): [number, number, number, number] {
  const size = prim.size ?? 12;
  let lineCount = 1;
  let maxChars = 0;
  let cur = 0;
  const s = prim.text;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 10) {
      if (cur > maxChars) maxChars = cur;
      cur = 0;
      lineCount++;
    } else {
      cur++;
    }
  }
  if (cur > maxChars) maxChars = cur;
  const w = maxChars * size * 0.6 + (prim.pad ?? 4) * 2;
  const h = lineCount * size * 1.3 + (prim.pad ?? 4) * 2;
  const align = prim.align ?? 'left';
  const anchored = align === 'left' ? prim.x : align === 'center' ? prim.x - w / 2 : prim.x - w;
  const left = prim.inside === true && width !== undefined ? slideInside(anchored, w, width) : anchored;
  const baseline = prim.baseline ?? 'middle';
  const top = baseline === 'top' ? prim.y : baseline === 'middle' ? prim.y - h / 2 : prim.y - h;
  return [left, top, left + w, top + h];
}

/**
 * Computes a conservative axis-aligned bounding box over `primitives`
 * (including stroke half-widths) so pointer hit-testing can reject
 * non-overlapping drawings in O(1).
 */
export function primitivesBounds(primitives: readonly DrawPrimitive[], width?: number): PrimitiveBounds {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x0: number, y0: number, x1: number, y1: number): void => {
    if (x0 < minX) minX = x0;
    if (y0 < minY) minY = y0;
    if (x1 > maxX) maxX = x1;
    if (y1 > maxY) maxY = y1;
  };
  for (let idx = 0; idx < primitives.length; idx++) {
    const p = primitives[idx]!;
    if (p.type === 'line') {
      const hw = (p.width ?? 1) / 2;
      add(Math.min(p.x1, p.x2) - hw, Math.min(p.y1, p.y2) - hw, Math.max(p.x1, p.x2) + hw, Math.max(p.y1, p.y2) + hw);
    } else if (p.type === 'rect' || p.type === 'image') {
      add(p.x, p.y, p.x + p.w, p.y + p.h);
    } else if (p.type === 'path') {
      const pts = p.points, hw = (p.width ?? 1) / 2;
      for (let i = 0; i < pts.length; i += 2) add(pts[i]! - hw, pts[i + 1]! - hw, pts[i]! + hw, pts[i + 1]! + hw);
    } else if (p.type === 'ellipse') {
      const rx = Math.max(p.rx, 1e-6), ry = Math.max(p.ry, 1e-6);
      add(p.cx - rx, p.cy - ry, p.cx + rx, p.cy + ry);
    } else if (p.type === 'bezier') {
      add(Math.min(p.x1, p.cx1, p.cx2, p.x2), Math.min(p.y1, p.cy1, p.cy2, p.y2),
        Math.max(p.x1, p.cx1, p.cx2, p.x2), Math.max(p.y1, p.cy1, p.cy2, p.y2));
    } else {
      const [x0, y0, x1, y1] = textBox(p, width);
      add(x0, y0, x1, y1);
    }
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Whether `(x, y)` hits `prim` within `tol` pixels. Filled shapes hit
 * anywhere inside; outlines hit near the stroke. Text and images hit
 * inside their (estimated) box; with the plot `width`, an `inside` label's
 * box slides into the plot as the renderer draws it.
 */
export function hitTest(prim: DrawPrimitive, x: number, y: number, tol: number, width?: number): boolean {
  switch (prim.type) {
    case 'line': {
      const r = tol + (prim.width ?? 1) / 2;
      return dist2ToSegment(x, y, prim.x1, prim.y1, prim.x2, prim.y2) <= r * r;
    }
    case 'rect': {
      const inside = x >= prim.x - tol && x <= prim.x + prim.w + tol && y >= prim.y - tol && y <= prim.y + prim.h + tol;
      if (!inside) return false;
      if (prim.fill !== undefined) return true;
      const x2 = prim.x + prim.w;
      const y2 = prim.y + prim.h;
      const tol2 = tol * tol;
      return dist2ToSegment(x, y, prim.x, prim.y, x2, prim.y) <= tol2
        || dist2ToSegment(x, y, x2, prim.y, x2, y2) <= tol2
        || dist2ToSegment(x, y, x2, y2, prim.x, y2) <= tol2
        || dist2ToSegment(x, y, prim.x, y2, prim.x, prim.y) <= tol2;
    }
    case 'path':
      if (prim.closed === true && prim.fill !== undefined && insidePolygon(prim.points, x, y)) return true;
      return nearPolyline(prim.points, prim.closed === true, x, y, tol + (prim.width ?? 1) / 2);
    case 'ellipse': {
      const rx = Math.max(prim.rx, 1e-6);
      const ry = Math.max(prim.ry, 1e-6);
      const nd = Math.hypot((x - prim.cx) / rx, (y - prim.cy) / ry);
      if (prim.fill !== undefined && nd <= 1) return true;
      return Math.abs(nd - 1) * Math.min(rx, ry) <= tol;
    }
    case 'bezier': {
      const minX = Math.min(prim.x1, prim.cx1, prim.cx2, prim.x2);
      const maxX = Math.max(prim.x1, prim.cx1, prim.cx2, prim.x2);
      const minY = Math.min(prim.y1, prim.cy1, prim.cy2, prim.y2);
      const maxY = Math.max(prim.y1, prim.cy1, prim.cy2, prim.y2);
      if (x < minX - tol || x > maxX + tol || y < minY - tol || y > maxY + tol) return false;
      for (let i = 0; i <= 24; i++) {
        const t = i / 24;
        const u = 1 - t;
        const u2 = u * u, t2 = t * t;
        BEZIER_PTS[i * 2] = u2 * u * prim.x1 + 3 * u2 * t * prim.cx1 + 3 * u * t2 * prim.cx2 + t2 * t * prim.x2;
        BEZIER_PTS[i * 2 + 1] = u2 * u * prim.y1 + 3 * u2 * t * prim.cy1 + 3 * u * t2 * prim.cy2 + t2 * t * prim.y2;
      }
      if (prim.fill !== undefined && insidePolygon(BEZIER_PTS, x, y)) return true;
      return nearPolyline(BEZIER_PTS, false, x, y, tol);
    }
    case 'text': {
      const [left, top, right, bottom] = textBox(prim, width);
      return x >= left - tol && x <= right + tol && y >= top - tol && y <= bottom + tol;
    }
    default:
      return x >= prim.x && x <= prim.x + prim.w && y >= prim.y && y <= prim.y + prim.h;
  }
}
