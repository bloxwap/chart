/**
 * Building blocks shared by every chart-ts toolbar: icon buttons with the
 * disclosure chevron, flyout menus with hover intent, and menu items. Hosts
 * use these for their own control rails so everything matches the drawing
 * toolbar.
 *
 * @module
 */

import { icon } from './icons.js';
import { ICON_CHECK, svgIcon } from './icon-bodies.js';
import { targetWithin, type UIDocument, type UIElement, type UIEvent, type UIWindow } from './host.js';

/** Muted disclosure chevron (4×8) shown beside every flyout button. */
export const DISCLOSURE_SVG: string =
  '<svg width="4" height="8" viewBox="0 0 4 8" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 1 3 4 1 7"/></svg>';

/** Hover-intent delay before a flyout opens (ms). */
export const HOVER_OPEN_MS = 120;
/** Grace period before a flyout closes after the pointer leaves (ms). */
export const HOVER_CLOSE_MS = 260;

/** Where {@link Flyouts.show} opens a menu: beside a rail button (default) or under a header button. */
export type FlyoutPlacement = 'right' | 'below';

/** The injected document's window; the UI needs it for timers. */
export function requireWindow(doc: UIDocument): UIWindow {
  if (doc.defaultView === null) throw new Error('chart-ts: the injected document has no window (defaultView)');
  return doc.defaultView;
}

/** Creates an element with an optional class and inner HTML. */
export function el(doc: UIDocument, tag: string, className = '', html?: string): UIElement {
  const node = doc.createElement(tag);
  if (className !== '') node.className = className;
  if (html !== undefined) node.innerHTML = html;
  return node;
}

function makeIconButton(doc: UIDocument, html: string, title: string): UIElement {
  const btn = el(doc, 'button', 'cts-btn', html);
  btn.title = title;
  btn.setAttribute('type', 'button');
  return btn;
}

/** A 36px icon button. */
export function iconButton(doc: UIDocument, iconName: string, title: string, size = 22): UIElement {
  return makeIconButton(doc, icon(iconName, size), title);
}

/** @internal Tree-shakeable {@link iconButton} taking a pre-imported icon body. */
export function svgIconButton(doc: UIDocument, body: string, title: string, size: number): UIElement {
  return makeIconButton(doc, svgIcon(body, size), title);
}

/** A 36px button showing a short mono text label (e.g. a timeframe). */
export function labelButton(doc: UIDocument, label: string, title: string): UIElement {
  const btn = el(doc, 'button', 'cts-btn', '<span class="cts-btn-label"></span>');
  setButtonLabel(btn, label);
  btn.title = title;
  btn.setAttribute('type', 'button');
  return btn;
}

/** Updates a {@link labelButton}'s text. */
export function setButtonLabel(btn: UIElement, label: string): void {
  (btn.querySelector('.cts-btn-label') as UIElement).textContent = label;
}

const buttonIcons = /*#__PURE__*/ new WeakMap<UIElement, string>();

function applyButtonIcon(btn: UIElement, key: string, html: string): void {
  if (buttonIcons.get(btn) === key) return;
  buttonIcons.set(btn, key);
  const caret = btn.querySelector('.cts-caret') as UIElement | null;
  btn.innerHTML = html;
  if (caret !== null) btn.append(caret);
}

/** Swaps a button's icon, keeping its disclosure chevron. */
export function setButtonIcon(btn: UIElement, iconName: string, size = 22): void {
  applyButtonIcon(btn, `n:${iconName}:${size}`, icon(iconName, size));
}

/** @internal Tree-shakeable {@link setButtonIcon} taking a pre-imported icon body. */
export function setButtonSvgIcon(btn: UIElement, body: string, size: number): void {
  applyButtonIcon(btn, `b:${body}:${size}`, svgIcon(body, size));
}

/** Appends the disclosure chevron to a button that opens a flyout. */
export function addCaret(doc: UIDocument, btn: UIElement): UIElement {
  const caret = el(doc, 'span', 'cts-caret', DISCLOSURE_SVG);
  btn.append(caret);
  return btn;
}

/** A section label inside a menu (`role="presentation"`: a `role="menu"` holds only items, groups and separators). */
export function menuLabel(doc: UIDocument, text: string): UIElement {
  const node = el(doc, 'div', 'cts-menu-label');
  node.setAttribute('role', 'presentation');
  node.textContent = text;
  return node;
}

