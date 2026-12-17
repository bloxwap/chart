/**
 * Empty indicator registry store (zero indicator imports for tree-shaking).
 *
 * @module
 */

import type { IndicatorDef } from './types.js';

/** A mutable registry of indicator definitions keyed by name. */
export class IndicatorRegistry {
  private readonly defs = new Map<string, IndicatorDef>();

  /** Registers (or replaces) a definition. Returns `this` for chaining. */
  register(def: IndicatorDef): this {
    this.defs.set(def.name, def);
    return this;
  }

  /** Looks up a definition by name. */
  get(name: string): IndicatorDef | undefined {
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
