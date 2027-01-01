import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { VectorArea, VectorPolyline } from '../src/vector.d.ts';
import { load } from './built.ts';

// No house stands on a carriageway (#73). Through `planTown` of the built code, as a game runs it
const api: typeof import('../src/buildings.d.ts') = load();
const node = (x: number, y: number): any => ({ type: 'node', osmReference: null, descriptor: null, x, y, rotation: 0 });
const road = (points: number[][], more: object = {}): VectorPolyline => ({
	type: 'polyline', osmReference: { type: 1, id: 5 }, nodes: points.map(([x, y]) => node(x!, y!)),
	descriptor: { type: 'path', pathType: 'roadway', roadClass: 'service', width: 6, lanesForward: 1, lanesBackward: 1, ...more }
} as any);
/** A house from x0 to x1 and y0 to y1, in meters (scale 1) */
const house = (x0: number, x1: number, y0 = 100, y1 = 110, more: object = {}): VectorArea => ({
	type: 'area', osmReference: { type: 1, id: 7 }, rings: [{ type: 1, nodes: [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(([x, y]) => node(x!, y!)) }],
	// Levels above 5 keep it out of the rows of shops, which are not what is tried here
	descriptor: { type: 'building', buildingLevels: 7, ...more } as any
});
/** North to south along x = 100 */
const Street = [[100, 0], [100, 300]];

const plan = (areas: VectorArea[], polylines: VectorPolyline[], offRoads = true) => api.planTown({
	map: { areas, polylines }, x: 54821, y: 28082, scale: 1, houseSize: { width: 4.5, depth: 12, arcadeDepth: 2 }, offRoads
});
const xs = (area: VectorArea): [number, number] => {
	const all = area.rings[0]!.nodes.map(n => n.x);
	return [Math.round(Math.min(...all) * 100) / 100, Math.round(Math.max(...all) * 100) / 100];
};
const widthOf = (result: ReturnType<typeof plan>): number => result.polylines[0]!.descriptor.width!;

describe('no house on a carriageway', () => {
	test('left out, nothing changes', () => {
		const areas = [house(99, 110)];
		const result = plan(areas, [road(Street, { hasMappedWidth: true })], false);

		assert.deepEqual(result.drawnAreas.map(xs), [[99, 110]]);
		assert.equal(widthOf(result), 6);
	});

	test('a width the map says: the house is cut along the edge of the road', () => {
		const result = plan([house(101, 110)], [road(Street, { hasMappedWidth: true })]);

		assert.deepEqual(result.drawnAreas.map(xs), [[103, 110]]);
		assert.deepEqual(result.areas.map(xs), [[103, 110]], 'everyone else reads the same outline');
		assert.equal(widthOf(result), 6);
	});

	test('a guessed width: the road gets narrower first', () => {
		const areas = [house(102, 110)];
		const result = plan(areas, [road(Street)]);

		assert.equal(widthOf(result), 4);
		assert.equal(result.drawnAreas[0], areas[0], 'the house is not touched');
	});

	test('a narrow lane: down to 3 m, the rest comes off the house', () => {
		const result = plan([house(101, 110), house(90, 99, 120, 130)], [road(Street)]);

		assert.equal(widthOf(result), 3);
		assert.deepEqual(result.drawnAreas.map(xs), [[101.5, 110], [90, 98.5]]);
	});

	test('a main road keeps 2.5 m a lane', () => {
		const result = plan([house(101, 110)], [road(Street, { roadClass: 'secondary', width: 12, lanesForward: 2, lanesBackward: 2 })]);

		assert.equal(widthOf(result), 10);
		assert.deepEqual(result.drawnAreas.map(xs), [[105, 110]]);
	});

	test('the path drawn along a road comes in with it', () => {
		const sidewalk = { ...road(Street), descriptor: { type: 'path', pathType: 'footway', width: 10, side: 'both' } } as any;
		const result = plan([house(102, 110)], [road(Street), sidewalk]);

		assert.deepEqual(result.polylines.map(p => p.descriptor.width), [4, 8]);
	});

	test('too little left: not built', () => {
		const wide = [road(Street, { hasMappedWidth: true })];

		assert.equal(plan([house(100.2, 104)], wide).drawnAreas.length, 0, '1 m deep');
		assert.equal(plan([house(100.2, 104)], wide).areas.length, 0);
		assert.equal(plan([house(101, 106, 100, 103)], wide).drawnAreas.length, 0, 'under 10 m²');
	});

	test('a house off the road stays the very same', () => {
		const areas = [house(103.5, 110)];
		const result = plan(areas, [road(Street, { hasMappedWidth: true })]);

		assert.equal(result.drawnAreas[0], areas[0]);
		assert.equal(result.areas[0], areas[0]);
	});

	test('left as they are: a road right through, a bridge, what stands in the air', () => {
		const wide = [road(Street, { hasMappedWidth: true })];
		const through = [house(94, 106)];
		assert.equal(plan(through, wide).drawnAreas[0], through[0]);
		assert.equal(widthOf(plan(through, [road(Street)])), 6, 'and it narrows nothing');

		const across = [house(94, 106)];
		assert.equal(plan(across, [road([[100, 105], [100, 300]], { hasMappedWidth: true })]).drawnAreas[0], across[0], 'or ends in it');

		const under = [house(101, 110)];
		const bridge = { type: 'polyline', osmReference: null, nodes: Street.map(([x, y]) => node(x!, y!)), descriptor: { type: 'bridge' } } as any;
		assert.equal(plan(under, [...wide, bridge]).drawnAreas[0], under[0]);

		for (const more of [{ buildingMinHeight: 4 }, { buildingKind: 'roof' }]) {
			const above = [house(101, 110, 100, 110, more)];
			assert.equal(plan(above, wide).drawnAreas[0], above[0]);
		}
	});
});
