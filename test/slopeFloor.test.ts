import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { BuildingPiece, BuildingSettings } from '../src/buildings.d.ts';
import type { Thing } from '../src/roads.d.ts';
import type { VectorFeatureCollection } from '../src/vector.d.ts';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { buildingNumbers } from './buildingTile.mjs';
// @ts-ignore no types
import { materialNumbers } from './roadTile.mjs';

// The ground floor of a house on a slope is level with the ground on the side of the road (#69). The built code, as a game runs it
const api: typeof import('../src/buildings.d.ts') = load();
const { values, planFloor, getFloor, getBuried } = inside(`
	export {planFloor, getFloor, getBuried} from './tile3d/slopeFloor.ts';
	export * as values from '../test/buildings/tin/values.ts';`);
const ground = { materialNumbers: materialNumbers(api) };
const buildings: BuildingSettings = { materialNumbers: buildingNumbers(api), colors: values.Colors, houseWidth: values.House.width, signShape: values.Signs };
const node = (x: number, y: number): any => ({ type: 'node', osmReference: null, descriptor: null, x, y, rotation: 0 });
const road = (points: number[][]): any => ({
	type: 'polyline', osmReference: { type: 2, id: 5 }, nodes: points.map(([x, y]) => node(x!, y!)),
	descriptor: { type: 'path', pathType: 'roadway', roadClass: 'service', width: 4 }
});
/** 12 by 20 Mercator meters (6 by 10 m at scale 2), walls 5 m: its front is the side towards the road */
const house = (roads: number[][][], more: object = {}): VectorFeatureCollection => ({
	nodes: [], polylines: roads.map(road), areas: [{
		type: 'area', osmReference: { type: 2, id: 7 }, rings: [{ type: 1, nodes: [[100, 100], [112, 100], [112, 120], [100, 120], [100, 100]].map(([x, y]) => node(x!, y!)) }],
		descriptor: {
			type: 'building', buildingLevels: 2, buildingHeight: 8, buildingMinHeight: 0, buildingRoofHeight: 3, buildingRoofType: 'flat', buildingFacadeMaterial: 'brick', buildingFacadeColor: 0xaabbcc,
			buildingRoofMaterial: 'tiles', buildingRoofColor: 0x884422, buildingWindows: true, buildingFoundation: true, ...more
		} as any
	}]
});
const West = [[95, 0], [95, 300]], East = [[125, 0], [125, 300]];
type Land = (x: number, z: number) => number;

const build = (map: VectorFeatureCollection, land: Land, floorToRoad?: boolean): BuildingPiece[] => {
	api.setSkeletonBuilder(() => null);
	const part = api.createAreas({ map, scale: 2, ground, buildings: { ...buildings, floorToRoad } });
	const asked = part.getRequestedHeightPositions()!;
	asked.callback(new Float64Array(asked.positions.length / 2).map((_, i) => land(asked.positions[i * 2]!, asked.positions[i * 2 + 1]!)));

	return part.getFeatures().filter((f): f is BuildingPiece => f.type === 'extruded');
};
/** In meters above the sea: the top of the walls is the floor and 5 m */
const floorOf = (pieces: BuildingPiece[]): number => Math.round((Math.max(...pieces.flatMap(p => Array.from(p.positionBuffer.filter((_, i) => i % 3 === 1)))) / 2 - 5) * 1000) / 1000;
const hash = (pieces: BuildingPiece[]): string => JSON.stringify(pieces.map(p => [...p.positionBuffer, ...p.uvBuffer, ...p.textureIdBuffer]));

