/**
 * Runs the test suite with Longest-Processing-Time-first (LPT) scheduling.
 *
 * Modes:
 * - default: `--experimental-test-coverage` enforcing 100% line/branch/function
 *   coverage on every compiled src file (`dist/**`, excluding `kernels.base64.*`).
 * - `--test`: plain `node --test` without coverage overhead.
 * - `--lcov`: `--enable-source-maps` + LCOV output to `coverage/lcov.info`,
 *   followed by `scripts/lcov-sanitize.mjs`.
 * - `--no-build`: skip freshness checks / compilation of `dist/` and `dist-test/`.
 */
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const root = join(fileURLToPath(new URL('..', import.meta.url)));
const args = new Set(process.argv.slice(2));
const mode = args.has('--test') ? 'test' : args.has('--lcov') ? 'lcov' : 'coverage';
const skipBuild = args.has('--no-build');

const THRESHOLD = 100;
const EXCLUDE = [/kernels\.base64\.js$/];
const COVERAGE_EXCLUDES = [
  '--test-coverage-exclude=dist-test/**',
  '--test-coverage-exclude=**/kernels.base64.*',
  '--test-coverage-exclude=test/**',
];

// Schedule heaviest test files first so no single long pole runs alone at the tail.
const LPT_PRIORITY = new Map([
  'toolbar.test.js',
  'gestures.test.js',
  'integration-polish.test.js',
  'indicators-dialog.test.js',
  'integration-wave2.test.js',
  'chart-header.test.js',
  'polish-live-sync.test.js',
  'settings-polish.test.js',
  'context-menu.test.js',
  'audit-compat.test.js',
  'polish-touch.test.js',
  'indicator-tail.test.js',
  'settings.test.js',
  'cov-toolbar.test.js',
  'countdown-ticker.test.js',
  'control-rail.test.js',
].map((name, index) => [name, index]));

function resolveTsrs() {
  for (const candidate of [join(root, 'node_modules/.bin/tsrs'), join(root, '../../node_modules/.bin/tsrs')]) {
    if (existsSync(candidate)) return candidate;
  }
  return 'tsrs';
}

function walkFiles(dir, base = dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, base, out);
    else out.push({ full, rel: relative(base, full), mtimeMs: statSync(full).mtimeMs });
  }
  return out;
}