/** A hairline separator inside a menu (`role="separator"`). */
export function menuSeparator(doc: UIDocument): UIElement {
  const node = el(doc, 'div', 'cts-menu-sep');
  node.setAttribute('role', 'separator');
  return node;
}

/** Options for {@link menuItem}. */
export interface MenuItemOptions {
  label: string;
  onClick: () => void;
  icon?: string;
  /** Right-aligned secondary text (shortcut, count). */
  meta?: string;
  /** Show a check mark while the item has `cts-active`. */
  tick?: boolean;
}

function buildMenuItem(doc: UIDocument, options: Omit<MenuItemOptions, 'icon'>, iconHtml: string): UIElement {
  const meta = options.meta !== undefined ? '<span class="cts-item-meta"></span>' : '';
  const tick = options.tick === true ? svgIcon(ICON_CHECK, 16).replace('<svg ', '<svg class="cts-tick" ') : '';
  const item = el(doc, 'button', 'cts-item', `${iconHtml}<span class="cts-item-label"></span>${meta}${tick}`);
  (item.querySelector('.cts-item-label') as UIElement).textContent = options.label;
  if (options.meta !== undefined) (item.querySelector('.cts-item-meta') as UIElement).textContent = options.meta;
  item.setAttribute('type', 'button');
  item.setAttribute('role', 'menuitem');
  item.addEventListener('click', options.onClick);
  return item;
}

/** A menu row: optional icon, label, meta text and check mark. */
export function menuItem(doc: UIDocument, options: MenuItemOptions): UIElement {
  return buildMenuItem(doc, options, options.icon !== undefined ? icon(options.icon, 20) : '');
}

/** @internal Tree-shakeable {@link menuItem} taking a pre-imported icon body. */
export function svgMenuItem(doc: UIDocument, options: Omit<MenuItemOptions, 'icon'> & { iconBody?: string }): UIElement {
  return buildMenuItem(doc, options, options.iconBody !== undefined ? svgIcon(options.iconBody, 20) : '');
}

/**
 * Owns a set of flyout menus rendered into a portal element: one open at a
 * time, positioned right of their anchor, with hover intent and outside
 * click dismissal.
 */
export class Flyouts {
  private current: UIElement | null = null;
  /** Buttons that get `cts-open` while their menu shows. */
  private readonly openers = new Set<UIElement>();
  private openTimer: number | undefined;
  private closeTimer: number | undefined;
  private readonly onDocPointerDown: (e: UIEvent) => void;
  private readonly win: UIWindow;
  /** Placement chosen in {@link create}; other menus open to the right. */
  private readonly placements = new WeakMap<UIElement, FlyoutPlacement>();
  /** The open menu's opener: its `cts-open` clears on close even when it was never registered. */
  private shownBy: UIElement | null = null;
  /** Openers whose `aria-expanded` follows their menu; see {@link trackExpanded}. */
  private readonly expandable = new WeakSet<UIElement>();

  constructor(
    private readonly doc: UIDocument,
    /** Element the menus are appended to (should carry `cts-theme`). */
    readonly portal: UIElement,
  ) {
    this.win = requireWindow(doc);
    this.onDocPointerDown = (e) => {
      if (this.current !== null && !targetWithin(e, '.cts-menu, .cts-more, .cts-group, .cts-flyout-btn')) this.close();
    };
    doc.addEventListener('pointerdown', this.onDocPointerDown);
  }

  /** The open menu, if any. */
  get open(): UIElement | null {
    return this.current;
  }

  /** Creates an empty menu in the portal, opening at `placement` (default `'right'`). */
  create(extraClass = '', placement: FlyoutPlacement = 'right'): UIElement {
    const menu = el(this.doc, 'div', `cts-menu ${extraClass}`.trim());
    menu.setAttribute('role', 'menu');
    this.placements.set(menu, placement);
    this.portal.append(menu);
    return menu;
  }

