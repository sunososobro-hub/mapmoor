// The shared geometry code answers what the code of tin-apocalypse answered: fixtures/geometry.json is written by docs/d1/compare.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
// @ts-ignore no types
import {askMadeUpRoads, askMath, askPoints, askStreets, askSurfaces, askTile, loadHere, makeHere} from './geometry.mjs';
// @ts-ignore no types
import {readSkeletons} from './skeletons.mjs';

const read = (f: string): Buffer => readFileSync(new URL(f, import.meta.url));
const wanted = JSON.parse(read('fixtures/geometry.json').toString()), all = await loadHere(readSkeletons('tile'));

test('on made-up numbers', () => assert.deepEqual(askMath(all), wanted.math));

test('on made-up roads', () => assert.deepEqual(askMadeUpRoads(all), wanted.roads));

test('on every kind of point and on wires', () => assert.deepEqual(askPoints(all), wanted.points));

const api = new Function(`${read('../dist/mapmoor.js')}\nreturn Mapmoor;`)();
const readTile = (x: number, y: number): Promise<any> => {
	const data = new Uint8Array(read(`fixtures/${x}_${y}.pbf`));
	return api.createVectorTileReader(async () => data.slice().buffer).getCollection({x, y, zoom: 16});
};

test('on the areas and roads of a real tile', async () => {
	const map = await readTile(54821, 28082);
	assert.deepEqual(askTile(all, map), wanted.tile);
	assert.deepEqual(await askStreets(all, map, {x: 54821, y: 28082}), wanted.streets);
	assert.deepEqual(askSurfaces(all, map, {x: 54821, y: 28082}, makeHere(all)), wanted.surfaces);
});

test('on roads with a divider in the middle', async () =>
	assert.deepEqual(askSurfaces(all, await readTile(54735, 28238), {x: 54735, y: 28238}, makeHere(all)), wanted.dividedRoads));