function runSyncOrExit(command, commandArgs) {
  const res = spawnSync(command, commandArgs, { cwd: root, stdio: 'inherit' });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

async function runAsyncOrExit(command, commandArgs) {
  try {
    const { stdout, stderr } = await execFileAsync(command, commandArgs, { cwd: root, maxBuffer: 16 * 1024 * 1024 });
    if (stdout) process.stdout.write(stdout);
    if (stderr) process.stderr.write(stderr);
  } catch (error) {
    if (error.stdout) process.stdout.write(error.stdout);
    if (error.stderr) process.stderr.write(error.stderr);
    process.exit(error.code && typeof error.code === 'number' ? error.code : 1);
  }
}

async function ensureBuild() {
  const iconsDir = join(root, 'assets/icons');
  const iconsOut = join(root, 'src/ui/icons.ts');
  const iconBodiesOut = join(root, 'src/ui/icon-bodies.ts');
  const iconsScript = join(root, 'scripts/build-icons.mjs');
  const wasmWat = join(root, 'src/wasm/kernels.wat');
  const wasmOut = join(root, 'src/wasm/kernels.base64.ts');
  const wasmScript = join(root, 'scripts/build-wasm.mjs');

  const iconsStale = !existsSync(iconsOut) || !existsSync(iconBodiesOut) || (() => {
    const outMtime = Math.min(statSync(iconsOut).mtimeMs, statSync(iconBodiesOut).mtimeMs);
    if (statSync(iconsScript).mtimeMs > outMtime || statSync(iconsDir).mtimeMs > outMtime) return true;
    return readdirSync(iconsDir).some((f) => f.endsWith('.svg') && statSync(join(iconsDir, f)).mtimeMs > outMtime);
  })();
  const wasmStale = !existsSync(wasmOut)
    || statSync(wasmOut).mtimeMs < Math.max(statSync(wasmWat).mtimeMs, statSync(wasmScript).mtimeMs);

  const preTasks = [];
  if (iconsStale) {
    preTasks.push((async () => {
      await runAsyncOrExit(process.execPath, [join(root, 'scripts/lint-icons.mjs')]);
      await runAsyncOrExit(process.execPath, [iconsScript]);
    })());
  }
  if (wasmStale) preTasks.push(runAsyncOrExit(process.execPath, [wasmScript]));
  if (preTasks.length > 0) await Promise.all(preTasks);

  const tsrs = resolveTsrs();
  const srcDir = join(root, 'src');
  const distDir = join(root, 'dist');
  const srcFiles = walkFiles(srcDir).filter((f) => f.rel.endsWith('.ts'));
  let srcConfigMtime = Math.max(
    statSync(join(root, 'tsconfig.json')).mtimeMs,
    statSync(join(root, 'package.json')).mtimeMs,
  );
  for (const f of srcFiles) if (f.rel.endsWith('.d.ts')) srcConfigMtime = Math.max(srcConfigMtime, f.mtimeMs);

  const needSourceMaps = mode === 'lcov';
  const srcRelSet = new Set(srcFiles.filter((f) => !f.rel.endsWith('.d.ts')).map((f) => f.rel.slice(0, -3)));
  let distFresh = existsSync(join(distDir, 'index.js')) && existsSync(join(distDir, 'index.d.ts'));
  if (!needSourceMaps) {
    for (const f of walkFiles(distDir)) {
      if (f.rel.endsWith('.map')) {
        rmSync(f.full, { force: true });
        distFresh = false;
      }
    }
  }
  if (distFresh) {
    for (const f of srcFiles) {
      if (f.rel.endsWith('.d.ts')) continue;
      const base = f.rel.slice(0, -3);
      const jsPath = join(distDir, `${base}.js`);
      const dtsPath = join(distDir, `${base}.d.ts`);
      const mapPath = join(distDir, `${base}.js.map`);
      const minMtime = Math.max(f.mtimeMs, srcConfigMtime);
      if (!existsSync(jsPath) || !existsSync(dtsPath)
        || statSync(jsPath).mtimeMs < minMtime || statSync(dtsPath).mtimeMs < minMtime
        || (needSourceMaps && (!existsSync(mapPath) || statSync(mapPath).mtimeMs < minMtime))) {
        distFresh = false;
        break;
      }
    }
    if (distFresh) {
      for (const f of walkFiles(distDir)) {
        if (f.rel.endsWith('.js') && !srcRelSet.has(f.rel.slice(0, -3))) {
          distFresh = false;
          rmSync(f.full, { force: true });
        }
      }
    }
  }
  if (!distFresh) {
    runSyncOrExit(tsrs, needSourceMaps ? ['-p', 'tsconfig.json', '--sourceMap'] : ['-p', 'tsconfig.json']);
  }

  const testDir = join(root, 'test');
  const distTestDir = join(root, 'dist-test');
  const testFiles = walkFiles(testDir).filter((f) => f.rel.endsWith('.ts'));
  const testRelSet = new Set(testFiles.filter((f) => !f.rel.endsWith('.d.ts')).map((f) => f.rel.slice(0, -3)));
  for (const f of walkFiles(distTestDir)) {
    if (f.rel.endsWith('.js') && !testRelSet.has(f.rel.slice(0, -3))) {
      rmSync(f.full, { force: true });
      rmSync(`${f.full}.map`, { force: true });
    }
  }

  let depMtime = Math.max(
    statSync(join(root, 'tsconfig.test.json')).mtimeMs,
    statSync(join(root, 'tsconfig.json')).mtimeMs,
  );
  for (const f of walkFiles(distDir)) if (f.rel.endsWith('.d.ts')) depMtime = Math.max(depMtime, f.mtimeMs);
  for (const f of testFiles) if (f.rel.endsWith('.d.ts')) depMtime = Math.max(depMtime, f.mtimeMs);

  let testFresh = testFiles.length > 0 && existsSync(distTestDir);
  if (testFresh) {
    for (const f of testFiles) {
      if (f.rel.endsWith('.d.ts')) continue;
      const jsPath = join(distTestDir, `${f.rel.slice(0, -3)}.js`);
      const minMtime = Math.max(f.mtimeMs, depMtime);
      if (!existsSync(jsPath) || statSync(jsPath).mtimeMs < minMtime) {
        testFresh = false;
        break;
      }
    }
  }
  if (!testFresh) runSyncOrExit(tsrs, ['-p', 'tsconfig.test.json']);
}

function collectTests(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectTests(full));
    else if (entry.endsWith('.test.js')) out.push({ full, size: statSync(full).size });
  }
  return out;
}

if (!skipBuild) await ensureBuild();

const tests = collectTests(join(root, 'dist-test'))
  .sort((a, b) => {
    const pa = LPT_PRIORITY.get(basename(a.full)) ?? Number.POSITIVE_INFINITY;
    const pb = LPT_PRIORITY.get(basename(b.full)) ?? Number.POSITIVE_INFINITY;
    if (pa !== pb) return pa - pb;
    return b.size - a.size;
  })
  .map((entry) => entry.full);

if (tests.length === 0) {
  console.error('check-coverage: no compiled tests found — run bun run build:ts-test first');
  process.exit(1);
}

