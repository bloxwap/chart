/**
 * Toolbar stylesheet facade. Keeps the full {@link TOOLBAR_CSS} export intact
 * while individual UI modules import {@link injectToolbarStyles} /
 * {@link injectSettingsStyles} from their dedicated modules for tree-shaking.
 *
 * @module
 */

import type { UIDocument, UIElement } from './host.js';
import { injectStyleBlock } from './base-styles.js';
import { SETTINGS_CSS, SETTINGS_STYLE_MARKER, injectSettingsStyles } from './settings-styles.js';
import { STYLE_MARKER, TOOLBAR_CORE_CSS, injectToolbarStyles } from './toolbar-styles.js';

export { STYLE_MARKER, SETTINGS_STYLE_MARKER, SETTINGS_CSS, TOOLBAR_CORE_CSS, injectToolbarStyles, injectSettingsStyles };

/** The complete toolbar stylesheet (toolbar + settings dialog). */
export const TOOLBAR_CSS: string = `${SETTINGS_CSS}\n${TOOLBAR_CORE_CSS}`;

/** Injects {@link TOOLBAR_CSS} into `doc` once; returns the `<style>` element. */
export function injectStyles(doc: UIDocument): UIElement {
  return injectStyleBlock(doc, STYLE_MARKER, TOOLBAR_CSS);
}
