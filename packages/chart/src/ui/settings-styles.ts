/**
 * Settings & indicators dialog stylesheet (injected lazily when a dialog opens).
 *
 * @internal
 * @module
 */

import type { UIDocument, UIElement } from './host.js';
import { injectStyleBlock } from './base-styles.js';

/** Marker attribute on the lazily-injected settings/dialog `<style>` element. */
export const SETTINGS_STYLE_MARKER = 'data-chart-ts-ui-settings';

/** Settings & indicators dialog CSS rules. */
export const SETTINGS_CSS: string = `
.cts-settings { position: fixed; z-index: 1100; left: 60px; bottom: 12px; width: min(470px, calc(100vw - 72px)); max-height: min(820px, calc(100dvh - 24px)); display: flex; flex-direction: column; overflow: hidden; color: var(--cts-hover); background: var(--cts-panel); border: 1px solid var(--cts-edge); border-radius: 12px; color-scheme: dark; box-shadow: 0 16px 64px rgba(0, 0, 0, .38); }
.cts-settings.cts-light { color-scheme: light; }
.cts-settings [hidden] { display: none; }
.cts-settings-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 20px 20px 16px; }
.cts-settings h2 { font-size: 18px; font-weight: 500; margin: 0 0 5px; }
.cts-settings-head p { font-size: 12px; color: var(--cts-muted); margin: 0; }
.cts-settings-search { display: flex; align-items: center; flex: none; gap: 4px; margin: 0 20px 14px; padding: 0 6px 0 12px; border: 1px solid var(--cts-edge); border-radius: 7px; background: var(--cts-bg); }
.cts-settings-search:focus-within { border-color: var(--cts-accent); }
.cts-settings-search-input { flex: 1; width: 100%; min-width: 0; padding: 10px 0; border: 0; background: transparent; color: var(--cts-hover); font: inherit; }
.cts-settings-search-input::placeholder { color: var(--cts-muted); }
.cts-settings-search-input::-webkit-search-cancel-button { -webkit-appearance: none; }
.cts-settings .cts-settings-search-input:focus-visible { outline: none; }
.cts-settings-search .cts-btn { flex: none; width: 28px; height: 28px; }
.cts-settings-search-status { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.cts-settings-empty { padding: 30px 0; text-align: center; }
.cts-settings-empty p { margin: 0 0 8px; font-size: 14px; }
.cts-settings-empty small { color: var(--cts-muted); font-size: 12px; }
.cts-settings-nav { display: flex; gap: 4px; padding: 0 16px 12px; border-bottom: 1px solid var(--cts-edge); }
.cts-settings-tab { flex: 1; border: 0; border-radius: 6px; padding: 8px 6px; background: var(--cts-panel-raised); color: var(--cts-idle); cursor: pointer; white-space: nowrap; }
.cts-settings-tab:hover, .cts-settings-tab:focus-visible { background: var(--cts-accent-soft); color: var(--cts-hover); }
.cts-settings-body { overflow-y: auto; overscroll-behavior: contain; min-height: 0; padding: 0 20px 20px; scrollbar-width: thin; scrollbar-color: var(--cts-edge) transparent; }
.cts-settings-section { padding-top: 22px; }
.cts-settings-section + .cts-settings-section { margin-top: 20px; border-top: 1px solid var(--cts-edge); }
.cts-settings-section.cts-settings-first { margin-top: 0; border-top: 0; }
.cts-settings h3 { margin: 0 0 12px; color: var(--cts-muted); font-size: 11px; font-weight: 500; text-transform: uppercase; letter-spacing: .09em; }
.cts-settings h4 { margin: 20px 0 6px; font-size: 12px; color: var(--cts-muted); font-weight: 400; }
.cts-settings-row { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 6px 0; }
.cts-settings-caption { flex: 1; min-width: 0; }
.cts-settings-caption label { cursor: pointer; }
.cts-settings-caption small { display: block; color: var(--cts-muted); font-size: 11px; line-height: 1.5; margin-top: 3px; }
.cts-settings-check { width: 17px; height: 17px; margin: 0; accent-color: var(--cts-accent); cursor: pointer; flex: none; }
.cts-settings-colors { display: flex; gap: 8px; }
.cts-settings-color { display: block; width: 32px; height: 32px; border: 4px solid var(--cts-panel-raised); outline: 1px solid var(--cts-edge); border-radius: 7px; overflow: hidden; flex: none; }
.cts-settings-color input { width: 100%; height: 100%; padding: 0; opacity: 0; cursor: pointer; }
.cts-settings-color:focus-within { outline: 2px solid var(--cts-accent); }
.cts-settings-color.cts-disabled { opacity: .3; }
.cts-settings-color.cts-disabled input { cursor: default; }
.cts-settings-colors .cts-btn { width: 32px; height: 32px; }
.cts-settings-select, .cts-settings-input { width: 156px; min-width: 0; padding: 8px 10px; border: 1px solid var(--cts-edge); border-radius: 6px; background: var(--cts-bg); color: var(--cts-hover); font: inherit; color-scheme: dark; }
.cts-light .cts-settings-select, .cts-light .cts-settings-input { color-scheme: light; }
.cts-settings-input:disabled { opacity: .4; }
.cts-settings input:focus-visible, .cts-settings select:focus-visible, .cts-settings button:focus-visible { outline: 2px solid var(--cts-accent); outline-offset: 2px; }
.cts-settings-footer { display: flex; align-items: center; justify-content: space-between; border-top: 1px solid var(--cts-edge); padding: 12px 20px; }
.cts-settings-footer button { padding: 8px 16px; border-radius: 6px; cursor: pointer; }
.cts-settings-reset { color: var(--cts-idle); background: transparent; border: 1px solid var(--cts-edge); }
.cts-settings-done { color: var(--cts-on-accent); background: var(--cts-accent); border: 1px solid var(--cts-accent); }
.cts-price-plus { position: absolute; z-index: 5; pointer-events: auto; width: 24px; height: 24px; border: 1px solid var(--cts-edge); border-radius: 50%; background: var(--cts-panel); color: var(--cts-hover); cursor: pointer; font-size: 18px !important; line-height: 20px; padding: 0; }
@media (max-width: 540px) { .cts-settings { left: 8px; bottom: 8px; width: calc(100vw - 16px); max-height: calc(100dvh - 16px); }  .cts-settings-head { padding: 16px; }  .cts-settings-search { margin-inline: 16px; }  .cts-settings-body { padding: 0 16px 16px; }  .cts-settings-select, .cts-settings-input { width: 132px; } }`;

/** Injects {@link SETTINGS_CSS} into `doc` once. */
export function injectSettingsStyles(doc: UIDocument): UIElement {
  return injectStyleBlock(doc, SETTINGS_STYLE_MARKER, SETTINGS_CSS);
}