describe('a drawn house', () => {
	// Rises 2.4 m from the west wall to the east wall
	const gentle: Land = x => (x - 100) * 0.2;

	test('left out, as before: on its highest corner', () => {
		assert.equal(floorOf(build(house([West]), gentle)), 2.4);
		assert.equal(floorOf(build(house([West], { buildingFoundation: false }), gentle)), 0);
		assert.equal(hash(build(house([West]), gentle)), hash(build(house([West]), gentle, false)));
	});

	test('level with the ground along the wall towards the road', () => {
		assert.equal(floorOf(build(house([West]), gentle, true)), 0);
		assert.equal(floorOf(build(house([East]), gentle, true)), 2.4);
		assert.equal(floorOf(build(house([West], { buildingFoundation: false }), gentle, true)), 0, 'with heights on the map too');
	});

	test('tells the game where its ground floor is, with floorToRoad only', () => {
		const floors = (pieces: BuildingPiece[]): (number | undefined)[] => pieces.map(p => p.floorHeight === undefined ? undefined : Math.round(p.floorHeight / 2 * 1000) / 1000);

		assert.deepEqual(floors(build(house([West]), gentle, true)), [0]);
		assert.deepEqual(floors(build(house([East]), gentle, true)), [2.4]);
		assert.deepEqual(floors(build(house([West]), gentle)), [undefined]);
	});

	test('let into the hill by no more than half its walls', () => {
		const steep: Land = x => (x - 100) * 0.5;

		assert.equal(floorOf(build(house([West]), steep, true)), 6 - 2.5);
	});

	test('a tall house is let into the hill up to its top storey, so that its front stays on the road', () => {
		// Rises 18 m across the house; walls 12 m: 9 m of them may be in the hill
		const cliff: Land = x => (x - 100) * 1.5;
		const tall = { buildingLevels: 4, buildingHeight: 15 };
		const floor = (pieces: BuildingPiece[]): number => Math.round(pieces[0]!.floorHeight! / 2 * 1000) / 1000;

		assert.equal(floor(build(house([West], tall), cliff, true)), 18 - 9);
		assert.equal(floor(build(house([East], tall), cliff, true)), 18, 'the road on the high side');
		assert.equal(floor(build(house([West], { buildingLevels: 4, buildingHeight: 15 }), x => (x - 100) * 0.5, true)), 0, 'a 6 m rise: all in the hill');
	});

	test('a bump along the front between the corners is not over the door', () => {
		const bump: Land = (x, z) => (x < 101 && Math.abs(z - 110) < 3 ? 1 : 0);

		assert.equal(floorOf(build(house([West]), bump)), 0, 'the corners do not see it');
		assert.equal(floorOf(build(house([West]), bump, true)), 1);
	});

	test('without a road near, or on flat land, all as before', () => {
		assert.equal(hash(build(house([]), gentle, true)), hash(build(house([]), gentle)));
		assert.equal(hash(build(house([[[400, 0], [400, 300]]]), gentle, true)), hash(build(house([]), gentle)));
		const flat: Land = () => 30;
		assert.equal(hash(build(house([West]), flat, true)), hash(build(house([West]), flat)));
	});
});

describe('a house made of parts', () => {
	// Its front faces south (+z) at z = 100; the ground rises to the back
	const lot = { id: 3, x: 100, z: 100, fx: 0, fz: 1 };
	const make = (land: Land, floorToRoad?: boolean): number => {
		const part = api.createHouses({
			map: { nodes: [], polylines: [], areas: [] }, x: 0, y: 0, scale: 1, ground, size: values.House, floors: values.HouseFloors,
			signs: values.Signs.count, lots: [lot], floorToRoad
		});
		const asked = part.getRequestedHeightPositions()!;
		asked.callback(new Float64Array(asked.positions.length / 2).map((_, i) => land(asked.positions[i * 2]!, asked.positions[i * 2 + 1]!)));

		return (part.getFeatures().find((f): f is Thing => f.type === 'instance' && f.instanceType.startsWith('house'))!).y;
	};

	test('stands on the ground in front of it', () => {
		const hill: Land = (_, z) => (100 - z) * 0.2;

		assert.equal(make(hill), 12 * 0.2, 'as before: its highest corner');
		assert.equal(make(hill, true), 0);
		assert.ok(Math.abs(make((_, z) => (100 - z) * 0.5, true) - (6 - 3)) < 1e-9, 'no more than 3 m into the hill');
		assert.equal(make(() => 4, true), make(() => 4));
	});
});

describe('which walls are the front', () => {
	const square = [[0, 0], [10, 0], [10, 10], [0, 10]];

	test('the walls facing the nearest road, every 2 m', () => {
		const { samples, isFront } = planFloor(square, [[[-5, -50], [-5, 50]]], 1);
		const front = samples.filter((_: number[], i: number) => isFront[i]);

		assert.ok(front.length >= 6 && front.every(([x]: number[]) => x === 0));
		assert.ok(samples.length >= 20);
	});

	test('both sides at a corner of two roads; a road behind the house is not the front', () => {
		const corner = planFloor(square, [[[-5, -50], [-5, 50]], [[-50, -4], [50, -4]]], 1);
		assert.ok(corner.samples.some(([x, z]: number[], i: number) => corner.isFront[i] && z === 0 && x > 5));

		// Both run north of the house, 15 m and 3 m away: the far wall to the south faces neither
		const across = planFloor(square, [[[-50, 13], [50, 13]]], 1);
		assert.ok(across.samples.every(([, z]: number[], i: number) => !across.isFront[i] || z === 10));
	});

	test('how deep the back may be in the hill', () => {
		assert.equal(getBuried(0), 0);
		assert.equal(getBuried(2), 1, 'a low house: half its walls');
		assert.equal(getBuried(5), 2.5);
		assert.equal(getBuried(6), 3);
		assert.equal(getBuried(9), 6, 'all but the top storey');
		assert.equal(getBuried(12), 9);
	});

	test('the floor: highest along the front, or the fallback', () => {
		assert.equal(getFloor([1, 2, 3, 9], [true, true, false, false], 5), 6);
		assert.equal(getFloor([1, 2, 3, 4], [true, true, false, false], 5), 2);
		assert.equal(getFloor([1, 2, 3, 4], [false, false, false, false], 5), 5);
	});
});
