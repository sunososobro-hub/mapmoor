// The shared geometry code answers what the code of tin-apocalypse answered: fixtures/geometry.json is written by docs/d1/compare.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
// @ts-ignore no types
import {askMadeUpRoads, askMath, askStreets, askTile, loadHere} from './geometry.mjs';
// @ts-ignore no types
import {readSkeletons} from './skeletons.mjs';

const read = (f: string): Buffer => readFileSync(new URL(f, import.meta.url));
const wanted = JSON.parse(read('fixtures/geometry.json').toString()), all = await loadHere(readSkeletons('tile'));

test('on made-up numbers', () => assert.deepEqual(askMath(all), wanted.math));

test('on made-up roads', () => assert.deepEqual(askMadeUpRoads(all), wanted.roads));

test('on the areas and roads of a real tile', async () => {
	const api = new Function(`${read('../dist/mapmoor.js')}\nreturn Mapmoor;`)(), data = new Uint8Array(read('fixtures/54821_28082.pbf'));
	const map = await api.createVectorTileReader(async () => data.slice().buffer).getCollection({x: 54821, y: 28082, zoom: 16});
	assert.deepEqual(askTile(all, map), wanted.tile);
	assert.deepEqual(await askStreets(all, map, {x: 54821, y: 28082}), wanted.streets);
});
