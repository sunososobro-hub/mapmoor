import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ChoiceNames, MaterialNames, classifyGround, getPathParams, getPathParamsFromTags, parseGroundChoices} from '../src/materials.ts';
import type {GroundKind} from '../src/materials.ts';

// The same combinations as tin-apocalypse's pathParams.test.ts (#1041): every highway class against every surface.
const surfaceMaterials: [string, string][] = [
	['asphalt', 'asphalt'], ['unpaved', 'dirt'], ['paved', 'asphalt'], ['ground', 'dirt'], ['concrete', 'concrete'],
	['paving_stones', 'cobblestone'], ['gravel', 'dirt'], ['dirt', 'dirt'], ['grass', 'dirt'], ['compacted', 'dirt'],
	['sand', 'sand'], ['sett', 'cobblestone'], ['fine_gravel', 'dirt'], ['wood', 'wood'],
	['cobblestone', 'cobblestone'], ['earth', 'dirt'], ['pebblestone', 'cobblestone']
];

type Row = {highway: string; type: string; material: string; lanes: number; onewayLanes?: number; width?: number; osmWidth?: number; marked: boolean};
const road = (highway: string, lanes: number, extra: Partial<Row> = {}): Row => ({highway, type: 'roadway', material: 'asphalt', lanes, marked: true, ...extra});
const way = (highway: string, type: string, extra: Partial<Row> = {}): Row => ({highway, type, material: 'dirt', lanes: 1, marked: true, ...extra});

const rows: Row[] = [
	road('residential', 2), road('service', 2, {marked: false}), road('track', 1, {material: 'dirt', marked: false}),
	road('unclassified', 2), road('tertiary', 2, {onewayLanes: 2}), road('secondary', 2, {onewayLanes: 2}),
	road('primary', 2, {onewayLanes: 2}), road('living_street', 2, {marked: false}), road('trunk', 2, {onewayLanes: 2}),
	road('motorway', 2, {onewayLanes: 2}), road('motorway_link', 1), road('trunk_link', 1), road('primary_link', 1),
	road('secondary_link', 1), road('tertiary_link', 1), road('busway', 1),
	road('raceway', 1, {width: 6, osmWidth: 6, marked: false}),
	way('footway', 'footway'), way('path', 'footway'), way('steps', 'footway'), way('pedestrian', 'footway', {width: 8}),
	way('cycleway', 'cycleway')
];

const surfaces = (row: Row): [string | undefined, string][] =>
	[...surfaceMaterials, [undefined, row.material], ['', row.material], ['no_such_surface', row.material]];
const tagsWith = (key: string, highway: string, surface: string | undefined): Record<string, string> =>
	surface === undefined ? {[key]: highway} : {[key]: highway, surface};

test('path params from vector tiles: every class against every surface', () => {
	for (const row of rows) for (const [surface, material] of surfaces(row)) {
		assert.deepStrictEqual(getPathParams(tagsWith('pathType', row.highway, surface)), {
			type: row.type, material, defaultLanes: row.lanes, defaultOnewayLanes: row.onewayLanes, defaultWidth: row.width,
			defaultIsMarked: row.marked
		}, `${row.highway} ${surface}`);
	}
});

test('path params from Overpass tags: every class against every surface', () => {
	for (const row of rows) for (const [surface, material] of surfaces(row)) {
		assert.deepStrictEqual(getPathParamsFromTags(tagsWith('highway', row.highway, surface)), {
			type: row.type, material, defaultLanes: row.lanes, defaultWidth: row.osmWidth, defaultIsMarked: row.marked
		}, `${row.highway} ${surface}`);
	}
});

test('a class that is not drawn, and tags nobody knows', () => {
	for (const highway of ['no_such_highway', 'toString', '', undefined]) {
		assert.equal(getPathParams({pathType: highway, surface: 'asphalt'}), null);
		assert.equal(getPathParamsFromTags({highway, surface: 'asphalt'}), null);
	}
	assert.equal(getPathParams({pathType: 'footway', surface: 'toString'})!.material, 'dirt');
	for (const surface of [undefined, '', 'tartan', 'toString', 7]) {
		assert.deepEqual(classifyGround({kind: 'pavement', tags: {surface}}), {material: 'paving_stones', basis: 'default'});
	}
	assert.deepEqual(classifyGround({kind: 'pavement', tags: {}}), {material: 'paving_stones', basis: 'default'});
	assert.deepEqual(classifyGround({kind: 'building'}), {material: null, basis: 'default'});
	assert.deepEqual(classifyGround({kind: 'toString' as GroundKind}), {material: null, basis: 'default'});
});

const ask = (kind: GroundKind, surface?: string, pathType?: string): string => {
	const {material, basis} = classifyGround({kind, tags: {surface, pathType}});
	return `${material} ${basis}`;
};

test('a footway is bricks unless its line is wood or asphalt, or the surface tag says otherwise', () => {
	for (const s of [undefined, 'dirt', 'sand', 'sett', 'wood', 'paved']) assert.equal(ask('footway', s, 'footway'), 'paving_stones default', s);
	for (const s of ['asphalt', 'concrete', 'paving_stones']) assert.equal(ask('footway', s, 'footway'), `${s} surface`);
	assert.equal(classifyGround({kind: 'footway', pathMaterial: 'wood'}).material, 'wood');
	assert.equal(classifyGround({kind: 'footway', pathMaterial: 'asphalt'}).material, 'asphalt');
	assert.equal(classifyGround({kind: 'footway', pathMaterial: 'cobblestone'}).material, 'paving_stones');
});

test('the sidewalk of a road has the road\'s tags, but not its asphalt', () => {
	assert.equal(ask('footway', undefined, 'residential'), 'paving_stones default');
	assert.equal(ask('footway', 'concrete', 'residential'), 'concrete surface');
});

