// Reads real PNG height tiles in Chromium, as a page does: every pixel has to come out exactly, and a tile that does not come leaves its quarter flat.
import assert from 'node:assert/strict'; import { readFile } from 'node:fs/promises'; import { deflateSync, crc32 } from 'node:zlib'; import { chromium } from 'playwright';
const chunk = (name, data) => { const body = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
/** Another height at every pixel, all of the three bytes used */
const valueAt = (x, y, i) => (x * 7919 + y * 104729 + i * 257) % 0x7fffff + (i % 5 ? 0x800000 : 0);
function png(x, y) {
  const rows = Buffer.alloc(256 * 769), head = Buffer.alloc(13); head.writeUInt32BE(256); head.writeUInt32BE(256, 4); head[8] = 8; head[9] = 2;
  for (let i = 0; i < 65536; i++) rows.writeUIntBE(valueAt(x, y, i), (i >> 8) * 769 + 1 + (i & 255) * 3, 3);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const browser = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), args: ['--no-sandbox'] });
try {
  const page = await browser.newPage(), cors = { 'access-control-allow-origin': '*' };
  await page.route('https://game.test/', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.route('https://dem.test/**', r => {
    const [x, y] = r.request().url().match(/12\/(\d+)\/(\d+)\.png$/).slice(1).map(Number);
    return x === 11 && y === 13 ? r.fulfill({ status: 404, headers: cors }) : r.fulfill({ contentType: 'image/png', body: png(x, y), headers: cors });
  });
  await page.goto('https://game.test/'); await page.addScriptTag({ content: await readFile(new URL('../dist/mapmoor.js', import.meta.url), 'utf8') });
  const { heights, errors } = await page.evaluate(async () => {
    const errors = [], source = Mapmoor.createTerrariumSource({ endpoint: 'https://dem.test', retryDelaysMs: [1], onError: e => errors.push(e.message) });
    return { heights: [...await source.fetchHeights(5, 6, 11)], errors };
  });
  assert.equal(heights.length, 512 * 512); assert.deepEqual(errors, ['HTTP 404: https://dem.test/12/11/13.png']);
  let wrong = 0;
  for (let i = 0; i < heights.length; i++) {
    const [column, row] = [i % 512, i >> 9], [dx, dy] = [column >> 8, row >> 8];
    if (heights[i] !== (dx && dy ? 0 : Math.max(0, Math.fround(valueAt(10 + dx, 12 + dy, (row & 255) * 256 + (column & 255)) / 256 - 32768)))) wrong++;
  }
  assert.equal(wrong, 0); console.log('terrain in a browser: ok');
} finally { await browser.close(); }