// Files that mutate process-wide globals (GlobalRegistrator, --expose-gc, Date timers, module warning flags, process.env, process.on('unhandledRejection')) stay in isolated processes.
const ISOLATED_TESTS = new Set([
  'react.test.js',
  'polish-scheduling-react.test.js',
  'settings-polish-react.test.js',
  'integration-polish.test.js',
  'audit-compat.test.js',
  'candle-invariants.test.js',
  'countdown.test.js',
  'datafeed-chart.test.js',
  'depth-book.test.js',
  'fuzz-regressions.test.js',
  'live-bar-folder.test.js',
  'security-regressions.test.js',
]);

if (mode === 'test') {
  const cpus = Math.max(2, availableParallelism());
  const isolated = [];
  const shared = [];
  for (const full of tests) {
    const name = basename(full);
    const weight = (LPT_PRIORITY.has(name) ? 100_000 : 0) + statSync(full).size;
    if (ISOLATED_TESTS.has(name)) isolated.push({ full, weight });
    else shared.push({ full, weight });
  }
  const shardCount = Math.max(2, Math.min(8, cpus));
  const shards = Array.from({ length: shardCount }, () => ({ files: [], load: 0 }));
  for (const item of shared) {
    shards.sort((a, b) => a.load - b.load);
    shards[0].files.push(item.full);
    shards[0].load += item.weight;
  }
  const jobs = [
    ...shards.filter((s) => s.files.length > 0).map((s) => ({
      load: s.load,
      args: ['--test', '--test-isolation=none', '--test-reporter=dot', ...s.files],
    })),
    ...isolated.map((x) => ({
      load: x.weight,
      args: ['--test', '--test-reporter=dot', x.full],
    })),
  ].sort((a, b) => b.load - a.load);

  let next = 0;
  let failed = false;
  const runWorker = async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      try {
        await execFileAsync(process.execPath, job.args, { cwd: root, maxBuffer: 16 * 1024 * 1024 });
      } catch (error) {
        failed = true;
        if (error.stdout) process.stdout.write(error.stdout);
        if (error.stderr) process.stderr.write(error.stderr);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(cpus, jobs.length) }, runWorker));
  if (failed) process.exit(1);
  console.log(`test: OK — ${tests.length} test files passed across ${jobs.length} shards`);
  process.exit(0);
}

if (mode === 'lcov') {
  mkdirSync(join(root, 'coverage'), { recursive: true });
  const tsrs = resolveTsrs();
  const distDir = join(root, 'dist');
  let exitCode = 0;
  try {
    const res = spawnSync(process.execPath, [
      '--enable-source-maps',
      '--test',
      '--experimental-test-coverage',
      ...COVERAGE_EXCLUDES,
      '--test-reporter=dot',
      '--test-reporter=lcov',
      '--test-reporter-destination=stdout',
      '--test-reporter-destination=coverage/lcov.info',
      ...tests,
    ], { cwd: root, stdio: 'inherit' });
    if (res.status !== 0) {
      exitCode = res.status ?? 1;
    } else {
      const san = spawnSync(process.execPath, [join(root, 'scripts/lcov-sanitize.mjs')], { cwd: root, stdio: 'inherit' });
      if (san.status !== 0) exitCode = san.status ?? 1;
    }
  } finally {
    // Restore clean map-free dist/ so subsequent packing never ships temporary LCOV source maps.
    for (const f of walkFiles(distDir)) {
      if (f.rel.endsWith('.map')) rmSync(f.full, { force: true });
    }
    spawnSync(tsrs, ['-p', 'tsconfig.json'], { cwd: root, stdio: 'inherit' });
  }
  process.exit(exitCode);
}

const result = spawnSync(
  process.execPath,
  ['--test', '--experimental-test-coverage', ...COVERAGE_EXCLUDES, ...tests],
  { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
);
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
if (result.status !== 0) {
  console.error('check-coverage: test run failed');
  process.exit(1);
}

// Coverage table rows look like: "#  dist/foo.js | 100.00 | 100.00 | 100.00 | "
const rowRe = /^[ℹ#]\s+(.+?)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|/;
const rows = [];
for (const line of result.stdout.split('\n')) {
  const m = rowRe.exec(line);
  if (m === null) continue;
  rows.push({ file: m[1], line: Number(m[2]), branch: Number(m[3]), func: Number(m[4]) });
}
if (rows.length === 0) {
  console.error('check-coverage: could not parse coverage table from test output');
  process.exit(1);
}

let failed = false;
for (const row of rows) {
  if (EXCLUDE.some((re) => re.test(row.file))) continue;
  const bad = row.line < THRESHOLD || row.branch < THRESHOLD || row.func < THRESHOLD;
  if (bad) {
    failed = true;
    console.error(
      `BELOW THRESHOLD: ${row.file} — line ${row.line}% branch ${row.branch}% funcs ${row.func}%`,
    );
  }
}
if (failed) {
  console.error(`check-coverage: FAILED (threshold ${THRESHOLD}%)`);
  process.exit(1);
}
console.log(`check-coverage: OK — all covered files at ${THRESHOLD}% (${rows.length} rows)`);
