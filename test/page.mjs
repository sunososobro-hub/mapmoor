// A small game page for browser.mjs and online.mjs: draws all the time with WebGPU or WebGL 2, has one classic and one module worker, and loads dist/.
import { createServer } from 'node:http'; import { readFile } from 'node:fs/promises'; import { chromium } from 'playwright';
export const dist = f => readFile(new URL(`../dist/${f}`, import.meta.url), 'utf8');
export const manifest = JSON.parse(await dist('manifest.json'));
const loader = await dist('loader.js');
// the game's bundler turns the loader into a plain script for a classic worker; this does the same
const classic = loader.replace(/^export \{[^}]*\};?\s*$/m, ''); if (classic === loader || /^export /m.test(classic)) throw new Error('loader.js: exports not found');
export const ask = { kind: 'footway', tags: { pathType: 'footway' }, object: 'way/1', choices: { 'way/1': 'grass' } };
const after = `const ask = ${JSON.stringify(ask)}; addEventListener('message', e => heard.push(e.data)); const heard = [];
  ready.then(r => postMessage({ source: r.source, commit: r.commit, build: r.build, info: r.api.mapmoorInfo(), ground: r.api.classifyGround(ask), left: Object.keys(globalThis).filter(k => /mapmoor/i.test(k)), heard }), e => postMessage({ error: e.message }));`;
const files = {
  '/loader.js': loader, '/local.js': await dist('mapmoor.js'),
  '/classic.js': `const { ready } = (() => { ${classic}\nreturn { ready: receiveMapmoor({ needs: ['mapmoorInfo', 'classifyGround'] }) }; })(); ${after}`,
  '/module.js': `import { receiveMapmoor } from '/loader.js'; const ready = receiveMapmoor({ needs: ['mapmoorInfo', 'classifyGround'] }); ${after}`,
  '/odd.js': `import { receiveMapmoor } from '/loader.js'; const ready = receiveMapmoor({ evaluate: async () => ({ version: '0', build: 'f'.repeat(16), mapmoorInfo() {} }) }); ${after}`,
  '/': `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><canvas width="64" height="64"></canvas><script type="module">
import { loadMapmoor } from '/loader.js';
/** Clears a small picture each frame and reads it back, so the graphics really run while the code is loaded */
async function graphics(mode) {
  if (mode === 'webgl2') {
    const gl = document.querySelector('canvas').getContext('webgl2'); if (!gl) throw new Error('no WebGL 2');
    return { name: gl.constructor.name, async frame() { gl.clearColor(0, 1, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); const p = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p); return p[1]; } };
  }
  const adapter = await navigator.gpu?.requestAdapter(); if (!adapter) throw new Error('no WebGPU');
  const device = await adapter.requestDevice(), texture = device.createTexture({ size: [64, 64], format: 'rgba8unorm', usage: 17 });
  return { name: device.constructor.name, async frame() {
    const to = device.createBuffer({ size: 256, usage: 9 }), e = device.createCommandEncoder();
    e.beginRenderPass({ colorAttachments: [{ view: texture.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 1, 0, 1] }] }).end();
    e.copyTextureToBuffer({ texture }, { buffer: to, bytesPerRow: 256 }, [1, 1]); device.queue.submit([e.finish()]); await to.mapAsync(1); return new Uint8Array(to.getMappedRange())[1]; } };
}
window.run = async ({ mode, workers = ['classic', 'module'], ...options }) => {
  const g = await graphics(mode); let on = true, frames = 0, wrong = 0;
  const drawing = (async () => { while (on) { if (await g.frame() !== 255) wrong++; frames++; await new Promise(r => setTimeout(r)); } })();
  const made = workers.map(w => new Worker('/' + w + '.js', w === 'classic' ? {} : { type: 'module' }));
  const said = made.map(w => new Promise((ok, bad) => { w.onmessage = e => ok(e.data); w.onerror = e => bad(new Error(e.message || 'worker failed')); }));
  const local = await (await fetch('/local.js')).text(), out = {};
  try {
    const m = await loadMapmoor({ needs: ['mapmoorInfo', 'classifyGround'], local, workers: made, ...options });
    Object.assign(out, { source: m.source, commit: m.commit, build: m.build, onlineError: m.onlineError, times: m.times, info: m.api.mapmoorInfo(), ground: m.api.classifyGround(${JSON.stringify(ask)}) });
  } catch (e) { out.error = e.message; }
  out.workers = await Promise.all(said); out.left = Object.keys(window).filter(k => /mapmoor/i.test(k)); await g.frame(); on = false; await drawing; made.forEach(w => w.terminate());
  return { ...out, frames, wrong, graphics: g.name };
};
window.ready = true;</script>` };
const server = createServer((q, r) => { const body = files[q.url]; r.writeHead(body === undefined ? 404 : 200, { 'content-type': q.url === '/' ? 'text/html' : 'text/javascript' }); r.end(body); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), args: ['--no-sandbox', '--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-angle=vulkan', '--disable-vulkan-surface', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
export const close = async () => { await browser.close(); server.close(); };
/** `routes`: [pattern, handler] pairs that stand in for the network */
export async function visit(options, routes = []) {
  const context = await browser.newContext(), page = await context.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  try { for (const [u, f] of routes) await page.route(u, f); await page.goto(`http://127.0.0.1:${server.address().port}/`); await page.waitForFunction('window.ready'); return { ...await page.evaluate(o => window.run(o), options), errors }; } finally { await context.close(); }
}
