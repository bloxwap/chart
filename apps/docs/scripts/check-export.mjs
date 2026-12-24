import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { resolve, join, dirname, extname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { deflate, inflate } from 'node:zlib';

const deflateAsync = promisify(deflate);
const inflateAsync = promisify(inflate);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const makeChunk = (type, data) => {
  const chunk = Buffer.allocUnsafe(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, 'ascii');
  chunk.set(data, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
};
const paeth = (a, b, c) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Losslessly converts an opaque 8-bit RGBA PNG into an adaptive-filtered RGB24 PNG (zlib level 9). */
async function optimizeOpaquePng(png) {
  if (png.length < 33 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) return png;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, compression = 0, filterMethod = 0, interlace = 0;
  const idatChunks = [];
  let offset = 8;
  while (offset + 12 <= png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const start = offset + 8;
    const end = start + length;
    if (end + 4 > png.length) return png;
    if (type === 'IHDR') {
      if (length !== 13) return png;
      width = png.readUInt32BE(start);
      height = png.readUInt32BE(start + 4);
      bitDepth = png[start + 8];
      colorType = png[start + 9];
      compression = png[start + 10];
      filterMethod = png[start + 11];
      interlace = png[start + 12];
    } else if (type === 'IDAT') idatChunks.push(png.subarray(start, end));
    else if (type === 'IEND') break;
    offset = end + 4;
  }
  if (!width || !height || bitDepth !== 8 || colorType !== 6 || compression || filterMethod || interlace || !idatChunks.length) return png;
  const rgbaStride = width * 4;
  const inflated = await inflateAsync(Buffer.concat(idatChunks));
  if (inflated.length !== height * (1 + rgbaStride)) return png;
  const rgbStride = width * 3;
  let prevRgba = new Uint8Array(rgbaStride);
  let currRgba = new Uint8Array(rgbaStride);
  let prevRgb = new Uint8Array(rgbStride);
  let currRgb = new Uint8Array(rgbStride);
  const c0 = new Uint8Array(rgbStride), c1 = new Uint8Array(rgbStride), c2 = new Uint8Array(rgbStride);
  const c3 = new Uint8Array(rgbStride), c4 = new Uint8Array(rgbStride);
  const cands = [c0, c1, c2, c3, c4];
  const out = Buffer.allocUnsafe(height * (1 + rgbStride));
  for (let y = 0; y < height; y++) {
    const ro = y * (1 + rgbaStride);
    const f = inflated[ro];
    if (f === 0) {
      currRgba.set(inflated.subarray(ro + 1, ro + 1 + rgbaStride));
    } else if (f === 1) {
      for (let i = 0; i < 4; i++) currRgba[i] = inflated[ro + 1 + i];
      for (let i = 4; i < rgbaStride; i++) currRgba[i] = (inflated[ro + 1 + i] + currRgba[i - 4]) & 0xff;
    } else if (f === 2) {
      for (let i = 0; i < rgbaStride; i++) currRgba[i] = (inflated[ro + 1 + i] + prevRgba[i]) & 0xff;
    } else if (f === 3) {
      for (let i = 0; i < 4; i++) currRgba[i] = (inflated[ro + 1 + i] + (prevRgba[i] >> 1)) & 0xff;
      for (let i = 4; i < rgbaStride; i++) currRgba[i] = (inflated[ro + 1 + i] + ((currRgba[i - 4] + prevRgba[i]) >> 1)) & 0xff;
    } else if (f === 4) {
      for (let i = 0; i < 4; i++) currRgba[i] = (inflated[ro + 1 + i] + prevRgba[i]) & 0xff;
      for (let i = 4; i < rgbaStride; i++) currRgba[i] = (inflated[ro + 1 + i] + paeth(currRgba[i - 4], prevRgba[i], prevRgba[i - 4])) & 0xff;
    } else return png;
    for (let s = 0, d = 0; s < rgbaStride; s += 4, d += 3) {
      if (currRgba[s + 3] !== 255) return png;
      currRgb[d] = currRgba[s];
      currRgb[d + 1] = currRgba[s + 1];
      currRgb[d + 2] = currRgba[s + 2];
    }
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0;
    for (let i = 0; i < 3; i++) {
      const r = currRgb[i], b = prevRgb[i];
      c0[i] = r; s0 += r < 128 ? r : 256 - r;
      c1[i] = r; s1 += r < 128 ? r : 256 - r;
      const e2 = (r - b) & 0xff; c2[i] = e2; s2 += e2 < 128 ? e2 : 256 - e2;
      const e3 = (r - (b >> 1)) & 0xff; c3[i] = e3; s3 += e3 < 128 ? e3 : 256 - e3;
      c4[i] = e2; s4 += e2 < 128 ? e2 : 256 - e2;
    }
    for (let i = 3; i < rgbStride; i++) {
      const r = currRgb[i], a = currRgb[i - 3], b = prevRgb[i], c = prevRgb[i - 3];
      c0[i] = r; s0 += r < 128 ? r : 256 - r;
      const e1 = (r - a) & 0xff; c1[i] = e1; s1 += e1 < 128 ? e1 : 256 - e1;
      const e2 = (r - b) & 0xff; c2[i] = e2; s2 += e2 < 128 ? e2 : 256 - e2;
      const e3 = (r - ((a + b) >> 1)) & 0xff; c3[i] = e3; s3 += e3 < 128 ? e3 : 256 - e3;
      const e4 = (r - paeth(a, b, c)) & 0xff; c4[i] = e4; s4 += e4 < 128 ? e4 : 256 - e4;
    }
    let bestF = 0, bestS = s0;
    if (s1 < bestS) { bestS = s1; bestF = 1; }
    if (s2 < bestS) { bestS = s2; bestF = 2; }
    if (s3 < bestS) { bestS = s3; bestF = 3; }
    if (s4 < bestS) { bestF = 4; }
    const outOff = y * (1 + rgbStride);
    out[outOff] = bestF;
    out.set(cands[bestF], outOff + 1);
    [prevRgba, currRgba] = [currRgba, prevRgba];
    [prevRgb, currRgb] = [currRgb, prevRgb];
  }
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const compressed = await deflateAsync(out, { level: 9 });
  const optimized = Buffer.concat([PNG_SIGNATURE, makeChunk('IHDR', ihdr), makeChunk('IDAT', compressed), makeChunk('IEND', Buffer.alloc(0))]);
  return optimized.length < png.length ? optimized : png;
}

const root = fileURLToPath(new URL('../out/', import.meta.url));
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://bloxwap.github.io';
const failures = [];
const exists = async (path) => { try { return (await stat(path)).isFile(); } catch { return false; } };
async function walk(path) {
  const entries = await readdir(path, { withFileTypes: true });
  return (await Promise.all(entries.map(async (entry) => entry.isDirectory()
    ? walk(join(path, entry.name)) : [join(path, entry.name)]))).flat();
}
for (const required of [
  'index.html', '404.html', 'docs/index.html', 'developers/index.html', 'search.json', 'icon.svg',
  'llms.txt', 'robots.txt', 'openapi.json', '404.md',
  'chart-demo/assets/hig-tokens.css', 'chart-demo/demo/index.html', 'chart-demo/dist/playground.js',
  'chart-demo/assets/bloxwap-font/fonts/BloxwapSans/BloxwapSans-Variable.woff2', 'chart-demo/assets/bloxwap-font/fonts/BloxwapMono/BloxwapMono-Variable.woff2', 'chart-demo/assets/bloxwap-font/bloxwap-font.css',
]) {
  if (!await exists(join(root, required))) failures.push(`Missing ${required}`);
}

// Agent-readiness contract: every machine-readable file the site advertises must exist
// and behave the way llms.txt, the 404 page, and the OpenAPI spec claim it does.
const spec = JSON.parse(await readFile(join(root, 'openapi.json'), 'utf8'));
if (spec.openapi !== '3.1.0') failures.push(`openapi.json: expected OpenAPI 3.1.0, got ${spec.openapi}`);
if (!spec.info?.title || !spec.info?.description) failures.push('openapi.json: info needs a title and description');
const operationIds = new Set();
for (const [path, item] of Object.entries(spec.paths ?? {})) {
  for (const [method, operation] of Object.entries(item)) {
    if (!operation.operationId) failures.push(`openapi.json: ${method} ${path} has no operationId`);
    else if (operationIds.has(operation.operationId)) failures.push(`openapi.json: duplicate operationId ${operation.operationId}`);
    operationIds.add(operation.operationId);
    if (!operation.description) failures.push(`openapi.json: ${operation.operationId ?? `${method} ${path}`} has no description`);
    if (!Object.keys(operation.responses ?? {}).length) failures.push(`openapi.json: ${method} ${path} has no responses`);
    // Each advertised path must really exist in the export.
    const served = path.endsWith('/') ? join(root, path, 'index.html') : join(root, path);
    if (!await exists(served)) failures.push(`openapi.json: ${path} is not served by the export`);
  }
}
const llms = await readFile(join(root, 'llms.txt'), 'utf8');
for (const reference of ['openapi.json', '/developers/', 'sitemap.xml', 'search.json']) {
  if (!llms.includes(reference)) failures.push(`llms.txt does not reference ${reference}`);
}
const robots = await readFile(join(root, 'robots.txt'), 'utf8');
if (!/^sitemap:\s*https:\/\/\S+\/sitemap\.xml\s*$/im.test(robots)) failures.push('robots.txt: missing absolute Sitemap directive');
const notFoundMarkdown = await readFile(join(root, '404.md'), 'utf8');
if (notFoundMarkdown.length < 20 || !/llms\.txt|sitemap|docs/.test(notFoundMarkdown)) {
  failures.push('404.md must explain the error (20+ chars) and link to the docs, sitemap, or llms.txt');
}
// Losslessly re-encode opaque RGBA OG PNGs as RGB24 with adaptive filtering + zlib level 9.
const ogDir = join(root, 'og');
const ogPngs = (await walk(ogDir)).filter((file) => extname(file) === '.png');
await Promise.all(ogPngs.map(async (pngPath) => {
  const raw = await readFile(pngPath);
  const optimized = await optimizeOpaquePng(raw);
  if (optimized !== raw) await writeFile(pngPath, optimized);
}));

const files = (await walk(root)).filter((file) => extname(file) === '.html');
let checked = 0;
let socialCards = 0;
for (const file of files) {
  const html = await readFile(file, 'utf8');
  const name = relative(root, file).split(sep).join('/');
  // Social crawlers read exported HTML, so verify each public page's actual tags
  // and PNG instead of relying on Next's metadata types alone.
  if (name === 'index.html' || (name.startsWith('docs/') && name.endsWith('/index.html'))) {
    const meta = new Map([...html.matchAll(/<meta\b[^>]*>/g)].map(([tag]) => {
      const attrs = Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value.replaceAll('&amp;', '&')]));
      return [attrs.property ?? attrs.name, attrs.content];
    }));
    const route = name === 'index.html' ? '/' : `/${name.slice(0, -'index.html'.length)}`;
    const imagePath = route === '/' ? '/og/home.png' : route === '/docs/' ? '/og/docs/index.png' : `/og${route.slice(0, -1)}.png`;
    const absolute = (path) => new URL(`${basePath}${path}`, siteUrl).href;
    for (const [key, expected] of Object.entries({
      'og:type': 'website', 'og:site_name': 'Bloxwap Chart SDK', 'og:url': absolute(route),
      'og:image': absolute(imagePath), 'og:image:type': 'image/png',
      'og:image:width': '1200', 'og:image:height': '630',
      'twitter:card': 'summary_large_image', 'twitter:site': '@bloxwap', 'twitter:image': absolute(imagePath),
    })) {
      if (meta.get(key) !== expected) failures.push(`${name}: expected ${key} = ${expected}, got ${meta.get(key)}`);
    }
    for (const field of ['title', 'description', 'image:alt']) {
      if (!meta.get(`og:${field}`) || meta.get(`og:${field}`) !== meta.get(`twitter:${field}`)) {
        failures.push(`${name}: missing or inconsistent social ${field}`);
      }
    }
    try {
      const png = await readFile(join(root, imagePath));
      if (png.length < 24 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
        || png.readUInt32BE(16) !== 1200 || png.readUInt32BE(20) !== 630) {
        failures.push(`${name}: ${imagePath} must be a 1200×630 PNG`);
      }
    } catch { failures.push(`${name}: missing social card ${imagePath}`); }
    socialCards++;
  }
  if (name === '404.html') {
    // The 404 must explain the error in the HTML body and point agents at the indexes.
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    if (!/does not exist/i.test(text)) failures.push('404.html: body must explain that the page does not exist');
    for (const target of [`${basePath}/llms.txt`, `${basePath}/sitemap.xml`, `${basePath}/404.md`]) {
      if (!html.includes(`href="${target}"`)) failures.push(`404.html: missing link to ${target}`);
    }
    if (!html.includes('type="text/markdown"')) failures.push('404.html: missing rel="alternate" text/markdown link');
  }
  if (name === 'index.html' && !html.includes(`rel="service-desc"`) ) {
    failures.push('index.html: missing rel="service-desc" link to openapi.json');
  }
  for (const match of html.matchAll(/<(?:a|link|script|img|iframe)\b[^>]*?\b(?:href|src)="([^"]+)"/g)) {
    const href = match[1].replaceAll('&amp;', '&');
    if (/^(?:[a-z]+:|\/\/|#)/i.test(href)) continue;
    const pathname = decodeURIComponent(href.split(/[?#]/)[0]);
    if (!pathname) continue;
    let target;
    if (pathname.startsWith('/')) {
      if (basePath && pathname !== basePath && !pathname.startsWith(`${basePath}/`)) {
        failures.push(`${file.slice(root.length)} links outside basePath: ${href}`); continue;
      }
      target = resolve(root, `.${pathname.slice(basePath.length) || '/'}`);
    } else target = resolve(dirname(file), pathname);
    if (!await exists(target) && !await exists(join(target, 'index.html')) && !await exists(`${target}.html`)) {
      failures.push(`${file.slice(root.length)} has broken link/asset: ${href}`);
    }
    checked++;
  }
}
if (failures.length) throw new Error([...new Set(failures)].join('\n'));
await writeFile(join(root, '.nojekyll'), '');
await writeFile(join(root, '_docs-config.json'), JSON.stringify({ basePath }));
console.log(`Static export verified: ${files.length} HTML pages, ${checked} local links/assets, ${socialCards} social cards, basePath "${basePath || '/'}".`);
