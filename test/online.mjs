// The commit that is checked out, from the real CDN. Prints what loading costs. Only the version list is pretended: the commit is not published yet.
import assert from 'node:assert/strict'; import { execSync } from 'node:child_process'; import { close, dist, manifest, visit } from './page.mjs';
import { transform } from 'esbuild'; import { chromium } from 'playwright';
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
  } finally { await browser.close(); }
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
