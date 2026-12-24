import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chartTheme, tokensCssPath } from './hig-tokens.mjs';

const repository = new URL('../../../', import.meta.url);
const output = new URL('../public/chart-demo/', import.meta.url);

// There is only one playground implementation: the same HTML served by `npm run demo`
// is published with docs, with its ../dist/*.js imports bundled & minified into a single
// ESM file and its Geist references swapped for Bloxwap Sans/Mono.
await rm(output, { recursive: true, force: true });
await Promise.all([
  mkdir(new URL('demo/', output), { recursive: true }),
  mkdir(new URL('dist/', output), { recursive: true }),
]);
await cp(tokensCssPath, new URL('assets/hig-tokens.css', output)); // @bloxwap/hig/tokens/css, unmodified

const sourceHtml = await readFile(new URL('apps/playground/index.html', repository), 'utf8');
const distImportRe = /^[ \t]*import\s*\{([^}]+)\}\s*from\s*'\.\.\/dist\/([^']+)'\s*;\s*$/gm;
const reExports = [];
const bindings = [];
let firstImport = true;
const bundledHtml = sourceHtml.replace(distImportRe, (_match, specifiers, relPath) => {
  reExports.push(`export { ${specifiers.trim()} } from './${relPath}';`);
  for (const part of specifiers.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    bindings.push(trimmed.includes(' as ') ? trimmed.split(/\s+as\s+/)[1].trim() : trimmed);
  }
  if (firstImport) {
    firstImport = false;
    return '__PLAYGROUND_BUNDLE_IMPORT__';
  }
  return '';
});
if (reExports.length === 0) throw new Error('Expected ../dist/ imports in apps/playground/index.html.');
if (/\.\.\/dist\//.test(bundledHtml)) throw new Error('Unexpected unbundled ../dist/ reference in apps/playground/index.html.');

const entrySource = `${reExports.join('\n')}\n`;
const distDir = fileURLToPath(new URL('packages/chart/dist', repository));
const bundleOut = fileURLToPath(new URL('dist/playground.js', output));
const esbuildBin = fileURLToPath(new URL('node_modules/.bin/esbuild', repository));
if (existsSync(esbuildBin)) {
  const res = spawnSync(esbuildBin, [
    '--bundle', '--minify', '--format=esm', '--platform=browser', '--target=es2022',
    '--loader=js', `--outfile=${bundleOut}`,
  ], { cwd: distDir, input: entrySource, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`esbuild failed: ${res.stderr || res.stdout}`);
} else {
  const tmpEntry = fileURLToPath(new URL('dist/.playground-entry.mjs', output));
  await writeFile(tmpEntry, entrySource.replaceAll("from './", `from '${distDir}/`));
  try {
    const res = spawnSync('bun', ['build', tmpEntry, '--minify', '--target=browser', `--outfile=${bundleOut}`], { encoding: 'utf8' });
    if (res.status !== 0) throw new Error(`bun build failed: ${res.stderr || res.stdout}`);
  } finally {
    await rm(tmpEntry, { force: true });
  }
}

// An iframe cannot inherit the parent's Next.js font variables, so the demo ships its
// own copy of the upright Latin Bloxwap Sans/Mono faces. Companion scripts (CJK, Arabic, ...)
// and unused italic faces are omitted.
const fontPackage = new URL('../../../node_modules/@bloxwap/font/', import.meta.url);
const fontOutput = new URL('assets/bloxwap-font/', output);
const fontFiles = [
  'fonts/BloxwapSans/BloxwapSans-Variable.woff2',
  'fonts/BloxwapMono/BloxwapMono-Variable.woff2',
];
await Promise.all([
  ...fontFiles.map(async (rel) => {
    const dest = new URL(rel, fontOutput);
    await mkdir(new URL('.', dest), { recursive: true });
    await cp(new URL(rel, fontPackage), dest);
  }),
  cp(new URL('LICENSE', fontPackage), new URL('LICENSE', fontOutput)),
]);
const packageCss = await readFile(new URL('bloxwap-font.css', fontPackage), 'utf8');
const license = packageCss.split('\n').find((line) => line.includes('Open Font License'));
const faces = packageCss.match(/@font-face \{[^}]+\}/g)
  .filter((face) => fontFiles.some((rel) => face.includes(`./${rel}`)));
if (faces.length !== 2) throw new Error(`Expected 2 upright Latin Bloxwap Sans/Mono faces, found ${faces.length}.`);
await writeFile(new URL('bloxwap-font.css', fontOutput), `/*\n * Latin Bloxwap Sans and Mono, trimmed from @bloxwap/font/bloxwap-font.css by apps/docs/scripts/prepare-demo.mjs.\n${license}\n */\n${faces.join('\n')}\n`);

const SANS = '"Bloxwap Sans", system-ui, sans-serif';
const MONO = '"Bloxwap Mono", ui-monospace, monospace';
const demo = new URL('demo/index.html', output);
const html = bundledHtml
  .replace('__PLAYGROUND_BUNDLE_IMPORT__', `    import { ${bindings.join(', ')} } from '../dist/playground.js';`)
  .replace('<style>', `<link rel="stylesheet" href="../assets/hig-tokens.css" /><link rel="stylesheet" href="../assets/bloxwap-font/bloxwap-font.css" /><style>
    /* SDK chrome (header, rails, menus, dialogs): doubled class outranks the injected TOOLBAR_CSS. */
    body { background: var(--hig-surface); color: var(--hig-text); }
    body:not(.light) .cts-theme.cts-theme { --cts-bg: var(--hig-background); --cts-panel: var(--hig-surface); --cts-panel-raised: var(--hig-nested); --cts-edge: var(--hig-border); --cts-idle: var(--hig-muted); --cts-muted: var(--hig-faint); --cts-hover: var(--hig-text); --cts-accent: var(--hig-action); --cts-on-accent: var(--hig-onAction); }
    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition: none !important; animation: none !important; } }
    .cts-theme.cts-theme { --cts-font: ${SANS}; --cts-mono: ${MONO}; }`)
  .replace(/@font-face \{[^}]+\}/g, '')
  .replace('../assets/fonts/Geist-Regular.woff2', '../assets/bloxwap-font/fonts/BloxwapSans/BloxwapSans-Variable.woff2')
  .replace('../assets/fonts/GeistMono-Regular.woff2', '../assets/bloxwap-font/fonts/BloxwapMono/BloxwapMono-Variable.woff2')
  .replaceAll("'Geist'", "'Bloxwap Sans'")
  .replaceAll('12px "Geist"', '12px "Bloxwap Sans"')
  .replaceAll('12px "Geist Mono"', '12px "Bloxwap Mono"')
  // Canvas text: the bloxwapDark preset uses system-ui for all three families.
  .replace('config: defineConfig({', `config: defineConfig({ ...${JSON.stringify(chartTheme)},`);
const themedHtml = html.replace("presetChartTheme('bloxwapDark')", `presetChartTheme(${JSON.stringify(chartTheme)})`);
if (/Geist/.test(themedHtml)) throw new Error('The docs chart demo still references Geist.');
await writeFile(demo, themedHtml);
console.log('Prepared the complete chart demo for the documentation site.');
