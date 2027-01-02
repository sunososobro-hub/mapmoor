// The layers and road tags of #155, as the built code reads them
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {load} from './built.ts';

const require = createRequire(import.meta.url);
const Pbf = require('pbf');
const {Tile} = require('../src/vector/providers/pbf/vector_tile.cjs');
const api: any = load();

type Tags = Record<string, string | number>;
const Point = [9, 200, 200], Line = [9, 0, 0, 10, 200, 200], Area = [9, 0, 0, 26, 400, 0, 0, 400, 399, 0, 15];

/** A tile with one feature of each kind the cut has since #155, a wall and a road */
function tile(layers: [string, 1 | 2 | 3, Tags][]): ArrayBuffer {
	const pbf = new Pbf();
	Tile.write({layers: layers.map(([name, type, tags]) => ({
		version: 2, name, extent: 4096, keys: Object.keys(tags),
		values: Object.values(tags).map(value => typeof value === 'string' ? {string_value: value} : Number.isInteger(value) ? {sint_value: value} : {double_value: value}),
		features: [{type, geometry: [Point, Line, Area][type - 1], tags: Object.keys(tags).flatMap((_, i) => [i, i])}]
	}))}, pbf);
	return pbf.finish().slice().buffer;
}

const road = (tags: Tags): [string, 2, Tags] => ['highways', 2, {type: 'path', pathType: 'secondary', ...tags}];
const Old: [string, 1 | 2 | 3, Tags][] = [['barriers', 2, {type: 'wall'}], road({}), ['point', 1, {type: 'bench'}]];
const New: [string, 1 | 2 | 3, Tags][] = [
	['landUse', 3, {type: 'landUse', landuse: 'retail', osmId: 7, osmType: 1}],
	['park', 3, {type: 'park'}],
	['worship', 3, {type: 'placeOfWorship', religion: 'taoist', name: '保安宮'}],
	['crossing', 1, {type: 'crossing', crossing: 'marked', 'crossing:markings': 'zebra'}],
	['gate', 1, {type: 'gate', barrier: 'lift_gate', osmId: 5158063933, osmType: 0}],
	['retainingWall', 2, {type: 'retainingWall', height: 2.5}],
	['lodging', 1, {type: 'lodging', tourism: 'guest_house', name: 'inn', 'name:en': 'Inn'}]
];
const All = ['landUses', 'parks', 'worship', 'crossings', 'gates', 'retainingWalls', 'lodgings'];
const read = (layers: [string, 1 | 2 | 3, Tags][], options?: object) =>
	api.createVectorTileReader(async () => tile(layers), options).getCollection({x: 1, y: 2, zoom: 16});

test('a game that does not ask for the new layers gets what it got before, without a word in the console', async () => {
	const real = console.warn, warned: unknown[] = [];
	console.warn = (...args) => void warned.push(args);
	try {
		assert.deepEqual(await read([...Old, ...New]), await read(Old));
		assert.deepEqual(await read([...Old, ...New], {extras: []}), await read(Old));
		await read([...Old, ...New], {extras: All});
		assert.deepEqual(warned, []);
	} finally {
		console.warn = real;
	}
});

test('each of them comes under its own name, and never among what is drawn', async () => {
	const c = await read([...Old, ...New], {extras: All}), old = await read(Old);
	for (const name of ['nodes', 'polylines', 'areas']) assert.deepEqual(c[name], old[name]);
	const said = Object.fromEntries(All.map(name => [name, c[name].map(({descriptor: {surface, ...rest}}: any) => rest)]));
	assert.deepEqual(said, {
		landUses: [{type: 'landUse', landUse: 'retail'}],
		parks: [{type: 'park'}],
		worship: [{type: 'placeOfWorship', religion: 'taoist', name: '保安宮'}],
		crossings: [{type: 'crossing', crossing: 'marked', crossingMarkings: 'zebra'}],
		gates: [{type: 'gate', barrier: 'lift_gate'}],
		retainingWalls: [{type: 'retainingWall', height: 2.5}],
		lodgings: [{type: 'lodging', tourism: 'guest_house', name: 'inn', nameEn: 'Inn'}]
	});
	assert.deepEqual(c.gates[0].osmReference, {type: 1, id: 5158063933});
	assert.deepEqual([c.landUses[0].type, c.crossings[0].type, c.retainingWalls[0].type], ['area', 'node', 'polyline']);
});

test('only what is asked for, and nothing where the tile has none', async () => {
	const c = await read([...Old, ...New], {extras: ['gates']});
	assert.deepEqual(All.filter(name => name in c), ['gates']);
	const old = await read(Old, {extras: All});
	assert.deepEqual(All.filter(name => name in old), []);
});

test('a temple may be a point, and a wall without a height says none', async () => {
	const c = await read([['worship', 1, {type: 'placeOfWorship'}], ['retainingWall', 2, {type: 'retainingWall'}]], {extras: All});
	assert.equal(c.worship[0].type, 'node');
	assert.equal('height' in c.retainingWalls[0].descriptor, false);
});

test('one type by name needs no option', async () => {
	const c = await api.createVectorTileReader(async () => tile([...Old, ...New])).getFeaturesOfTypes(1, 2, 14, ['lodging']);
	assert.equal(c.lodgings.length, 1);
	assert.deepEqual([c.nodes, c.polylines, c.areas, c.gates], [[], [], [], undefined]);
});

test('the name and number of a road are on the road, not on the sidewalk made from it', async () => {
	const [own, side] = (await read([road({ref: '台7乙', name: '三民路', sidewalkSide: 2})])).polylines.map((line: any) => line.descriptor);
	assert.deepEqual([own.pathType, own.ref, own.name], ['roadway', '台7乙', '三民路']);
	assert.deepEqual([side.pathType, 'ref' in side, 'name' in side], ['footway', false, false]);
	const [path] = (await read([['highways', 2, {type: 'path', pathType: 'footway', name: '步道'}]])).polylines;
	assert.equal(path.descriptor.name, '步道');
});

test('no sidewalk is not the same as nobody said', async () => {
	const sides = async (tags: Tags) => {
		const {polylines: [{descriptor}]} = await read([road(tags)]);
		return [descriptor.sidewalkLeft, descriptor.sidewalkRight];
	};
	const cases: [Tags, (string | undefined)[]][] = [
		[{}, [undefined, undefined]],
		[{sidewalk: 'no'}, ['no', 'no']],
		[{sidewalk: 'none'}, ['no', 'no']],
		[{sidewalk: 'separate'}, ['separate', 'separate']],
		[{sidewalk: 'both'}, ['yes', 'yes']],
		[{sidewalk: 'left'}, ['yes', 'no']],
		[{sidewalk: 'yes'}, [undefined, undefined]],
		[{sidewalk: 'constructor'}, [undefined, undefined]],
		[{'sidewalk:both': 'no'}, ['no', 'no']],
		[{'sidewalk:right': 'no'}, [undefined, 'no']],
		[{'sidewalk:both': 'no', 'sidewalk:left': 'separate'}, ['separate', 'no']]
	];
	for (const [tags, expected] of cases) assert.deepEqual(await sides(tags), expected, JSON.stringify(tags));
});