test('a roadway changes for paving_stones, and keeps what the path table says otherwise', () => {
	assert.equal(ask('roadway', 'paving_stones', 'residential'), 'paving_stones surface');
	assert.equal(ask('roadway', 'asphalt', 'residential'), 'asphalt surface');
	assert.equal(ask('roadway', 'concrete', 'residential'), 'concrete surface');
	assert.equal(ask('roadway', 'paved', 'residential'), 'asphalt default');
	assert.equal(ask('roadway', 'sett', 'residential'), 'cobblestone default');
	assert.equal(ask('roadway', undefined, 'track'), 'dirt default');
});

test('only paved areas read the surface tag', () => {
	for (const kind of ['pavement', 'asphalt', 'roadwayArea', 'roadwayIntersection', 'quay'] as const) assert.equal(ask(kind, 'concrete'), 'concrete surface');
	for (const kind of ['grass', 'water', 'pitch', 'sand', 'rock', 'garden', 'helipad', 'cycleway', 'runway'] as const) {
		assert.match(ask(kind, 'paving_stones'), / default$/, kind);
	}
	assert.equal(classifyGround({kind: 'roadwayIntersection', intersectionMaterial: 'cobblestone'}).material, 'cobblestone');
});

// tin-apocalypse#1018
test('a quay is concrete, or what its surface tag says', () => {
	for (const s of [undefined, 'gravel', 'wood', 'toString']) assert.equal(ask('quay', s), 'concrete default', s);
	assert.equal(ask('quay', 'asphalt'), 'asphalt surface');
	assert.equal(ask('quay', 'paving_stones'), 'paving_stones surface');
	assert.deepEqual(classifyGround({kind: 'quay', tags: {surface: 'asphalt'}, object: 'way/1', choices: {'way/1': 'sand'}}), {material: 'sand', basis: 'object'});
});

test('the game\'s own choice wins, except for water and rails', () => {
	const choices = {'way/1': 'sand', 'relation/2': 'rock'};
	for (const kind of ['footway', 'roadway', 'cycleway', 'runway', 'pavement', 'grass', 'building'] as const) {
		assert.deepEqual(classifyGround({kind, tags: {surface: 'concrete'}, object: 'way/1', choices}), {material: 'sand', basis: 'object'}, kind);
	}
	assert.deepEqual(classifyGround({kind: 'grass', object: 'relation/2', choices}), {material: 'rock', basis: 'object'});
	for (const kind of ['water', 'railway', 'tramway'] as const) {
		assert.equal(classifyGround({kind, object: 'way/1', choices}).basis, 'default', kind);
	}
	assert.equal(classifyGround({kind: 'grass', object: 'way/2', choices}).basis, 'default');
	assert.equal(classifyGround({kind: 'grass', object: null, choices}).basis, 'default');
});

test('a wrong table changes nothing', () => {
	const bad = [undefined, null, 'way/1', 7, [], ['grass'], {'way/1': 'marble'}, {'way/1': 'toString'}, {'way/1': 3},
		{'way/1': 'water'}, {'node/1': 'sand'}, {'way/x': 'sand'}, {way: 'sand'}];
	for (const raw of bad) {
		assert.deepEqual(parseGroundChoices(raw), {}, JSON.stringify(raw));
		for (const object of ['way/1', 'node/1', 'way/x', 'toString', '0']) {
			assert.equal(classifyGround({kind: 'pavement', object, choices: raw as unknown as Record<string, string>}).basis, 'default', `${JSON.stringify(raw)} ${object}`);
		}
	}
	assert.deepEqual(parseGroundChoices({'way/1': 'sand', 'way/2': 'no', 'relation/3': 'soil'}), {'way/1': 'sand', 'relation/3': 'soil'});
});

test('every answer is a listed code', () => {
	for (const name of ChoiceNames) assert.ok(MaterialNames.includes(name));
	const kinds: GroundKind[] = ['roadway', 'footway', 'cycleway', 'runway', 'railway', 'tramway', 'pavement', 'asphalt',
		'roadwayArea', 'roadwayIntersection', 'quay', 'water', 'pitch', 'manicuredGrass', 'garden', 'construction',
		'buildingConstruction', 'grass', 'rock', 'sand', 'farmland', 'helipad', 'shrubbery', 'forest', 'harbour',
		'building', 'buildingPart'];
	for (const kind of kinds) for (const row of rows) for (const [surface] of surfaces(row)) {
		const {material} = classifyGround({kind, tags: {surface, pathType: row.highway}});
		assert.ok(material === null || MaterialNames.includes(material), `${kind} ${surface} ${material}`);
	}
});

test('the README lists every code', () => {
	const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
	for (const name of MaterialNames) assert.ok(readme.includes(`\`${name}\``), name);
});

test('the classification code stands alone: no imports, no DOM, no module state', () => {
	const code = readFileSync(new URL('../src/materials.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
	assert.doesNotMatch(code, /\bimport\b|\brequire\s*\(|\bfrom\s+['"]/);
	assert.doesNotMatch(code, /\b(window|document|self|globalThis|fetch|three|THREE|partmoor|meshmoor)\b/i);
	assert.doesNotMatch(code, /^(export\s+)?(let|var)\s/m);
});

test('a material the caller already has wins over the tags', () => {
	assert.equal(classifyGround({kind: 'roadway', tags: {pathType: 'residential'}, pathMaterial: null}).material, null);
	assert.equal(classifyGround({kind: 'roadway', pathMaterial: 'dirt'}).material, 'dirt');
	assert.equal(classifyGround({kind: 'roadway', tags: {surface: 'asphalt'}, pathMaterial: 'asphalt'}).basis, 'surface');
});
