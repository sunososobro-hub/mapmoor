// What kind of wood grows where (#141, docs/forest-types.md): how a game reads it, and which trees stand at which height
import test from 'node:test'; import assert from 'node:assert/strict';
// @ts-ignore no types
import Pbf from 'pbf';
import { Tile } from '../src/vector/providers/pbf/vector_tile.cjs'; import { load } from './built.ts';
const api = load(), at = { x: 1, y: 2, zoom: 16 }, { bamboo, conifer, plantedConifer, mixed, broadleaved, windbreak } = api.getForestTypes(), E = 4096;
const zigzag = (n: number) => (n << 1) ^ (n >> 31);

/** A box of each kind, from 0 to 1 to the east and to the south, in the layer of the types, and a wood */
function tile(...boxes: [kind: string, west: number, north: number, east: number, south: number][]): ArrayBuffer {
	const pbf = new Pbf(), corner = (v: number) => Math.round(v * (E - 1));
	const ring = ([, w, n, e, s]: (typeof boxes)[number]) => { const [x, y, X, Y] = [w, n, e, s].map(corner); return [9, zigzag(x), zigzag(y), 26, zigzag(X - x), 0, 0, zigzag(Y - y), zigzag(x - X), 0, 15]; };
	const layers = [{ version: 2, name: 'natural', extent: E, keys: ['type'], values: [{ string_value: 'forest' }], features: [{ type: 3, tags: [0, 0], geometry: ring(['', 0, 0, 1, 1]) }] }];
	if (boxes.length) layers.push({ version: 2, name: 'woodType', extent: E, keys: ['type', 'leafType'], values: [{ string_value: 'woodType' }, ...boxes.map(([kind]) => ({ string_value: kind }))], features: boxes.map((b, i) => ({ type: 3, tags: [0, 0, 1, i + 1], geometry: ring(b) })) });
	(Tile as any).write({ layers }, pbf);
	return pbf.finish().slice().buffer as ArrayBuffer;
}
const two = async () => tile(['bamboo', 0, 0, 0.5, 0.5], ['plantedConifer', 0.5, 0, 1, 1], ['something new', 0, 0.5, 0.5, 1]);

test('nobody sees the types unless a game asks for them, and never as an area', async () => {
	const plain = await api.createVectorTileReader(async () => tile()).getCollection(at);
	assert.deepEqual(await api.createVectorTileReader(two).getCollection(at), plain);
	assert.deepEqual(await api.createVectorTileReader(two, { forestTypes: true }).getFeaturesOfTypes(1, 2, 16, ['forest', 'woodType']), plain);
	const { forestTypes, ...rest } = await api.createVectorTileReader(two, { forestTypes: true }).getCollection(at);
	assert.deepEqual(rest, plain);
	assert.equal(forestTypes.length, api.getForestTypeGrid().size ** 2);
	assert.equal((await api.createVectorTileReader(async () => tile(), { forestTypes: true }).getCollection(at)).forestTypes, undefined, 'older tiles');
	// so the wood has the same room
	assert.deepEqual(api.getForestRoom({ map: rest, scale: 1 }), api.getForestRoom({ map: plain, scale: 1 }));
});

test('each place has the type drawn there: north and east from the south-west corner', async () => {
	const { forestTypes } = await api.createVectorTileReader(two, { forestTypes: true }).getCollection(at), read = (n: number, e: number) => api.readForestType(forestTypes, n, e);
	assert.equal(read(0.9, 0.1), bamboo); assert.equal(read(0.9, 0.9), plantedConifer); assert.equal(read(0.1, 0.9), plantedConifer);
	assert.equal(read(0.1, 0.1), 0, 'a name this version does not know');
	assert.equal(read(1, 0), bamboo); assert.equal(read(1.01, -0.01), bamboo); assert.equal(api.readForestType(null, 0.5, 0.5), 0); assert.equal(api.readForestType(undefined, 0.5, 0.5), 0);
	// two that meet leave no cell between them
	assert.ok([...forestTypes.subarray(32 * 64)].every((type: number) => type > 0));
});

test('the trees of a type change with the height, little by little', () => {
	const most = (type: number, height: number) => Object.entries<number>(api.getForestStands(type, height)).sort((a, b) => b[1] - a[1])[0][0];
	assert.deepEqual([100, 1200, 2100, 2800, 3300].map(h => most(conifer, h)), ['pine', 'pine', 'cypress', 'hemlock', 'fir']);
	assert.deepEqual([100, 1200, 2200, 2850, 3400].map(h => most(plantedConifer, h)), ['pine', 'cedar', 'cypress', 'hemlock', 'fir']);
	let last = api.getForestStands(conifer, 0);
	for (let h = 0; h <= 3900; h += 10) for (const type of Object.values<number>(api.getForestTypes())) {
		const stands = api.getForestStands(type, h);
		assert.ok(Math.abs(Object.values<number>(stands).reduce((a, b) => a + b) - 1) < 1e-9, `${type} at ${h}`);
		assert.ok(Object.values<number>(stands).every(share => share > 0));
		if (type === conifer) { for (const s of Object.keys({ ...last, ...stands })) assert.ok(Math.abs((stands[s] ?? 0) - (last[s] ?? 0)) < 0.05, `${s} at ${h}`); last = stands; }
	}
});

test('other rules of a game, and nothing where nobody says what wood it is', () => {
	assert.equal(api.getForestStands(0, 500), null);
	assert.deepEqual(api.getForestStands(broadleaved, 500), { broadleaved: 1 });
	assert.deepEqual(api.getForestStands(windbreak, 5), { casuarina: 1 }); assert.deepEqual(api.getForestStands(windbreak, 300), { broadleaved: 1 });
	assert.deepEqual(api.getForestStands(mixed, 100, { mixed: 0.25 }), { broadleaved: 0.75, pine: 0.25 });
	assert.deepEqual(api.getForestStands(conifer, 900, { conifer: [['pine', 0], ['fir', 500]] }), { fir: 1 });
});
