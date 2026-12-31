import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExtraLandOptions, FetchHeights } from '../src/terrain.d.ts';
import { load } from './built.ts';

const api = load();
const Size = 512;
const flat = (height: number): FetchHeights => async () => new Float32Array(Size * Size).fill(height);
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
/** Every number less the one before it in the row, as the height files are */
function pack(at: (column: number, row: number) => number): ArrayBuffer {
	const values = new Uint16Array(Size * Size);
	for (let row = 0; row < Size; row++) for (let i = 0, last = 0; i < Size; i++) { const v = at(i, row); values[row * Size + i] = v - last; last = v; }
	return values.buffer;
}
async function silent<T>(run: () => Promise<T>): Promise<T> {
	const { warn, error } = console;
	console.warn = console.error = () => {};
	try { return await run(); } finally { Object.assign(console, { warn, error }); }
}

test('decodes Terrarium pixels in metres, with the sea floor drawn at 0', () => {
	assert.deepEqual([...api.decodeTerrarium(new Uint8ClampedArray([128, 0, 0, 255, 143, 108, 128, 255, 127, 156, 0, 255]))], [0, 3948.5, 0]);
});

test('decodes a tile of our own heights, NaN where it has nothing', () => {
	const heights = api.decodeHeightTile(pack((i, row) => row === 1 ? 0 : (i + row + 500) * 4 + 1));
	assert.deepEqual([heights[0], heights[7], heights[Size], heights[2 * Size + 3]], [0.25, 7.25, NaN, 5.25]);
});

test('a file of heights that cannot be reached: the fallback, and what the game adds has the last word', async () => {
	const real = globalThis.fetch, asked: string[] = [];
	globalThis.fetch = async url => { asked.push(String(url)); return new Response('', { status: 404 }); };
	try {
		const source = api.createHeightSource({ url: 'https://map.test/h.pmtiles', fallback: flat(7), addOwn: (h: Float32Array, x: number) => h.map(v => v + x) });
		assert.equal((await silent(() => source.fetchHeights(3, 4, 12)) as Float32Array)[9], 10);
		assert.equal(asked[0], 'https://map.test/h.pmtiles');
	} finally { globalThis.fetch = real; }
});

test('a picture that does not come is tried again, then said once for each quarter; the ground stays at 0', async () => {
	const real = globalThis.fetch, asked: string[] = [], said: string[] = [];
	globalThis.fetch = async url => { asked.push(String(url)); return new Response('', { status: 503 }); };
	try {
		const source = api.createTerrariumSource({ endpoint: 'https://dem.test/t', retryDelaysMs: [0], onError: (e: Error) => said.push(e.message) });
		const heights = await silent(() => source.fetchHeights(5, 6, 11)) as Float32Array;
		assert.ok(heights.length === Size * Size && heights.every(h => h === 0));
		assert.equal(asked.length, 8);
		assert.deepEqual(said.sort(), ['10/12', '10/13', '11/12', '11/13'].map(at => `HTTP 503: https://dem.test/t/12/${at}.png`));
	} finally { globalThis.fetch = real; }
});

test('tiles are fetched two at a time and once each, and go when nobody uses them', async () => {
	const asked: string[] = [], answers: (() => void)[] = [];
	const loader = api.createHeightLoader({ keepsFullSize: false, fetchHeights: (x: number, y: number) => {
		asked.push(`${x},${y}`);
		return new Promise(resolve => answers.push(() => resolve(new Float32Array(Size * Size).map((_, i) => i % Size))));
	} });
	const tiles = [[1, 1], [1, 1], [2, 1], [3, 1]].map(([x, y], i) => loader.getOrLoadTile(x, y, 12, i));
	assert.equal(asked.length, 0);
	loader.update();
	assert.deepEqual(asked, ['1,1', '2,1']);
	answers.splice(0).forEach(answer => answer());
	const [first, again] = await Promise.all(tiles.slice(0, 3));
	assert.equal(first, again);
	assert.equal(first.getLevel(0), undefined);
	assert.deepEqual([...first.getLevel(1).data.slice(0, 3)], [0.5, 2.5, 4.5]);
	first.tracker.release(0);
	loader.update();
	assert.equal(loader.getTile(1, 1, 12), first, 'the other one still uses it');
	first.tracker.release(1);
	loader.update();
	assert.equal(loader.getTile(1, 1, 12), null);
	assert.deepEqual(asked, ['1,1', '2,1', '3,1']);
});

test('height at a place: null until it is there, and with what roads change', async () => {
	const heights = api.createHeightProvider(12, 13, { fetchHeights: flat(100), keepsFullSize: false });
	const { cellSize, blockCorners, indexSide } = api.getGroundGrid(), [x, z] = [2.8e6, 1.35e7];
	assert.equal(heights.getLandHeight(x, z, false), 0, 'flat until it is switched on');
	heights.setFallbackState(false);
	assert.equal(heights.getLandHeight(x, z, false), null);
	const World = 20037508.34, column = Math.floor((z + World) / (2 * World) * 4096), row = Math.floor((1 - (x + World) / (2 * World)) * 4096);
	const wanted = heights.heightLoader.getOrLoadTile(column, row, 12, 'test');
	heights.update(); await wanted;
	assert.ok(Math.abs(heights.getLandHeight(x, z, false) - 100) < 1e-9);
	assert.ok(Math.abs(heights.getLandHeight(x, z, true) - 100 / Math.cos(24.38 * Math.PI / 180)) < 0.2);
	// one meter up, all over a tile
	const index = new Int16Array(indexSide ** 2).fill(0), blocks = new Float32Array(blockCorners * 2).fill(1);
	heights.earthworks.add({ index, blocks }, Math.floor(x / cellSize) - 5, Math.floor(z / cellSize) - 5);
	assert.ok(Math.abs(heights.getHeightGlobalInterpolated(x, z, false) - 100 - Math.cos(24.38 * Math.PI / 180)) < 0.001);
	assert.ok(Math.abs(heights.getLandHeight(x, z, false) - 100) < 1e-9);
});

