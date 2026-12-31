import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// the built code, as a game runs it
const api = new Function(`${readFileSync(new URL('../dist/mapmoor.js', import.meta.url), 'utf8')}\nreturn Mapmoor;`)();
const tile = new Uint8Array(readFileSync(new URL('fixtures/54821_28082.pbf', import.meta.url)));

test('a map tile reads as the parser in tin-apocalypse read it', async () => {
	let seed = 1;
	const random = Math.random;
	Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
	try {
		const c = await api.createVectorTileReader(async () => tile.slice().buffer).getCollection({ x: 54821, y: 28082, zoom: 16 });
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
