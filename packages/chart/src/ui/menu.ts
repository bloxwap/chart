/**
 * Building blocks shared by every chart-ts toolbar: icon buttons with the
 * disclosure chevron, flyout menus with hover intent, and menu items. Hosts
 * use these for their own control rails so everything matches the drawing
 * toolbar.
 *
 * @module
 */

import { icon } from './icons.js';
import type { UIDocument, UIElement } from './host.js';
import {
  DISCLOSURE_SVG,
  Flyouts,
  HOVER_CLOSE_MS,
  HOVER_OPEN_MS,
  addCaret,
  applyButtonIcon,
  buildMenuItem,
  el,
  labelButton,
  makeIconButton,
  menuLabel,
  menuSeparator,
  requireWindow,
  setButtonLabel,
  setButtonSvgIcon,
  svgIconButton,
  svgMenuItem,
  type FlyoutPlacement,
  type MenuItemOptions,
} from './menu-core.js';

export {
  DISCLOSURE_SVG,
  Flyouts,
  HOVER_CLOSE_MS,
  HOVER_OPEN_MS,
  addCaret,
  el,
  labelButton,
  menuLabel,
  menuSeparator,
  requireWindow,
  setButtonLabel,
  setButtonSvgIcon,
  svgIconButton,
  svgMenuItem,
};
export type { FlyoutPlacement, MenuItemOptions };

/** A 36px icon button. */
export function iconButton(doc: UIDocument, iconName: string, title: string, size = 22): UIElement {
  return makeIconButton(doc, icon(iconName, size), title);
}

/** Swaps a button's icon, keeping its disclosure chevron. */
export function setButtonIcon(btn: UIElement, iconName: string, size = 22): void {
  applyButtonIcon(btn, `n:${iconName}:${size}`, icon(iconName, size));
}

/** A menu row: optional icon, label, meta text and check mark. */
export function menuItem(doc: UIDocument, options: MenuItemOptions): UIElement {
  return buildMenuItem(doc, options, options.icon !== undefined ? icon(options.icon, 20) : '');
}