/** Somewhere in the sea: 40 m high, 10 m deep beyond 500 m from its middle, nothing beyond 900 m */
function makeLand(change: Partial<ExtraLandOptions> = {}) {
	const asked: string[] = [];
	const land = api.createExtraLand({
		origin: { lat: 10, lon: 130, x: 100, z: -50 }, box: { x0: -700, x1: 900, z0: -850, z1: 750 }, mapFile: 't/land.pmtiles',
		getHeightTile: async (zoom: number, x: number, y: number) => {
			asked.push(`${zoom}/${x}/${y}`);
			const pixel = 40075016.68 / 2 ** zoom / Size, half = 2 ** zoom * Size / 2;
			return pack((i, row) => {
				const at = land.toOwn((half - (y * Size + row) - 1) * pixel, (x * Size + i - half) * pixel), away = Math.hypot(at.x - 100, at.z + 50);
				return away > 900 ? 0 : away > 500 ? 90 * 50 : 140 * 50;
			});
		}, ...change
	});
	return { land, asked };
}

test('extra land lies where the caller says, on its own tiles only', () => {
	const { land } = makeLand(), at = land.toDegrees(100, -50), there = land.toMap(700, 300), back = land.toOwn(there.x, there.z);
	assert.ok(Math.abs(at.lat - 10) < 1e-9 && Math.abs(at.lon - 130) < 1e-9);
	assert.ok(Math.hypot(back.x - 700, back.z - 300) < 1e-6);
	assert.ok(land.toDegrees(100, -150).lat > 10 && land.toDegrees(200, -50).lon > 130);
	const tile = (zoom: number) => [Math.floor(310 / 360 * 2 ** zoom), Math.floor((1 - Math.asinh(Math.tan(10 * Math.PI / 180)) / Math.PI) / 2 * 2 ** zoom), zoom];
	assert.equal(land.getMapFile(...tile(16)), 't/land.pmtiles');
	assert.equal(land.getMapFile(tile(16)[0] + 9, tile(16)[1], 16), null);
	assert.deepEqual([land.isOnTile(...tile(9)), land.hasMap(...tile(9))], [true, false], 'far away its neighbors stay');
	assert.equal(makeLand({ leastMapZoom: 9 }).land.hasMap(...tile(9)), true);
	assert.throws(() => api.createExtraLand({ origin: { lat: 0, lon: 0 }, box: { x0: 0, x1: 1, z0: 0, z1: 1 } }), /heightUrl/);
});

test('extra land is put into the heights, and the rest of them stays', async () => {
	const { land, asked } = makeLand(), x = Math.floor(310 / 360 * 4096), y = Math.floor((1 - Math.asinh(Math.tan(10 * Math.PI / 180)) / Math.PI) / 2 * 4096);
	const heights = await flat(1234)(0, 0, 0), mixed: Float32Array = await land.addTo(heights, x, y, 12);
	assert.deepEqual([...new Set(mixed)].sort((a, b) => a - b), [-10, 40, 1234]);
	assert.ok(heights.every(h => h === 1234), 'what came in is not written to');
	assert.equal(await land.addTo(heights, x + 5, y, 12), heights);
	assert.equal(asked.length, 1);
	const broken = makeLand({ getHeightTile: async () => { throw new Error('offline'); } }).land;
	assert.equal(await silent(() => broken.addTo(heights, x, y, 12)), heights);
});

test('the finer heights: the land, the floor of the sea, nothing beyond; asked for again after an error', async () => {
	const { land } = makeLand(), at = (x: number, z: number) => Object.values(land.toMap(x, z));
	assert.equal(land.getLand(...at(100, -50)), null);
	await Promise.all([land.loadFine(), land.loadFine()]);
	assert.ok(Math.abs(land.getLand(...at(100, -50)) - 40) < 1e-9);
	assert.deepEqual([land.getLand(...at(100, 650)), Math.round(land.getFloor(...at(100, 650)))], [0, -10]);
	assert.equal(land.getFloor(...at(100, 2000)), null);
	let count = 0;
	const flaky = makeLand({ getHeightTile: async () => { count++; if (count === 1) throw new Error('offline'); return pack(() => 5050); } }).land;
	await silent(() => flaky.loadFine()); await settle();
	assert.equal(flaky.getLand(...Object.values(flaky.toMap(100, -50))), null);
	await flaky.loadFine();
	assert.ok(Math.abs(flaky.getLand(...Object.values(flaky.toMap(100, -50))) - 1) < 1e-9);
});
