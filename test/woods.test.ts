// Woods OpenStreetMap does not have (#121, docs/woods.md): the rules of the cut, and how a game reads them
import test from 'node:test'; import assert from 'node:assert/strict'; import { spawnSync } from 'node:child_process'; import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; 
// @ts-ignore no types
import Pbf from 'pbf';
import { Tile } from '../src/vector/providers/pbf/vector_tile.cjs'; import { load } from './built.ts';
const api = load(), tools = fileURLToPath(new URL('../tools/map/', import.meta.url));

/** One square of 149 m per layer */
function tile(...kinds: [layer: string, type: string][]): ArrayBuffer {
	const pbf = new Pbf();
	(Tile as any).write({ layers: kinds.map(([name, type]) => ({ version: 2, name, extent: 4096, keys: ['type'], values: [{ string_value: type }], features: [{ type: 3, tags: [0, 0], geometry: [9, 0, 0, 26, 2000, 0, 0, 2000, 1999, 0, 15] }] })) }, pbf);
	return pbf.finish().slice().buffer as ArrayBuffer;
}
const at = { x: 1, y: 2, zoom: 16 }, both = async () => tile(['natural', 'forest'], ['woodFill', 'woodFill'], ['common', 'grass']);
const kinds = (c: any) => c.areas.map(({ descriptor: { type, isFilled } }: any) => isFilled ? `${type}, filled` : type);

test('filled woods are not there unless a game asks for them', async () => {
	assert.deepEqual(kinds(await api.createVectorTileReader(both).getCollection(at)), ['forest', 'grass']);
	assert.deepEqual(kinds(await api.createVectorTileReader(both).getFeaturesOfTypes(1, 2, 16, ['forest', 'woodFill'])), ['forest']);
	assert.deepEqual(await api.createVectorTileReader(both).getCollection(at), await api.createVectorTileReader(async () => tile(['natural', 'forest'], ['common', 'grass'])).getCollection(at));
});

test('a game that asks gets them as forests it can tell from the mapped ones, also as the neighbours of a tile', async () => {
	const reader = api.createVectorTileReader(both, { filledWoods: true });
	assert.deepEqual(kinds(await reader.getCollection(at)), ['forest', 'forest, filled', 'grass']);
	assert.deepEqual(kinds(await reader.getFeaturesOfTypes(1, 2, 16, ['forest'])), ['forest', 'forest, filled']);
	assert.deepEqual(kinds(await reader.getFeaturesOfTypes(1, 2, 16, ['grass'])), ['grass']);
	assert.deepEqual(kinds(await api.createVectorTileReader(async () => tile(['natural', 'forest']), { filledWoods: true }).getCollection(at)), ['forest'], 'older tiles');
});

test('trees stand in filled woods as in mapped ones', async () => {
	const room = async (...kinds: [string, string][]) => api.getForestRoom({ map: await api.createVectorTileReader(async () => tile(...kinds), { filledWoods: true }).getCollection(at), scale: 1 });
	const filled = await room(['woodFill', 'woodFill']);
	assert.ok(filled!.some((n: number) => n > 200));
	assert.deepEqual(filled, await room(['natural', 'forest']));
});

test('the rules of the cut (tools/map/woods_test.py, foresttypes_test.py, kerbpaint_test.py)', () => {
	const run = (args: string[], packages = '') => spawnSync('python3', args, { encoding: 'utf8', env: { ...process.env, PYTHONPATH: packages } });
	let packages = '';
	try {
		if (run(['-c', 'import numpy, rasterio, contourpy, shapefile, shapely, pyogrio, pyproj']).status !== 0) {
			packages = mkdtempSync(path.join(tmpdir(), 'woods-'));
			const installed = run(['-m', 'pip', 'install', '-q', '--target', packages, '-r', path.join(tools, 'woods-needs.txt')]);
			assert.equal(installed.status, 0, installed.stderr);
		}
		for (const file of ['woods_test.py', 'foresttypes_test.py', 'kerbpaint_test.py']) {
			const { status, stderr } = run([path.join(tools, file)], packages);
			assert.equal(status, 0, stderr);
		}
	} finally { if (packages) rmSync(packages, { recursive: true, force: true }); }
});
