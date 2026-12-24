import localFont from 'next/font/local';
import './fonts-italic';

// Load only the Latin variable faces from @bloxwap/font (normal + non-preloaded italic).
// This English-only docs site omits the 18 unused companion-script WOFF2 files (CJK, Arabic,
// Hebrew, Armenian, Georgian) and their 41 KB stylesheet from the static export.
export const BloxwapSans = localFont({
  src: [{ path: '../../../node_modules/@bloxwap/font/fonts/BloxwapSans/BloxwapSans-Variable.woff2', weight: '100 900' }],
  variable: '--font-bloxwap-sans',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['ui-rounded', 'system-ui', 'sans-serif'],
});

export const BloxwapMono = localFont({
  src: [{ path: '../../../node_modules/@bloxwap/font/fonts/BloxwapMono/BloxwapMono-Variable.woff2', weight: '100 900' }],
  variable: '--font-bloxwap-mono',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
});
