/**
 * Pure mutable registry of series draw functions (without built-in series
 * renderer imports so lean core builds tree-shake unused series types).
 *
 * @module
 */

import type { SeriesDrawFn } from './types.js';

/** A mutable registry of series draw functions keyed by type string. */
export class SeriesRegistry {
  private readonly fns = new Map<string, SeriesDrawFn>();

  /** Registers (or replaces) a draw function. Returns `this` for chaining. */
  register(type: string, drawFn: SeriesDrawFn): this {
    this.fns.set(type, drawFn);
    return this;
  }

  /** Looks up a draw function by type string. */
  get(type: string): SeriesDrawFn | undefined {
    return this.fns.get(type);
  }

  /** True when `type` is registered. */
  has(type: string): boolean {
    return this.fns.has(type);
  }

  /** Removes a draw function; returns whether it existed. */
  unregister(type: string): boolean {
    return this.fns.delete(type);
  }

  /** All registered type strings. */
  names(): string[] {
    return [...this.fns.keys()];
  }
}
