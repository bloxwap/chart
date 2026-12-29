import type { ThemeName } from '../themes.js';
import type { UIDocument, UIElement } from './host.js';
import { ICON_MONITOR, ICON_MOON, ICON_SUN } from './icon-bodies.js';
import { Flyouts, menuLabel, setButtonSvgIcon, svgIconButton } from './menu-core.js';
import { menuControls } from './menu-controls.js';

export type ThemeMode = ThemeName | 'system';

export interface ThemeControlOptions {
  document: UIDocument;
  flyouts: Flyouts;
  /** Initial user selection. Default 'system'. */
  theme?: ThemeMode;
  /** Host-controlled theme. Omits the day/night/system control and ignores system changes. */
  lockedTheme?: ThemeName;
  /** Applies the resolved theme to the chart and host UI, including on creation. */
  onChange(theme: ThemeName): void;
  /** Optional persistence hook; only called for user selections. */
  onSelect?(mode: ThemeMode): void;
}

export interface ThemeControl {
  /** Append to the host toolbar when non-null. Locked controls have no button or menu. */
  readonly element: UIElement | null;
  /** Host updates are allowed while locked; 'system' is ignored when locked. */
  setTheme(theme: ThemeMode): void;
  destroy(): void;
}

const MODES = [['light', 'Light', ICON_SUN], ['dark', 'Dark', ICON_MOON], ['system', 'System', ICON_MONITOR]] as const;

/** A theme picker that can be removed entirely for an embedded, host-themed chart. */
export function createThemeControl(options: ThemeControlOptions): ThemeControl {
  const { document: doc, flyouts } = options;
  const locked = options.lockedTheme !== undefined;
  let mode: ThemeMode = options.lockedTheme ?? options.theme ?? 'system';
  const query = locked ? undefined : doc.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');
  const button = locked ? null : svgIconButton(doc, ICON_MONITOR, 'Theme', 20);
  const menu = locked ? null : flyouts.create();
  const items: UIElement[] = [];
  const cleanups: (() => void)[] = [];
  const { dropdown, radioItem } = menuControls(doc, flyouts, cleanups);
  const apply = (): void => {
    options.onChange(mode === 'system' ? (query?.matches ? 'dark' : 'light') : mode);
    if (button !== null) MODES.forEach(([value, label, iconBody], i) => {
      items[i].classList.toggle('cts-active', value === mode);
      items[i].setAttribute('aria-checked', String(value === mode));
      if (value === mode) {
        setButtonSvgIcon(button, iconBody, 20);
        button.title = `Theme: ${label}`;
        button.setAttribute('aria-label', button.title);
      }
    });
  };
  if (menu !== null && button !== null) {
    menu.append(menuLabel(doc, 'Theme'));
    for (const [value, label, iconBody] of MODES) {
      items.push(radioItem(menu, button, label, iconBody, () => {
        mode = value;
        options.onSelect?.(mode);
        apply();
      }));
    }
    dropdown(button, menu, items);
    cleanups.push(flyouts.hover(button, menu));
  }
  const systemChanged = (): void => { if (mode === 'system') apply(); };
  query?.addEventListener?.('change', systemChanged);
  apply();
  return {
    element: button,
    setTheme(theme) {
      if (locked && theme === 'system') return;
      mode = theme; apply();
    },
    destroy() {
      query?.removeEventListener?.('change', systemChanged);
      if (flyouts.open === menu) flyouts.close();
      for (const cleanup of cleanups) cleanup();
      button?.remove(); menu?.remove();
    },
  };
}
