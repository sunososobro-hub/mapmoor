// The commit that is checked out, from the real CDN. Prints what loading costs. Only the version list is pretended: the commit is not published yet.
import assert from 'node:assert/strict'; import { execSync } from 'node:child_process'; import { close, dist, manifest, visit } from './page.mjs';
import { transform } from 'esbuild'; import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs'; import { checkMountain, cut, draw, Spacing, whole } from './snowLand.mjs';
const commit = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim(), url = `https://cdn.jsdelivr.net/gh/sunososobro-hub/mapmoor@${commit}/dist/`;
/** The real Terrain Tiles (small islands and Mount Fuji have no other heights), read by what Tin had before it moved here and by dist/: the same to the last bit (#6) */
async function checkTerrainTiles() {
  const before = 'https://raw.githubusercontent.com/sunososobro-hub/tin-apocalypse/a126801a/src/app/terrain/TerrariumElevationFetcher.ts', r = await fetch(before); assert.equal(r.status, 200, before);
  const { code } = await transform((await r.text()).replace(/^import showTerrainNotice .*$/m, 'const showTerrainNotice = text => { throw new Error(text); };'), { loader: 'ts', format: 'iife', globalName: 'Before' });
  const browser = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage(); await page.route('https://game.test/', x => x.fulfill({ contentType: 'text/html', body: '<!doctype html>' })); await page.goto('https://game.test/');
    await page.addScriptTag({ content: await dist('mapmoor.js') }); await page.addScriptTag({ content: code });
    // name, latitude, longitude, and between which heights it has to be. Meters
    for (const [name, lat, lon, low, high] of [['Mount Fuji, top', 35.3606, 138.7274, 3600, 3800], ['Mount Fuji, #1040', 35.4719, 138.7919, 700, 1200], ['Ludao, Huoshaoshan', 22.6640, 121.4860, 100, 290], ['Ludao, Nanliao harbor', 22.6592, 121.4752, 0, 30], ['the sea', 22.7000, 121.3000, 0, 0]])
      for (const zoom of [12, 9]) {
        const x = (lon + 180) / 360 * 2 ** zoom, y = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** zoom;
        const { wrong, height, errors } = await page.evaluate(async ([x, y, zoom, at]) => {
          const errors = [], source = Mapmoor.createTerrariumSource({ endpoint: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium', onError: e => errors.push(e.message) });
          const [old, now] = await Promise.all([Before.default.fetch(x, y, zoom), source.fetchHeights(x, y, zoom)]);
          return { wrong: now.reduce((n, h, i) => n + !Object.is(h, old[i]), 0) + Math.abs(now.length - old.length), height: now[at], errors };
        }, [Math.floor(x), Math.floor(y), zoom, Math.floor(y % 1 * 512) * 512 + Math.floor(x % 1 * 512)]);
        console.log(`${name}, zoom ${zoom}: ${height} m, ${wrong} of 262144 pixels differ`);
        assert.deepEqual([errors, wrong], [[], 0]); if (zoom === 12) assert.ok(height >= low && height <= high, `${name}: ${height} m`);
      }
    await checkSnow(page);
  } finally { await browser.close(); }
}
/** Snow on the real Mount Fuji (#107): nothing else has its heights, and they come from the real Terrain Tiles. The picture is kept by the run */
async function checkSnow(page) {
  const lat = 35.3606, lon = 138.7274, size = 512, half = size / 2, left = Math.round((lon + 180) / 360 * 4096 * size) - half, top = Math.round((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 4096 * size) - half;
  const { heights, errors } = await page.evaluate(async ([left, top, size]) => {
    const errors = [], out = new Float32Array(size * size), source = Mapmoor.createTerrariumSource({ endpoint: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium', onError: e => errors.push(e.message) });
    for (let y = Math.floor(top / size); y * size < top + size; y++) for (let x = Math.floor(left / size); x * size < left + size; x++) {
      const tile = await source.fetchHeights(x, y, 12);
      for (let i = 0; i < tile.length; i++) { const column = x * size + i % size - left, row = y * size + Math.floor(i / size) - top; if (column >= 0 && row >= 0 && column < size && row < size) out[row * size + column] = tile[i]; }
    }
    return { heights: [...out], errors };
  }, [left, top, size]);
  assert.deepEqual(errors, []); assert.ok(Math.max(...heights.filter((_, i) => i % 7 === 0)) > 3600);
  const api = new Function(`${await dist('mapmoor.js')}\nreturn Mapmoor;`)(), land = { size, heights: Float32Array.from(heights), scale: 1 / Math.cos(lat * Math.PI / 180), heightScale: 1, spacing: Spacing }, rules = { line: 2700, edge: 500, sun: 180 };
  const all = api.createSnowMap(whole(land), rules); mkdirSync('shots', { recursive: true }); writeFileSync('shots/snow-fuji.png', draw(land, all));
  checkMountain(api, land, rules, 'Mount Fuji');
  for (const [c, r] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const part = api.createSnowMap(cut(land, 256, c, r), rules); for (let i = 0; i < 65536; i++) assert.equal(part?.amount[i] ?? 0, all.amount[(r * 256 + (i >> 8)) * size + c * 256 + (i & 255)], `tile ${c},${r}`); }
  const times = Array.from({ length: 21 }, () => { const from = performance.now(); api.createSnowMap(whole(land), rules); return performance.now() - from; }).sort((a, b) => a - b); console.log(`Mount Fuji, 512 x 512: ${times[10].toFixed(1)} ms`);
}
const wait = ms => new Promise(r => setTimeout(r, ms));
try {
  for (const f of ['manifest.json', ...Object.keys(manifest.files)]) for (let i = 0; ; i++) {
    const r = await fetch(url + f).catch(e => ({ ok: false, status: e.message })); if (r.ok) { console.log(`${f}: on the CDN, ${(await r.arrayBuffer()).byteLength} B`); break; }
    if (i === 5) throw new Error(`${url}${f}: ${r.status}`); await wait(5000);
  }
  const wire = await fetch(url + 'mapmoor.js', { headers: { 'accept-encoding': 'br' } }); console.log(`mapmoor.js: ${manifest.files['mapmoor.js'].bytes} B, sent as ${wire.headers.get('content-encoding')}, ${wire.headers.get('content-length') ?? 'unknown'} B`);
  const list = r => r.fulfill({ json: { game: { commit, build: manifest.build } }, headers: { 'access-control-allow-origin': '*' } }), mid = a => a.sort((x, y) => x - y)[a.length >> 1];
  for (const mode of ['webgpu', 'webgl2']) {
    const runs = [];
    for (let i = 0; i < 5; i++) {
      const r = await visit({ mode, channel: 'game' }, [['**/versions.json', list]]);
      assert.deepEqual([r.error, r.source, r.commit, r.build], [undefined, 'online', commit, manifest.build], `${mode}: ${r.onlineError}`); for (const w of r.workers) assert.deepEqual([w.source, w.commit, w.build], ['online', commit, manifest.build]);
      runs.push(r.times);
    }
    console.log(`${mode}, median of 5 new visits: ` + Object.keys(runs[0]).map(k => `${k} ${mid(runs.map(t => t[k])).toFixed(1)}`).join(', '));
  }
  // the real version list: reachable, and nothing in it yet is a normal answer
  const real = await fetch('https://raw.githubusercontent.com/sunososobro-hub/mapmoor/main/versions.json'); console.log(`versions.json on main: HTTP ${real.status}`);
  await checkTerrainTiles();
  console.log('online: ok');
} finally { await close(); }

// Temporary (#141), goes before the merge
if (process.env.GITHUB_ACTIONS) (await import('node:child_process')).spawnSync('python3', ['-u', 'tools/map/foresttypes_probe.py'], {stdio: 'inherit', timeout: 760000});
