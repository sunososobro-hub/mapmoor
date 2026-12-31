// The commit that is checked out, from the real CDN. Prints what loading costs. Only the version list is pretended: the commit is not published yet.
import assert from 'node:assert/strict'; import { execSync } from 'node:child_process'; import { close, manifest, visit } from './page.mjs';
const commit = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim(), url = `https://cdn.jsdelivr.net/gh/sunososobro-hub/mapmoor@${commit}/dist/`;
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
  console.log('online: ok');
} finally { await close(); }
