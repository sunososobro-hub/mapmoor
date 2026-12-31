import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
// @ts-ignore no types
import Pbf from 'pbf';
import { Tile } from '../src/vector/providers/pbf/vector_tile.cjs';

// the built code, as a game runs it
const api = new Function(`${readFileSync(new URL('../dist/mapmoor.js', import.meta.url), 'utf8')}\nreturn Mapmoor;`)();
const tile = new Uint8Array(readFileSync(new URL('fixtures/54821_28082.pbf', import.meta.url)));

test('a map tile reads as the parser in tin-apocalypse read it', async () => {
	let seed = 1;
	const random = Math.random;
	Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
	try {
		const c = await api.createVectorTileReader(async () => tile.slice().buffer).getCollection({ x: 54821, y: 28082, zoom: 16 });
		// said since then: what the neighbour rules go by (#43)
		for (const { descriptor } of c.polylines) for (const name of ['pathClass', 'waterwayType', 'hasMappedWidth']) delete descriptor[name];
		assert.equal(createHash('sha256').update(JSON.stringify(c)).digest('hex').slice(0, 16), '7ef844128c1166a1');
	} finally {
		Math.random = random;
	}
});

test('no tile is an error for the reader, and null from a source that cannot be reached', async () => {
	await assert.rejects(api.createVectorTileReader(async () => null).getCollection({ x: 1, y: 2, zoom: 16 }), /Failed to fetch tile/);
	const real = globalThis.fetch, warn = console.warn, asked: string[] = [];
	globalThis.fetch = async (url) => { asked.push(String(url)); return new Response('', { status: 404 }); };
	console.warn = () => {};
	try {
		const source = api.createVectorTileSource({ endpoint: 'https://map.test', smallMapFile: (x: number) => x === 1 ? 't/small.pmtiles' : null });
		assert.equal(await source.fetchVectorTile(2, 2, 16), null);
		assert.equal(await source.getOwnMapInfo(), null);
		assert.deepEqual(asked, ['https://map.test/v/map.json'], 'left alone after an error');
		assert.equal(await source.fetchVectorTile(1, 2, 16), null);
		assert.equal(asked[1], 'https://map.test/t/small.pmtiles');
	} finally {
		globalThis.fetch = real;
		console.warn = warn;
	}
});

/** A tile of one layer of lines; values of a whole number are `sint`, other numbers `double` */
function lines(features: Record<string, string | number | boolean>[]): ArrayBuffer {
	const keys: string[] = [], values: object[] = [], pbf = new Pbf();
	const written = features.map(tags => ({ type: 2, geometry: [9, 0, 0, 10, 200, 200], tags: Object.entries(tags).flatMap(([key, value]) => {
		if (!keys.includes(key)) keys.push(key);
		values.push(typeof value === 'string' ? { string_value: value } : typeof value === 'boolean' ? { bool_value: value } : key === 'lanes' || key === 'layer' ? { sint_value: value } : { double_value: value });
		return [keys.indexOf(key), values.length - 1];
	}) }));
	(Tile as any).write({ layers: [{ version: 2, name: 'lines', extent: 4096, keys, values, features: written }] }, pbf);
	return pbf.finish().slice().buffer;
}
const read = (features: Record<string, string | number | boolean>[]) =>
	api.createVectorTileReader(async () => lines(features)).getCollection({ x: 1, y: 2, zoom: 16 });

test('lanes of a road without a lanes tag', async () => {
	const road = (tags: Record<string, string | number | boolean>) => ({ type: 'path', pathType: 'secondary', ...tags });
	const c = await read([road({ oneway: true }), road({ pathType: 'tertiary', oneway: true }), road({ pathType: 'residential', oneway: true }),
		road({ pathType: 'primary_link', oneway: true }), road({ oneway: true, lanes: 3 })]);
	assert.deepEqual(c.polylines.map((p: any) => p.descriptor.lanesForward + p.descriptor.lanesBackward), [2, 2, 1, 1, 3]);
});

test('a seawall is a low parapet, unless the map gives its height', async () => {
	const c = await read([{ type: 'wall', wallType: 'seawall' }, { type: 'wall', wallType: 'seawall', height: 2.5 }, { type: 'wall' }]);
	assert.deepEqual(c.polylines.map((p: any) => p.descriptor.height), [1, 2.5, 3]);
});

test('walls against the sea are kept apart from the lines that are drawn', async () => {
	const c = await read([{ type: 'seaGroyne', width: 4, material: 'rock' }, { type: 'wall' }]);
	assert.equal(c.polylines.length, 1);
	assert.deepEqual(c.seaBarriers.map((p: any) => [p.descriptor.type, p.descriptor.barrierKind, p.descriptor.width, p.descriptor.material]), [['seaBarrier', 'groyne', 4, 'rock']]);
	assert.equal((await read([{ type: 'wall' }])).seaBarriers, undefined);
});

test('bridges are kept apart from the lines that are drawn', async () => {
  const c = await read([{ type: 'bridge', width: 9, layer: 2 }, { type: 'bridge' }, { type: 'wall' }]);
  assert.equal(c.polylines.length, 1);
  assert.deepEqual(c.bridges.map((p: any) => [p.descriptor.type, p.descriptor.bridgeLayer, p.descriptor.width]), [['bridge', 2, 9], ['bridge', 0, undefined]]);
  const [hung, plain] = (await read([{ type: 'bridge', 'bridge:structure': 'suspension' }, { type: 'bridge' }])).bridges;
  assert.equal(hung.descriptor.bridgeStructure, 'suspension');
  assert.equal('bridgeStructure' in plain.descriptor, false);
  assert.equal((await read([{ type: 'wall' }])).bridges, undefined);
});
