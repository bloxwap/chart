import localFont from 'next/font/local';

// Italic faces loaded separately so `preload: false` keeps them off initial loads
// while sharing the `BloxwapSans` / `BloxwapMono` family names with `./fonts.ts`.
const BloxwapSans = localFont({
  src: [{ path: '../../../node_modules/@bloxwap/font/fonts/BloxwapSans/BloxwapSans-Italic-Variable.woff2', weight: '100 900', style: 'italic' }],
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
});

const BloxwapMono = localFont({
  src: [{ path: '../../../node_modules/@bloxwap/font/fonts/BloxwapMono/BloxwapMono-Italic-Variable.woff2', weight: '100 900', style: 'italic' }],
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
});

export { BloxwapSans as BloxwapSansItalic, BloxwapMono as BloxwapMonoItalic };
