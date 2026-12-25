/** Fixed, bounded atlas for the footprint's 10px bid×ask labels. */
import type { ChartCanvas, Canvas2DLike } from '../../dom.js';

const GLYPHS = '0123456789.KM×-';
const CELL = 24;
const GLYPH_LUT = /*#__PURE__*/ (() => {
  const lut = new Int8Array(256).fill(-1);
  for (let i = 0; i < GLYPHS.length; i++) lut[GLYPHS.charCodeAt(i)] = i;
  return lut;
})();

export class GlyphAtlas {
  readonly canvas: ChartCanvas;
  private readonly ctx: Canvas2DLike;
  private widths: number[] = [];
  private ratio = 0;

  private constructor(canvas: ChartCanvas, ctx: Canvas2DLike) {
    this.canvas = canvas;
    this.ctx = ctx;
  }

  static create(canvas: ChartCanvas): GlyphAtlas | null {
    const ctx = canvas.getContext('2d');
    return ctx === null ? null : new GlyphAtlas(canvas, ctx);
  }

  /** Re-rasterizes only when the backing pixel ratio changes. */
  prepare(ratio: number): boolean {
    const r = Number.isFinite(ratio) ? Math.min(8, Math.max(0.5, ratio)) : 1;
    if (r === this.ratio) return false;
    this.ratio = r;
    const cell = Math.ceil(CELL * r);
    this.canvas.width = cell * GLYPHS.length;
    this.canvas.height = cell;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.font = `${10 * r}px sans-serif`;
    this.ctx.fillStyle = '#ffffff';
    this.ctx.textAlign = 'left';
    this.ctx.textBaseline = 'middle';
    this.widths = [];
    for (let i = 0; i < GLYPHS.length; i++) {
      const glyph = GLYPHS[i]!;
      this.widths.push(this.ctx.measureText(glyph).width / r);
      this.ctx.fillText(glyph, i * cell + 2 * r, cell / 2);
    }
    return true;
  }

  /** Emits centered, middle-aligned glyph quads; unsupported text emits none. */
  draw(text: string, x: number, y: number,
    emit: (x: number, y: number, width: number, height: number, u: number, du: number) => void): boolean {
    const len = text.length;
    let total = 0;
    for (let i = 0; i < len; i++) {
      const idx = GLYPH_LUT[text.charCodeAt(i)];
      if (!(idx! >= 0)) return false;
      total += this.widths[idx!]!;
    }
    const cell = this.canvas.height / this.ratio;
    const du = 1 / GLYPHS.length;
    let left = x - total / 2;
    const top = y - cell / 2;
    for (let i = 0; i < len; i++) {
      const idx = GLYPH_LUT[text.charCodeAt(i)]!;
      emit(left - 2, top, cell, cell, idx * du, du);
      left += this.widths[idx]!;
    }
    return true;
  }

  dispose(): void {
    this.canvas.width = 0;
    this.canvas.height = 0;
  }
}
