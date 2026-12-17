/**
 * Parameter parsing shared by the built-in studies.
 *
 * @module
 */

import type { IndicatorDef, IndicatorStyleDef } from './types.js';

/** Integer length input definition shared across built-in studies. */
export function intInput(key: string, label: string, min = 1, max?: number): {
  readonly key: string;
  readonly label: string;
  readonly min: number;
  readonly max?: number;
  readonly step: number;
  readonly integer: boolean;
} {
  return max === undefined ? { key, label, min, step: 1, integer: true } : { key, label, min, max, step: 1, integer: true };
}

/** Style entry shorthand shared across built-in studies. */
export function styleDef<K extends IndicatorStyleDef['kind']>(
  key: string,
  label: string,
  colorIndex: number,
  kind: K,
): { readonly key: string; readonly label: string; readonly colorIndex: number; readonly kind: K };
export function styleDef(
  key: string,
  label: string,
  colorIndex: number,
): { readonly key: string; readonly label: string; readonly colorIndex: number };
export function styleDef(
  key: string,
  label: string,
  colorIndex: number,
  kind?: IndicatorStyleDef['kind'],
): IndicatorStyleDef {
  return kind === undefined ? { key, label, colorIndex } : { key, label, colorIndex, kind };
}

/** A whole-number length: floored and at least `min`; `fallback` when missing or non-finite. */
export function lengthParam(params: Record<string, number>, key: string, fallback: number, min = 1): number {
  const value = params[key];
  return value !== undefined && Number.isFinite(value) ? Math.max(min, Math.floor(value)) : fallback;
}

/** A real-valued parameter; `fallback` when missing or non-finite. */
export function numberParam(params: Record<string, number>, key: string, fallback: number): number {
  const value = params[key];
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

/**
 * Params for one indicator instance: non-finite values fall back to
 * `defaultParams`, then each declared input is clamped to `min`/`max` and
 * rounded when `integer`, matching the indicators dialog.
 */
export function normalizeIndicatorParams(
  def: Pick<IndicatorDef, 'defaultParams' | 'inputs'>,
  params: Record<string, number> | undefined,
): Record<string, number> {
  const next: Record<string, number> = { ...def.defaultParams, ...params };
  for (const input of def.inputs ?? []) {
    const value = next[input.key];
    if (value === undefined || !Number.isFinite(value)) {
      const fallback = def.defaultParams[input.key];
      if (fallback === undefined) delete next[input.key];
      else next[input.key] = fallback;
      continue;
    }
    let clamped = input.integer === true ? Math.round(value) : value;
    if (input.min !== undefined) clamped = Math.max(input.min, clamped);
    if (input.max !== undefined) clamped = Math.min(input.max, clamped);
    next[input.key] = clamped;
  }
  return next;
}
