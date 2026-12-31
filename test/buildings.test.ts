// The buildings of tin-apocalypse as they were before the move (docs/d3.md): the questions and the answers have to fit each other
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
// @ts-ignore no types
import { getRoofCases } from './roofCases.mjs';

const kept = JSON.parse(readFileSync(new URL('fixtures/buildings.json', import.meta.url), 'utf8'));
const api = new Function(`${readFileSync(new URL('../dist/mapmoor.js', import.meta.url), 'utf8')}\nreturn Mapmoor;`)();

test('every roof case has an answer', () => {
  assert.deepEqual(getRoofCases().map((c: { name: string }) => c.name).sort(), Object.keys(kept.roofs).sort());
});

test('the buildings of the kept tiles go with the tiles', async () => {
  for (const [at, { slope, flat }] of Object.entries<any>(kept.tiles)) {
    const [x, y] = at.split('_').map(Number);
    const tile = new Uint8Array(readFileSync(new URL(`fixtures/${at}.pbf`, import.meta.url)));
    const { areas } = await api.createVectorTileReader(async () => tile.buffer).getCollection({ x, y, zoom: 16 });
    const ids = new Set(areas.map((a: any) => String(a.osmReference?.id)));
    assert.equal(slope.rows.length, slope.buildings, at);
    assert.equal(flat.buildings, slope.buildings, `${at}: the land changes no number of buildings`);
    // in Taiwan a long block is cut into houses with numbers of their own
    if (slope.instances.of.house) continue;
    for (const row of slope.rows) assert.ok(ids.has(row.split('/')[0]), `${at}: ${row}`);
  }
});
