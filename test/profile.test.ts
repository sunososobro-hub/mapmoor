// What tools/map/profile.py puts into the tiles, src/vector has to know. A tag without a type is dropped with only a warning, so the
// rules that need it would never hear of it. From harbourTags.test.ts and seaBarriers.test.ts of tin-apocalypse (#8).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {load} from './built.ts';

const {vectorTileTagTypes} = load();
const profile = readFileSync(new URL('../tools/map/profile.py', import.meta.url), 'utf8');

/** The tags one method of the profile writes */
function writtenBy(method: string): string[] {
	const start = profile.indexOf(`private static void ${method}(`);
	assert.notEqual(start, -1, method);
	const body = profile.slice(start, profile.indexOf('\n  }\n', start));
	const listed = [...body.matchAll(/for \(var key : new String\[\]\{([^}]*)\}/g)].flatMap(([, keys]) => keys.match(/[\w:]+/g)!);
	return [...listed, ...[...body.matchAll(/setAttr\("([\w:]+)"/g)].map(match => match[1])];
}

for (const [method, tags] of Object.entries({
	processHarbour: ['type', 'harbourType', 'surface'],
	processSeaBarrier: ['type', 'width', 'surface', 'material'],
	processBridge: ['type', 'width', 'bridge:structure', 'layer'],
	processWoodFill: ['type'],
	processWoodType: ['type', 'leafType'],
	processKerbPaint: ['type'],
	processLodging: ['tourism', 'name', 'name:en', 'brand', 'brand:en', 'operator', 'type'],
	processLandUse: ['type', 'landuse'],
	processPark: ['type'],
	processWorship: ['type', 'religion', 'name'],
	processCrossing: ['type', 'crossing', 'crossing:markings'],
	processGate: ['type', 'barrier'],
	processRetainingWall: ['type', 'height']
})) {
	test(`the decoder reads every tag of ${method}`, () => {
		const written = writtenBy(method);
		assert.deepEqual(written, tags);
		assert.deepEqual(written.filter(key => vectorTileTagTypes[key] === undefined), []);
	});
}

test('the decoder reads what is added to the roads', () => {
	const added = profile.slice(profile.indexOf("ROAD_TAGS = '''"), profile.indexOf("CALL = '''"));
	const tags = [...added.matchAll(/setAttr\("([\w:]+)"/g)].map(match => match[1]);
	assert.deepEqual(tags, ['ref', 'name', 'sidewalk', 'sidewalk:both', 'sidewalk:left', 'sidewalk:right', 'oneway']);
	assert.deepEqual(tags.filter(key => vectorTileTagTypes[key] === undefined), []);
});
