// Real Chromium with a pretend CDN: page + classic worker + module worker, on WebGPU and on WebGL 2 (drawn in software; says nothing about phones).
import assert from 'node:assert/strict'; import { close, dist, manifest, visit } from './page.mjs';
const commit = 'a'.repeat(40), code = await dist('mapmoor.js'), cors = { 'access-control-allow-origin': '*' };
const list = r => r.fulfill({ json: { game: { commit, build: manifest.build } }, headers: cors }), js = body => r => r.fulfill({ contentType: 'text/javascript', body, headers: cors });
const cases = [
  ['online', list, js(code), null], ['offline', r => r.abort(), r => r.abort(), /no release/], ['no answer', list, () => {}, /no answer in 1500 ms/],
  ['missing file', list, r => r.fulfill({ status: 404, headers: cors }), /HTTP 404/], ['another build', list, js(code.replace(manifest.build, '1'.repeat(16))), /wrong build/], ['broken code', list, js(code.slice(0, 300)), /could not be run/],
];
try {
  for (const mode of ['webgpu', 'webgl2']) for (const [name, versions, file, reason] of cases) {
    const what = `${mode}, ${name}`, r = await visit({ mode, channel: 'game', versionsTimeoutMs: 1000, timeoutMs: 1500 }, [['**/versions.json', versions], ['**/dist/mapmoor.js', file]]);
    const want = reason ? ['local', null, manifest.build] : ['online', commit, manifest.build];
    assert.equal(r.error, undefined, what); assert.deepEqual([r.source, r.commit, r.build], want, what); reason ? assert.match(r.onlineError, reason, what) : assert.equal(r.onlineError, null, what);
    assert.equal(r.info.build, manifest.build, what); assert.deepEqual(r.ground, { material: 'grass', basis: 'object' }, what); for (const w of r.workers) assert.deepEqual(w.ground, r.ground, what); assert.deepEqual(r.left, [], `${what}: nothing left on the page`);
    assert.equal(r.workers.length, 2); for (const w of r.workers) { assert.deepEqual([w.source, w.commit, w.build], want, what); assert.deepEqual(w.info, r.info, what); assert.deepEqual([w.left, w.heard], [[], []], what); }
    assert.equal(r.graphics, mode === 'webgpu' ? 'GPUDevice' : 'WebGL2RenderingContext', what); assert.ok(r.frames > 0 && r.wrong === 0, what);
    if (name !== 'broken code') assert.deepEqual(r.errors, [], what);
    console.log(`${what}: ${r.source}; page and 2 workers on ${r.build}; ${Object.entries(r.times).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', ')}`);
  }
  const odd = await visit({ mode: 'webgl2', channel: 'game', workers: ['classic', 'odd'] }, [['**/versions.json', list], ['**/dist/mapmoor.js', js(code)]]);
  assert.match(odd.error, /wrong build/); for (const w of odd.workers) assert.match(w.error, /wrong build/); console.log('a worker on another build: stopped, and so is everyone else');
  console.log('browser: ok');
} finally { await close(); }
