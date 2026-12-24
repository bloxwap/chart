/**
 * Minimal shared UI style primitives (`.cts-theme` variables and `.cts-touch`
 * behavior). Split out from `./styles.js` so lightweight standalone helpers
 * (`attachTouchGestures`, `createScaleButtons`) do not bundle the full 20 KB
 * {@link import('./styles.js').TOOLBAR_CSS}.
 *
 * @internal
 * @module
 */

import type { UIDocument, UIElement } from './host.js';

/** Marker attribute on the minimal `.cts-theme` token `<style>` element. */
export const BASE_THEME_STYLE_MARKER = 'data-chart-ts-theme';

/** Marker attribute on the minimal touch-behavior `<style>` element. */
export const TOUCH_STYLE_MARKER = 'data-chart-ts-touch';

/** Shared `.cts-theme` custom properties and base resets. */
export const BASE_THEME_CSS: string = `.cts-theme { box-sizing: border-box; --cts-bg: #0a0a0a; --cts-panel: #171717; --cts-panel-raised: #262626; --cts-edge: #262626; --cts-idle: #a1a1a1; --cts-muted: #949494; --cts-hover: #fafafa; --cts-accent: #2962ff; --cts-accent-soft: rgba(41, 98, 255, 0.18); --cts-on-accent: #ffffff; --cts-favorite: #f7b500; --cts-overlay: rgba(23, 23, 23, 0.9); --cts-shadow: 0 8px 24px rgba(0, 0, 0, 0.45); --cts-radius-sm: 4px; --cts-radius-md: 8px; --cts-ease: cubic-bezier(0.2, 0.8, 0.2, 1); --cts-font: 'Geist', system-ui, -apple-system, 'Segoe UI', sans-serif; --cts-mono: 'Geist Mono', ui-monospace, 'SF Mono', Menlo, monospace; font: 13px/1.4 var(--cts-font); color: var(--cts-idle); -webkit-font-smoothing: antialiased; }
.cts-theme.cts-light { --cts-bg: #f5f7fa; --cts-panel: #ffffff; --cts-panel-raised: #f0f3fa; --cts-edge: #d8dee6; --cts-idle: #5a6472; --cts-muted: #637085; --cts-hover: #131722; --cts-accent-soft: rgba(41, 98, 255, 0.12); --cts-overlay: rgba(255, 255, 255, 0.94); --cts-shadow: 0 8px 24px rgba(15, 23, 42, 0.15); }
.cts-theme *, .cts-theme *::before, .cts-theme *::after { box-sizing: border-box; }
.cts-theme svg { display: block; flex: none; }
.cts-theme button { font: inherit; } `;

/** Touch-gesture canvas rule. */
export const TOUCH_CSS: string = `.cts-touch { touch-action: none; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; -webkit-tap-highlight-color: transparent; }`;

/** Injects `css` into `doc.head` once under `marker`; returns the `<style>` element. */
export function injectStyleBlock(doc: UIDocument, marker: string, css: string): UIElement {
  const existing = doc.head.querySelector(`style[${marker}]`) as UIElement | null;
  if (existing !== null) return existing;
  const style = doc.createElement('style');
  style.setAttribute(marker, '');
  style.textContent = css;
  doc.head.append(style);
  return style;
}

/** Injects {@link BASE_THEME_CSS} into `doc` once for standalone controls without toolbar menus. */
export function injectBaseThemeStyles(doc: UIDocument): UIElement {
  return injectStyleBlock(doc, BASE_THEME_STYLE_MARKER, BASE_THEME_CSS);
}

/** Injects {@link TOUCH_CSS} into `doc` once for standalone touch gestures. */
export function injectTouchStyles(doc: UIDocument): UIElement {
  return injectStyleBlock(doc, TOUCH_STYLE_MARKER, TOUCH_CSS);
}