  /** Opens `menu` beside `anchor` (no-op when already open). */
  show(menu: UIElement, anchor: UIElement, opener: UIElement = anchor): void {
    this.cancelTimers();
    if (this.current === menu) return;
    this.close();
    const r = anchor.getBoundingClientRect();
    const viewport = this.win.innerHeight;
    menu.classList.add('cts-open');
    opener.classList.add('cts-open');
    this.expand(opener, true);
    this.current = menu;
    this.shownBy = opener;
    const menuH = menu.offsetHeight;
    const menuW = menu.offsetWidth;
    if (this.placements.get(menu) === 'below') {
      // Drop under the anchor, flipping above it when the viewport has no room below.
      const below = r.bottom + 4;
      const top = below + menuH + 8 > viewport ? Math.max(8, r.top - menuH - 4) : below;
      const left = this.win.innerWidth === undefined ? r.left
        : Math.max(8, Math.min(r.left, this.win.innerWidth - menuW - 8));
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
      return;
    }
    const top = Math.max(8, Math.min(r.top, viewport - menuH - 8));
    const left = this.win.innerWidth === undefined ? r.right + 8
      : Math.max(8, Math.min(r.right + 8, this.win.innerWidth - menuW - 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  /** Keeps `opener`'s `aria-expanded` in step with the menus it shows, however they close. */
  trackExpanded(opener: UIElement): void {
    this.expandable.add(opener);
    opener.setAttribute('aria-expanded', 'false');
  }

  private expand(opener: UIElement, open: boolean): void {
    if (this.expandable.has(opener)) opener.setAttribute('aria-expanded', String(open));
  }

  /** Opens `menu`, or closes it when it is already open. */
  toggle(menu: UIElement, anchor: UIElement, opener: UIElement = anchor): void {
    if (this.current === menu) this.close();
    else this.show(menu, anchor, opener);
  }

  /** Closes the open menu. */
  close(): void {
    this.cancelTimers();
    if (this.current === null) return;
    const menu = this.current;
    const opener = this.shownBy!;
    const refocus = menu.contains(this.doc.activeElement);
    menu.classList.remove('cts-open');
    this.current = null;
    opener.classList.remove('cts-open');
    this.expand(opener, false);
    this.shownBy = null;
    for (const opener of this.openers) opener.classList.remove('cts-open');
    if (refocus) opener.focus();
  }

  /**
   * Hover intent: pointing at `owner` opens `menu` after
   * {@link HOVER_OPEN_MS}; leaving both closes it after
   * {@link HOVER_CLOSE_MS}. Mouse only — touch uses clicks. Returns a listener cleanup.
   */
  hover(owner: UIElement, menu: UIElement, anchor: UIElement = owner, opener: UIElement = anchor): () => void {
    this.openers.add(opener);
    const leave = (e: UIEvent): void => {
      if (e.pointerType !== 'mouse') return;
      this.win.clearTimeout(this.openTimer);
      this.closeTimer = this.win.setTimeout(() => {
        if (this.current === menu) this.close();
      }, HOVER_CLOSE_MS);
    };
    const enter = (e: UIEvent): void => {
      if (e.pointerType !== 'mouse') return;
      this.cancelTimers();
      this.openTimer = this.win.setTimeout(() => this.show(menu, anchor, opener), HOVER_OPEN_MS);
    };
    const stay = (): void => this.cancelTimers();
    owner.addEventListener('pointerenter', enter);
    owner.addEventListener('pointerleave', leave);
    menu.addEventListener('pointerenter', stay);
    menu.addEventListener('pointerleave', leave);
    return () => {
      this.cancelTimers();
      owner.removeEventListener('pointerenter', enter);
      owner.removeEventListener('pointerleave', leave);
      menu.removeEventListener('pointerenter', stay);
      menu.removeEventListener('pointerleave', leave);
      this.openers.delete(opener);
    };
  }

  /** Wires a button to open `menu` on click/hover; returns a listener cleanup. */
  attach(btn: UIElement, menu: UIElement): () => void {
    btn.classList.add('cts-flyout-btn');
    addCaret(this.doc, btn);
    this.openers.add(btn);
    const click = (e: UIEvent): void => {
      e.stopPropagation();
      this.show(menu, btn);
    };
    btn.addEventListener('click', click);
    const detachHover = this.hover(btn, menu);
    return () => {
      if (this.current === menu) this.close();
      btn.removeEventListener('click', click);
      detachHover();
    };
  }

  /** Removes the document listener and pending timers. */
  destroy(): void {
    this.close();
    this.doc.removeEventListener('pointerdown', this.onDocPointerDown);
  }

  private cancelTimers(): void {
    this.win.clearTimeout(this.openTimer);
    this.win.clearTimeout(this.closeTimer);
  }
}
