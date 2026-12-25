import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { manifest, cssColor } from './hig-tokens.mjs';
const server = spawn(process.execPath, ['apps/docs/scripts/preview.mjs'], { env: { ...process.env, PORT: process.env.HIG_PREVIEW_PORT ?? '0' }, stdio: 'pipe' });
let browser;
const evidence = process.env.HIG_EVIDENCE_DIR;
const checks = [];
function waitForPreviewOrigin(child, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout.off('data', onStdout);
      child.stderr.off('data', onStderr);
      child.off('error', onError);
      child.off('exit', onExit);
    };
    const detail = () => stderr.trim() || stdout.trim();
    const onStdout = (chunk) => {
      stdout += chunk.toString();
      const match = stdout.match(/localhost:(\d+)\//);
      if (match) {
        cleanup();
        child.stdout.resume();
        child.stderr.resume();
        resolve(`http://127.0.0.1:${match[1]}`);
      }
    };
    const onStderr = (chunk) => { stderr += chunk.toString(); };
    const onError = (error) => { cleanup(); reject(error); };
    const onExit = (code, signal) => {
      cleanup();
      const info = detail();
      reject(new Error(`Preview exited (${code ?? signal})${info ? `: ${info}` : ''}`));
    };
    const timer = setTimeout(() => {
      cleanup();
      const info = detail();
      reject(new Error(`Preview timed out waiting for listen address${info ? `: ${info}` : ''}`));
    }, timeoutMs);
    timer.unref?.();
    child.stdout.on('data', onStdout);
    child.stderr.on('data', onStderr);
    child.once('error', onError);
    child.once('exit', onExit);
  });
}
/** Wait until React has attached event props to `locator` and passive effects (e.g. hotkeys) have flushed. */
async function waitForHydration(page, locator) {
  await locator.waitFor({ state: 'visible' });
  const deadline = Date.now() + 30_000;
  while (true) {
    const hydrated = await locator.evaluate((el) => Object.keys(el).some((key) => key.startsWith('__reactProps$')));
    if (hydrated) break;
    if (Date.now() >= deadline) throw new Error('Timed out waiting for React hydration');
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  }
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
}
/** Resolve two CSS colors in the page (or frame) so oklch(0.205 0 0) and oklch(20.5% 0 0) compare equal. */
const sameColor = (target, actual, expected) => target.evaluate(([a, b]) => {
  const probe = (value) => { const el = document.createElement('i'); el.style.color = value; document.body.append(el); const out = getComputedStyle(el).color; el.remove(); return out; };
  return probe(a) === probe(b) && probe(a) !== '';
}, [actual, expected]);
function record(check) { checks.push(check); console.log(check); }
async function assertTarget(locator, minimum, label) {
  const box = await locator.boundingBox();
  assert.ok(box, `${label} has a rendered target`);
  assert.ok(box.width >= minimum && box.height >= minimum, `${label} is at least ${minimum}px in both dimensions (${box.width}×${box.height})`);
}
async function assertNoOverflow(page, width) {
  const dimensions = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth, visual: visualViewport?.width }));
  assert.ok(dimensions.scroll <= width, `Page stays within the ${width}px viewport (${JSON.stringify(dimensions)})`);
}
try {
  const origin = await waitForPreviewOrigin(server);
  browser = await chromium.launch({ channel: 'chromium', args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(60000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // Verify offline recovery without relying on an external exchange or emitting audio/haptics.
  let demoAllowed = false;
  await context.route('**/*', route => route.request().url().startsWith(origin) && (demoAllowed || !route.request().url().includes('/chart-demo/demo/')) ? route.continue() : route.abort());
  await page.goto(`${origin}/`, { waitUntil: 'load' });
  assert.match(page.url(), /\/chart\/$/);
  assert.equal(await page.locator('main').count(), 1);
  const skip = page.getByRole('link', { name: 'Skip to main content', exact: true });
  await skip.focus();
  assert.ok((await skip.boundingBox()).y >= 0, 'Skip link becomes visible on focus');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'main-content');
  record('Home has one main landmark and a visible skip link that focuses the main heading');
  const bunTab = page.getByRole('tab', { name: 'bun', exact: true });
  await waitForHydration(page, bunTab);
  await bunTab.focus();
  await page.keyboard.press('ArrowRight');
  const npmTab = page.getByRole('tab', { name: 'npm', exact: true });
  assert.equal(await npmTab.getAttribute('aria-selected'), 'true');
  assert.equal(await npmTab.evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('End');
  assert.equal(await page.getByRole('tab', { name: 'yarn', exact: true }).getAttribute('aria-selected'), 'true');
  await page.keyboard.press('Home');
  assert.equal(await page.getByRole('tab', { name: 'bun', exact: true }).getAttribute('aria-selected'), 'true');
  // HIG Tabs with a full-pill command row and shared icon copy button.
  await page.keyboard.press('Tab');
  const afterTabs = await page.evaluate(() => { const el = document.activeElement; return { tag: el.tagName, role: el.getAttribute('role'), cls: el.className }; });
  assert.deepEqual(afterTabs, { tag: 'DIV', role: 'tabpanel', cls: 'hig-tab-panel' });
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Copy install command');
  record('Install tabs: arrows/Home/End, selected state and focus; pill command bar and icon copy button');
  await page.evaluate(() => {
    window.copyStatusLog = [];
    const observe = () => {
      for (const el of document.querySelectorAll('[role="status"]')) {
        if (el.textContent) window.copyStatusLog.push({ text: el.textContent, visibleError: /Could not copy|Copy failed/.test(el.textContent) && el.getBoundingClientRect().height > 1 });
      }
    };
    new MutationObserver(observe).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
    window.copyCalls = 0;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText(text) {
      window.copyCalls++; window.copiedText = text;
      return new Promise(resolve => { window.finishCopy = resolve; });
    } } });
  });
  // Shared HIG IconButton copy for install command: disabled and busy while pending, then announced.
  const copy = page.getByRole('button', { name: 'Copy install command', exact: true });
  await copy.click();
  assert.equal(await copy.isDisabled(), true);
  assert.equal(await copy.getAttribute('aria-busy'), 'true');
  await copy.evaluate(el => el.click());
  assert.equal(await page.evaluate(() => window.copyCalls), 1);
  await page.evaluate(() => window.finishCopy());
  await page.waitForFunction(() => window.copyStatusLog.some(entry => entry.text.includes('Command copied to clipboard.')));
  assert.equal(await page.evaluate(() => window.copiedText), 'bun add @bloxwap/chart');
  // HIG IconButton copy for the code window: disabled and busy while pending, then announced.
  const copyCode = page.getByRole('button', { name: 'Copy code', exact: true });
  await copyCode.click();
  assert.equal(await copyCode.isDisabled(), true);
  assert.equal(await copyCode.getAttribute('aria-busy'), 'true');
  await copyCode.evaluate(el => el.click());
  assert.equal(await page.evaluate(() => window.copyCalls), 2);
  await page.evaluate(() => window.finishCopy());
  await page.waitForFunction(() => window.copyStatusLog.some(entry => entry.text.includes('Code copied to clipboard.')));
  assert.match(await page.evaluate(() => window.copiedText), /from '@bloxwap\/chart\/react'/);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } }));
  await copy.click();
  await page.waitForFunction(() => window.copyStatusLog.some(entry => entry.text.includes('Could not copy. Select the command') && entry.visibleError));
  await copyCode.click();
  await page.waitForFunction(() => window.copyStatusLog.some(entry => entry.text.includes('Could not copy.') && entry.visibleError));
  assert.equal(await copyCode.isDisabled(), false);
  record('Copy: pending suppresses repeat activation, success status, visible denial and recovery');
  const presentation = await page.evaluate(async () => {
    const css = getComputedStyle(document.documentElement);
    const button = document.querySelector('.hig-button');
    await document.fonts.ready;
    // hig#65: HIG CSS reads --hig-font-sans, so the button's first family is the Next-loaded Bloxwap face.
    const first = (el) => getComputedStyle(el).fontFamily.split(',')[0].trim().replace(/["']/g, '');
    const loaded = (el) => [...document.fonts].some(face => face.family.replace(/["']/g, '') === first(el) && face.status === 'loaded');
    return { buttonFaceLoaded: loaded(button), surface: css.getPropertyValue('--hig-surface').trim(), font: getComputedStyle(document.body).fontFamily, buttonFont: getComputedStyle(button).fontFamily, motion: css.getPropertyValue('--hig-motion-duration-fast').trim(), transform: getComputedStyle(button).transform, legacy: ['--card', '--bloxwap-green', '--space-md'].filter(name => css.getPropertyValue(name).trim()) };
  });
  assert.ok(await sameColor(page, presentation.surface, cssColor('surface')), `--hig-surface ${presentation.surface}`);
  assert.match(presentation.font, /BloxwapSans|Bloxwap Sans|bloxwap/i);
  assert.match(presentation.buttonFont, /BloxwapSans|Bloxwap Sans|bloxwap/i);
  assert.equal(presentation.buttonFaceLoaded, true, 'HIG button renders in a loaded Bloxwap face, not a fallback');
  assert.deepEqual(presentation.legacy, []);
  assert.match(presentation.motion, /^0(m?s)$/);
  assert.equal(presentation.transform, 'none');
  record('@bloxwap/hig/tokens palette, HIG controls in Bloxwap typography, no legacy aliases, reduced motion');
  await assertTarget(page.getByRole('tab', { name: 'bun', exact: true }), 44, 'Desktop install tab');
  await assertTarget(copy, 44, 'Desktop install copy');
  await assertTarget(copyCode, 44, 'Desktop code copy');
  await assertTarget(page.locator('#nd-nav button').first(), 44, 'Desktop header control');
  await assertTarget(page.locator('.preview-actions .hig-button').first(), 44, 'Desktop playground action');
  await assertTarget(page.locator('.footer-col a').first(), 44, 'Desktop footer link');
  record('Desktop shell, install/copy, playground and footer targets are at least 44px');
  await page.getByRole('tab', { name: 'npm', exact: true }).click();
  await page.getByRole('tab', { name: 'bun', exact: true }).click();
  if (evidence) { await mkdir(evidence, { recursive: true }); await page.screenshot({ path: `${evidence}/after-home.png`, fullPage: true }); }
  demoAllowed = true;
  await page.goto(`${origin}/chart/docs/playground/`, { waitUntil: 'load' });
  const frame = page.frameLocator('iframe[title="Interactive Bloxwap chart playground"]');
  await frame.locator('button[title="Settings"]').waitFor();
  await page.waitForFunction(() => document.querySelector('iframe').contentWindow.__chartStats?.().bars > 0);
  const demo = await page.locator('iframe').evaluate(el => {
    const doc = el.contentDocument;
    const canvas = doc.querySelector('#chart');
    return { stats: el.contentWindow.__chartStats(), light: doc.body.classList.contains('light'), font: getComputedStyle(doc.querySelector('.cts-theme')).getPropertyValue('--cts-font'), panel: getComputedStyle(doc.querySelector('.cts-theme')).getPropertyValue('--cts-panel').trim(), themeButtons: doc.querySelectorAll('button[title^="Theme:"]').length,
      embedded: new URL(el.src).searchParams.get('embedded'), touchAction: el.contentWindow.getComputedStyle(canvas).touchAction, touchClass: canvas.classList.contains('cts-touch'), chartRole: canvas.getAttribute('role'), chartLabel: canvas.getAttribute('aria-label') };
  });
  assert.equal(demo.stats.symbol, 'Random walk');
  assert.ok(demo.stats.bars > 0);
  assert.equal(demo.stats.duplicates, 0);
  assert.equal(demo.light, false);
  assert.equal(demo.themeButtons, 0);
  assert.equal(demo.embedded, '1');
  assert.match(demo.touchAction, /pan-y/);
  assert.match(demo.touchAction, /pinch-zoom/);
  assert.equal(demo.touchClass, false);
  assert.equal(demo.chartRole, 'img');
  assert.match(demo.chartLabel, /Random walk.*\d+ bars loaded.*Latest close/);
  assert.match(demo.font, /Bloxwap Sans/);
  assert.ok(await sameColor(page.frames().find(f => f !== page.mainFrame()), demo.panel, cssColor('surface')), `demo panel ${demo.panel}`);
  await waitForHydration(page, page.locator('.chart-preview'));
  const fullscreenToggle = page.getByRole('button', { name: 'Fullscreen', exact: true });
  if (await fullscreenToggle.count()) {
    await fullscreenToggle.click();
    await page.waitForFunction(() => document.fullscreenElement?.classList.contains('chart-preview'));
    const exit = page.locator('.chart-preview').getByRole('button', { name: 'Exit fullscreen', exact: true });
    await exit.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent?.includes('Exit fullscreen'));
    assert.equal(await exit.evaluate(el => el === document.activeElement), true, 'Fullscreen moves focus to its Exit control');
    await exit.click();
    await page.waitForFunction(() => document.fullscreenElement === null);
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'Fullscreen');
    assert.equal(await fullscreenToggle.evaluate(el => el === document.activeElement), true, 'Fullscreen restores focus to its entering control');
  }
  await frame.locator('button[title="Settings"]').click();
  await frame.getByRole('dialog', { name: 'Chart settings' }).waitFor();
  await page.keyboard.press('Escape');
  await frame.getByRole('dialog', { name: 'Chart settings' }).waitFor({ state: 'hidden' });
  await frame.locator('#chart').hover({ position: { x: 180, y: 160 } });
  await page.mouse.wheel(0, -120);
  await page.waitForFunction(() => {
    const status = document.querySelector('iframe')?.contentDocument?.querySelector('#feed-status');
    return status && !status.classList.contains('shown') && status.textContent === '';
  });
  record('Distinctive demo: accessible canvas summary, embedded touch scrolling, fullscreen focus, cleared feed status, offline bars, settings/Escape, pointer/wheel');
  if (evidence) await page.screenshot({ path: `${evidence}/after-playground.png`, fullPage: true });
  const searchTrigger = page.getByRole('button', { name: /search/i }).first();
  await waitForHydration(page, searchTrigger);
  await searchTrigger.click();
  const search = page.getByRole('combobox', { name: 'Search' });
  await search.fill('datafeed');
  await page.getByRole('dialog').getByRole('option').first().waitFor();
  await page.keyboard.press('Escape');
  record('Static search index, results and keyboard dismissal');
  await page.goto(`${origin}/chart/docs/getting-started/`, { waitUntil: 'load' });
  await waitForHydration(page, page.getByRole('button', { name: /search/i }).first());
  assert.equal(await page.locator('main').count(), 1);
  assert.equal(await page.locator('h1#main-content').count(), 1);
  const callout = page.locator('.docs-callout [data-severity="warning"]');
  assert.match(await callout.innerText(), /Developer preview/);
  assert.equal(await callout.getAttribute('role'), null);
  await assertTarget(page.getByRole('button', { name: 'Collapse Sidebar', exact: true }).first(), 44, 'Desktop docs header control');
  await assertTarget(page.locator('#nd-sidebar a').first(), 44, 'Desktop sidebar link');
  await assertTarget(page.getByRole('button', { name: 'Copy Text', exact: true }).first(), 44, 'Desktop docs code copy');
  await assertTarget(page.getByRole('button', { name: 'Copy Anchor Link', exact: true }).first(), 44, 'Desktop heading copy');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const focused = await page.evaluate(() => { const el = document.activeElement; return { tag: el.tagName, outline: getComputedStyle(el).outlineStyle }; });
  assert.ok(['A', 'BUTTON'].includes(focused.tag));
  assert.notEqual(focused.outline, 'none');
  await page.keyboard.press('ControlOrMeta+k');
  const shortcutSearch = page.getByRole('combobox', { name: 'Search' });
  await shortcutSearch.waitFor({ state: 'visible' });
  await shortcutSearch.fill('qxzqxzqxz');
  await page.getByRole('dialog').getByRole('status').filter({ hasText: 'No results' }).waitFor();
  await page.keyboard.press('Escape');
  record('Docs 44px header/sidebar/code/heading targets, HIG callout, keyboard focus, search shortcut and empty results');
  await context.route('**/search.json', route => route.abort());
  await page.goto(`${origin}/chart/docs/guides/data/`, { waitUntil: 'load' });
  const dataSearchTrigger = page.getByRole('button', { name: /search/i }).first();
  await waitForHydration(page, dataSearchTrigger);
  await dataSearchTrigger.click();
  await page.getByRole('combobox', { name: 'Search' }).fill('datafeed');
  await page.getByRole('dialog').getByRole('alert').filter({ hasText: 'Search is unavailable' }).waitFor();
  await page.keyboard.press('Escape');
  await context.unroute('**/search.json');
  record('Search index failure shows the HIG error alert with recovery text');
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; document.documentElement.style.fontSize = '200%'; });
  await assertNoOverflow(page, 1440);
  record('Representative docs: RTL and 200% root text without page overflow');
  await context.close();
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await mobile.route('**/*', route => route.request().url().startsWith(origin) && !route.request().url().includes('/chart-demo/demo/') ? route.continue() : route.abort());
  const phone = await mobile.newPage();
  phone.setDefaultTimeout(30000);
  phone.setDefaultNavigationTimeout(60000);
  await phone.goto(`${origin}/chart/`, { waitUntil: 'load' });
  const touchTarget = manifest.density.comfortable.target;
  await assertTarget(phone.getByRole('button', { name: 'Copy install command' }), touchTarget, 'Touch install copy');
  await assertTarget(phone.getByRole('tab', { name: 'bun', exact: true }), touchTarget, 'Touch install tab');
  await assertTarget(phone.getByRole('button', { name: 'Open Search', exact: true }).first(), touchTarget, 'Touch header control');
  await assertTarget(phone.locator('.preview-actions .hig-button').first(), touchTarget, 'Touch playground action');
  await assertTarget(phone.locator('.footer-col a').first(), touchTarget, 'Touch footer link');
  await assertNoOverflow(phone, 390);
  await phone.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await assertNoOverflow(phone, 390);
  await phone.evaluate(() => { document.documentElement.style.fontSize = ''; });
  await phone.goto(`${origin}/chart/docs/getting-started/`, { waitUntil: 'load' });
  await assertNoOverflow(phone, 390);
  await phone.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await assertNoOverflow(phone, 390);
  await phone.evaluate(() => { document.documentElement.style.fontSize = ''; });
  const menu = phone.getByRole('button', { name: 'Open Sidebar', exact: true });
  await waitForHydration(phone, menu);
  await assertTarget(menu, touchTarget, 'Touch sidebar trigger');
  await assertTarget(phone.getByRole('button', { name: 'Copy Text', exact: true }).first(), touchTarget, 'Touch docs code copy');
  await menu.click();
  await phone.getByRole('link', { name: 'Interactive playground', exact: true }).waitFor({ state: 'visible' });
  await phone.getByRole('link', { name: 'Interactive playground', exact: true }).click();
  await phone.waitForURL(/\/chart\/docs\/playground\/?$/);
  record('Touch emulation: 48px shell/install/docs/footer targets, 390px and 200% text, mobile navigation');
  if (evidence) await phone.screenshot({ path: `${evidence}/after-mobile.png`, fullPage: true });
  await phone.setViewportSize({ width: 320, height: 844 });
  await phone.goto(`${origin}/chart/`, { waitUntil: 'load' });
  await assertNoOverflow(phone, 320);
  await assertTarget(phone.getByRole('button', { name: 'Copy install command' }), touchTarget, '320px install copy');
  await phone.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await assertNoOverflow(phone, 320);
  await phone.goto(`${origin}/chart/docs/getting-started/`, { waitUntil: 'load' });
  await assertNoOverflow(phone, 320);
  await phone.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await assertNoOverflow(phone, 320);
  record('Home and docs at 320px, normal and 200% text, retain 48px touch targets without page overflow');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ browser: await browser.version(), checks, demo, limitations: ['Automated Chrome for Testing (Playwright) with touch emulation only; no physical touch/haptics, iOS, Android, VoiceOver or TalkBack certification'] }, null, 2));
  if (evidence) await writeFile(`${evidence}/browser.json`, JSON.stringify({ browser: await browser.version(), checks, demo }, null, 2) + '\n');
} finally { await browser?.close(); server.kill(); }
