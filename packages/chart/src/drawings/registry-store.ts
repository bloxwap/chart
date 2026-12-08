/**
 * Empty drawing registry store (zero drawing imports for tree-shaking).
 *
 * @module
 */

import type { DrawingDef } from './types.js';

/** A mutable registry of drawing definitions keyed by name. */
export class DrawingRegistry {
  private readonly defs = new Map<string, DrawingDef>();

  /** Registers (or replaces) a definition. Returns `this` for chaining. */
  register(def: DrawingDef): this {
    this.defs.set(def.name, def);
    return this;
  }

  /** Looks up a definition by name. */
  get(name: string): DrawingDef | undefined {
    return this.defs.get(name);
  }

  /** True when `name` is registered. */
  has(name: string): boolean {
    return this.defs.has(name);
  }

  /** Removes a definition; returns whether it existed. */
  unregister(name: string): boolean {
    return this.defs.delete(name);
  }

  /** All registered names. */
  names(): string[] {
    return [...this.defs.keys()];
  }
}
