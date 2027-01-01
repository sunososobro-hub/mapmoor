import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Earthworks, EarthworksBuffers, GetHeight, GroundPoint, Pad, RoadLine } from '../src/earthworks.d.ts';
import type { BuildingPiece } from '../src/buildings.d.ts';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { buildingNumbers, readTown } from './buildingTile.mjs';
// @ts-ignore no types
import { materialNumbers } from './roadTile.mjs';

// The ground under houses on a slope is cut level with their front (#120). The built code, as a game runs it
const api: any = load();
const { createCoast, createEarthworks, createEarthworksMap, cutInCell, getBuildingPads, getFirstCell, getGroundGrid, getRoadStrips, useEarthworks } = api;
const { cellSize: CellSize, tileCells: TileCells, levelSquares, levelOffsets, blockCorners, indexSide } = getGroundGrid();
const TileSize = CellSize * TileCells, Square = CellSize / levelSquares[0];
const { values } = inside(`export * as values from '../test/buildings/tin/values.ts';`);

/** Rises 0.8 m for each meter to the north: too much for any house to hide in its walls */
const steep: GetHeight = (x, z) => 50 + x * 0.8 + z * 0.03;
const box = (x: number, z: number, deep: number, wide: number): GroundPoint[] => [[x, z], [x + deep, z], [x + deep, z + wide], [x, z + wide]];
/** Its front on the low side, towards -x */
const house = (x: number, z: number, deep = 12, wide = 10): Pad => ({ outline: box(x, z, deep, wide), front: [[[x, z], [x, z + wide]]] });
const street = (x: number, halfWidth = 3): RoadLine => ({ points: [[x, -50], [x, 300], [x, 660]], halfWidth });

const build = (land: GetHeight, roads: RoadLine[], pads: Pad[] | null, more: object = {}): Earthworks => createEarthworks({
	strips: getRoadStrips(roads, TileSize, land), getNatural: land, ...more, ...(pads && { houses: { pads, kept: roads } })
});
const groundOf = (works: Earthworks, land: GetHeight): GetHeight => (x, z) => land(x, z) + works.getChange(x, z);
function* across([[minX, minZ], , [maxX, maxZ]]: GroundPoint[], step = 0.7): Generator<GroundPoint> {
	for (let x = minX!; x <= maxX!; x += step) for (let z = minZ!; z <= maxZ!; z += step) yield [x, z];
}
const highest = (ground: GetHeight, points: Iterable<GroundPoint>): number => Math.max(...Array.from(points, ([x, z]) => ground(x, z)));
const along = ([[ax, az], [bx, bz]]: [GroundPoint, GroundPoint]): GroundPoint[] => Array.from({ length: 41 }, (_, i) => [ax + (bx - ax) * i / 40, az + (bz - az) * i / 40]);
const assertSame = (a: EarthworksBuffers, b: EarthworksBuffers): void => {
	assert.deepEqual(a.index, b.index);
	assert.ok(Buffer.from(a.blocks.buffer).equals(Buffer.from(b.blocks.buffer)), 'every bit of the heights');
};

describe('the ground under a house on a slope', () => {
	const pad = house(300, 300), roads = [street(294)];
	const before = groundOf(build(steep, roads, null), steep), works = build(steep, roads, [pad]), ground = groundOf(works, steep);
	const floor = highest(ground, along(pad.front[0]!));

	test('is level with the front: nothing stands above the floor, and the floor is on the street', () => {
		assert.ok(highest(before, across(pad.outline)) - highest(before, along(pad.front[0]!)) > 7, 'a hill in the house before');
		assert.ok(highest(ground, across(pad.outline)) - floor < 0.05);
		assert.ok(Math.abs(floor - ground(294, 305)) < 1.5, `${floor} and the street at ${ground(294, 305)}`);
		assert.ok(floor <= highest(before, along(pad.front[0]!)) + 1e-6);
	});

	test('has a strip around the walls too', () => {
		for (const [x, z] of [[312.7, 305], [306, 299.4], [306, 310.6]]) assert.ok(ground(x!, z!) - floor < 0.05, `${x}, ${z}`);
	});

	test('is only ever cut, and the hill is as it was a little further on', () => {
		for (const [x, z] of across(box(270, 270, 90, 80))) {
			assert.ok(ground(x, z) <= before(x, z) + 1e-5);
			if (x < 300 - Square * 1.5 || x > 312 + 13.5 || z < 300 - 13.5 || z > 310 + 13.5) assert.equal(ground(x, z), before(x, z), `${x}, ${z}`);
		}
	});

	test('goes up to the hill in one face, without holes or spikes', () => {
		for (const z of [301, 304.3, 307.7]) {
			let last = ground(312, z);

			for (let x = 312; x < 330; x += 0.1) {
				const height = ground(x, z);

				assert.ok(height - last > -0.02, `no ditch behind the house, ${x}`);
				assert.ok(height - last < 0.1 * 5, `no cliff, ${x}`);
				last = height;
			}
		}
	});

	test('every square that reaches a changed corner belongs to a changed cell: the grids meet', () => {
		const { index, blocks } = works.getBuffers();

		for (let i = 0; i < index.length; i++) {
			const [cellX, cellZ] = [i % indexSide, Math.floor(i / indexSide)];

			levelSquares.forEach((squares: number, level: number) => {
				for (let k = 0; index[i] !== -1 && k < squares; k++) {
					for (const [corner, x, z] of [[k, cellX, cellZ - 1], [k * squares, cellX - 1, cellZ]]) {
						if (x! >= 0 && z! >= 0 && blocks[(index[i]! * blockCorners + levelOffsets[level] + corner) * 2] !== 0) assert.notEqual(index[z! * indexSide + x!], -1);
					}
				}
			});
		}
	});

	test('what lies on the face is cut without losing any of it', () => {
		const at = build(steep, roads, [pad]), [cellX, cellZ] = [Math.floor(314 / CellSize), Math.floor(305 / CellSize)], [x, z] = [cellX * CellSize, cellZ * CellSize];
		const out = { position: [] as number[], uv: [] as number[], share: [] as number[] };
		useEarthworks(at, () => cutInCell([[x + 1, z + 2, 0, 0], [x + 7, z + CellSize - 1, 0, 1], [x + CellSize - 2, z + 5, 1, 0]], cellX, cellZ, false, out));
		let area = 0;

		for (let i = 0; i < out.position.length; i += 9) {
			const [ax, , az, bx, , bz, cx, , cz] = out.position.slice(i, i + 9) as [number, number, number, number, number, number, number, number, number];
			area += Math.abs((bz - az) * (cx - ax) - (bx - ax) * (cz - az)) / 2;
		}

		const whole = Math.abs((CellSize - 3) * (CellSize - 3) - 6 * 3) / 2;
		assert.ok(Math.abs(area - whole) < whole * 0.01, `${area} of ${whole}`);
	});

	test('it holds on the coarser grids far away', () => {
		const { index, blocks } = works.getBuffers(), cell = (x: number, z: number): number => index[(Math.floor(z / CellSize) + 1) * indexSide + Math.floor(x / CellSize) + 1]!;

		levelSquares.forEach((squares: number, level: number) => {
			const size = CellSize / squares;
			for (let cx = Math.ceil(300 / size); cx * size <= 312; cx++) for (let cz = Math.ceil(300 / size); cz * size <= 310; cz++) {
				const offset = levelOffsets[level] + (cz % squares) * squares + cx % squares;
				assert.ok(steep(cx * size, cz * size) + blocks[(cell(cx * size, cz * size) * blockCorners + offset) * 2]! <= floor + 0.05 || cx * size - 297 < size * 1.5, `level ${level}`);
			}
		});
	});
});

describe('what stays', () => {
	test('left out or on flat land: every bit as before', () => {
		const roads = [street(294)], pad = house(300, 300), flat: GetHeight = (x, z) => 20 + x * 0.03 + z * 0.01;

		assertSame(build(steep, roads, []).getBuffers(), build(steep, roads, null).getBuffers());
		assertSame(build(flat, roads, [pad, house(300, 320)]).getBuffers(), build(flat, roads, null).getBuffers());
		assert.ok(build(flat, [], [pad]).isEmpty);
		assertSame(build(steep, roads, [{ outline: pad.outline, front: [] }]).getBuffers(), build(steep, roads, null).getBuffers());
	});

	test('roads keep their heights, one right behind the house too', () => {
		for (const behind of [314, 318, 324]) {
			const roads = [street(294), street(behind, 2), { points: [[294, 316], [360, 318]] as GroundPoint[], halfWidth: 1 }], pads = [house(300, 300, 11), house(300, 323, 11)];
			const before = build(steep, roads, null), after = build(steep, roads, pads);
			let changed = 0;

			for (const { points, halfWidth } of roads) for (let i = 1; i < points.length; i++) {
				const [[ax, az], [bx, bz]] = [points[i - 1]!, points[i]!], length = Math.hypot(bx - ax, bz - az), [nx, nz] = [-(bz - az) / length, (bx - ax) / length];
				for (let t = 0; t <= length; t += 0.9) for (const side of [-1, -0.5, 0, 0.5, 1]) {
					const [x, z] = [ax + (bx - ax) * t / length + nx * side * halfWidth, az + (bz - az) * t / length + nz * side * halfWidth];
					assert.equal(after.getChange(x, z), before.getChange(x, z), `${x}, ${z}`);
				}
			}

			for (const [x, z] of across(box(300, 300, 11, 10))) changed += Number(after.getChange(x, z) !== before.getChange(x, z));
			assert.ok(changed > 50, 'and the house still gets its ground');
		}
	});

	test('so do the water and the quay; the hill behind a quay is cut for the houses at its foot, down to the quay', () => {
		// A harbour with a hill right behind it: one house on the quay with its back in the hill, one half way up
		const water: GroundPoint[][] = [[[-TileSize, -TileSize], [250, -TileSize], [250, 2 * TileSize], [-TileSize, 2 * TileSize]]], land: GetHeight = x => Math.max(0, x - 262) * 0.45;
		const getCoast = (): any => createCoast({ water, basins: [], ports: [[[200, 200], [300, 200], [300, 400], [200, 400]]], decks: [], getNatural: land, scale: 1 });
		const low = house(273, 300, 16), pads = [low, house(300, 300, 14)], works = [null, pads].map(list => build(land, [], list, { coast: getCoast() }));
		const [before, after] = works.map(w => groundOf(w, land)), points = [...across(box(190, 270, 140, 80), 1.1)], { quayTop } = getGroundGrid();
		// Water, the quay and the beach: no corner around it is higher than a quay
		const isQuay = ([x, z]: GroundPoint): boolean => x < 290 && [-3, 0, 3].every(i => [-3, 0, 3].every(j => before!(x + i, z + j) <= quayTop + 1e-4));

		assert.ok(points.filter(isQuay).length > 1000);
		for (const [x, z] of points.filter(isQuay)) assert.equal(after!(x, z), before!(x, z), `${x}, ${z}`);
		for (const [x, z] of points) assert.ok(after!(x, z) >= Math.min(before!(x, z), quayTop) - 1e-5, `${x}, ${z}`);
		assert.ok(highest(before!, low.outline) - highest(before!, along(low.front[0]!)) > 2);
		assert.ok(highest(after!, across(low.outline)) - highest(after!, along(low.front[0]!)) < 0.05);

		// On low land a quay is a bank: a house with its back to it does not cut into it
		const turned: Pad = { outline: box(274, 300, 22, 10), front: [[[296, 300], [296, 310]]] }, flat: GetHeight = () => 0;
		const getLow = (): any => createCoast({ water, basins: [], ports: [[[200, 200], [300, 200], [300, 400], [200, 400]]], decks: [], getNatural: flat, scale: 1 });
		const [bank, same] = [null, [turned]].map(list => build(flat, [], list, { coast: getLow() }));
		assert.ok(highest(groundOf(bank!, flat), along([[274, 300], [274, 310]])) - highest(groundOf(bank!, flat), along(turned.front[0]!)) > 0.8);
		assertSame(same!.getBuffers(), bank!.getBuffers());
	});

	test('so does the ground before the door, where the street is higher than the house', () => {
		const land: GetHeight = x => 50 + Math.abs(x - 300) * 0.8, [before, after] = [null, [house(300, 300)]].map(pads => groundOf(build(land, [], pads), land));

		for (const [x, z] of across(box(285, 300, 12, 10))) assert.equal(after!(x, z), before!(x, z), `${x}, ${z}`);
		assert.ok(before!(308, 305) - after!(308, 305) > 4);
	});

	test('a house below does not take the ground before the door of the one above', () => {
		const upper = house(315, 300), lower = house(300, 300), roads = [street(294)];
		const alone = groundOf(build(steep, roads, [upper]), steep), both = groundOf(build(steep, roads, [lower, upper]), steep);
		const [one, other] = [alone, both].map(ground => highest(ground, along(upper.front[0]!)));

		assert.ok(Math.abs(one! - other!) < 0.05, `${one} and ${other}`);
		assert.ok(highest(both, across(box(300, 300, 9, 10))) - highest(both, along(lower.front[0]!)) < 0.05);
	});
});

test('with no road on the map near it the face is the same', () => {
	// The game may say where the front is for reasons of its own
	const ground = groundOf(build(steep, [], [house(300, 300)]), steep), floor = highest(ground, along(house(300, 300).front[0]!));

	assert.ok(highest(ground, across(house(300, 300).outline)) - floor < 0.05);
	assert.ok(ground(315, 305) < steep(315, 305) - 2, 'the cut goes on behind the walls');
	for (let x = 312; x < 330; x += 0.1) assert.ok(ground(x + 0.1, 305) - ground(x, 305) < 0.1 * 5);
});

test('houses side by side in a climbing street meet each other', () => {
	// The street climbs 1 in 10, the hill behind it 8 in 10
	const land: GetHeight = (x, z) => 50 + (x - 294) * 0.8 + z * 0.1, pads = Array.from({ length: 8 }, (_, i) => house(300, 300 + i * 4.5, 12, 4.5));
	const ground = groundOf(build(land, [street(294)], pads), land);

	for (const pad of pads) {
		const floor = highest(ground, along(pad.front[0]!));

		// What is left is what the next house is higher, and no more
		assert.ok(highest(ground, across(pad.outline)) - floor < 0.5);
	}
});

test('a house on the edge of a tile is cut the same by both, and there is no step between them', () => {
	// The second tile is east of the first; both know 57 m of the other. The front runs over the edge
	const land: GetHeight = (x, z) => 50 + x * 0.7 + 3 * Math.sin(z / 50), map = createEarthworksMap();
	const towns: [pads: Pad[], street: GroundPoint[]] = [
		[house(300, TileSize - 7, 12, 14), house(300, TileSize - 25, 12, 14), house(300, TileSize + 11, 12, 14)], Array.from({ length: 60 }, (_, i): GroundPoint => [294 + 2 * Math.sin(i / 4), 300 + i * 12])
	];
	const tiles = [0, 1].map(tile => {
		const move = ([x, z]: GroundPoint): GroundPoint => [x, z - tile * TileSize], own: GetHeight = (x, z) => land(x, z + tile * TileSize);
		const roads = [{ points: towns[1].map(move).filter(([, z]) => z > -70 && z < TileSize + 70), halfWidth: 3 }];
		const pads = towns[0].map(({ outline, front }): Pad => ({ outline: outline.map(move), front: front.map(([a, b]) => [move(a), move(b)]) }));

		return build(own, roads, pads);
	});
	let most = 0;

	for (let x = 290; x < 330; x += 0.8) {
		for (let z = -30; z <= 30; z += 1.3) most = Math.max(most, Math.abs(tiles[0]!.getChange(x, TileSize + z) - tiles[1]!.getChange(x, z)));
	}

	assert.ok(most < 0.12, `${most}`);
	const [cellX, cellZ] = getFirstCell(100, 200), before = tiles[0]!.getChange(310, TileSize - 1);
	tiles.forEach((works, i) => map.add(works.getBuffers(), cellX, cellZ + i * TileCells));
	assert.ok(before < -5);

	for (let x = 290; x < 330; x += 0.8) {
		const at = (z: number): number => land(x, TileSize + z) + map.getChange(cellX * CellSize + x, (cellZ + TileCells) * CellSize + z);
		assert.ok(Math.abs(at(0.05) - at(-0.05)) < 0.4, `${x}`);
	}
});

describe('a real town on a made-up hill', () => {
	const [x, y, scale] = [54821, 28082, 1.1], hill: GetHeight = (px, pz) => 60 + px * 0.5 + 9 * Math.sin(pz / 45);
	const plan = async () => {
		const map = await readTown(api, x, y), town = api.planTown({ map, x, y, scale, houseSize: values.House, offRoads: true });
		const roads: RoadLine[] = town.polylines.filter((p: any) => p.descriptor.pathType === 'roadway').map(({ descriptor, nodes }: any) => ({ points: nodes.map((n: any) => [n.x, n.y]), halfWidth: (descriptor.width || 6) / 2 * scale }));
		return { map: { ...map, areas: town.areas, polylines: town.polylines }, town, roads, pads: getBuildingPads({ areas: town.drawnAreas, polylines: town.polylines, scale, lots: town.lots, houseSize: values.House }) as Pad[] };
	};

	test('every house has its ground, no road has moved', async () => {
		const { roads, pads } = await plan(), before = build(hill, roads, null), after = build(hill, roads, pads), ground = groundOf(after, hill), old = groundOf(before, hill);
		const over = (at: GetHeight): number => pads.filter(pad => pad.front.length > 0 && Math.min(...pad.outline.flat()) > 0 && Math.max(...pad.outline.flat()) < TileSize)
			.filter(pad => highest(at, pad.outline) - highest(at, pad.front.flatMap(along)) > 1).length;

		for (const { points, halfWidth } of roads) for (let i = 1; i < points.length; i++) {
			const [[ax, az], [bx, bz]] = [points[i - 1]!, points[i]!], length = Math.hypot(bx - ax, bz - az) || 1;
			for (let t = 0; t <= length; t += 3) for (const side of [-1, 0, 1]) {
				const [px, pz] = [ax + (bx - ax) * t / length - (bz - az) / length * side * halfWidth, az + (bz - az) * t / length + (bx - ax) / length * side * halfWidth];
				if (Math.min(px, pz) > 0 && Math.max(px, pz) < TileSize) assert.equal(after.getChange(px, pz), before.getChange(px, pz));
			}
		}

		assert.ok(pads.length > 200);
		assert.ok(over(old) > 60, `${over(old)}`);
		assert.ok(over(ground) < over(old) / 4, `${over(old)} -> ${over(ground)}`);
	});

	test('with isGroundCut the floors are those of the front, whatever is left behind the house', async () => {
		const { map, town, roads, pads } = await plan(), ground = groundOf(build(hill, roads, pads), hill);
		const ask = (isGroundCut: boolean): number[] => {
			api.setSkeletonBuilder(() => null);
			const { error, warn } = console;
			console.error = console.warn = () => {};
			const part = api.createAreas({
				map, drawnAreas: town.drawnAreas, scale, isTaiwan: true, ground: { materialNumbers: materialNumbers(api) },
				buildings: { materialNumbers: buildingNumbers(api), colors: values.Colors, houseWidth: values.House.width, signShape: values.Signs, floorToRoad: true, isGroundCut }
			}), asked = part.getRequestedHeightPositions();
			asked.callback(new Float64Array(asked.positions.length / 2).map((_, i) => ground(asked.positions[i * 2], asked.positions[i * 2 + 1]) / scale));
			const floors = part.getFeatures().filter((f: any): f is BuildingPiece => f.type === 'extruded').map((f: BuildingPiece) => f.floorHeight!);
			Object.assign(console, { error, warn });
			return floors;
		};
		const [lifted, level] = [ask(false), ask(true)];

		assert.ok(level.every((floor, i) => floor <= lifted[i]!));
		assert.ok(level.some((floor, i) => floor < lifted[i]! - 0.5));
	});
});

test('houseSize has to come with lots', () => {
	assert.throws(() => getBuildingPads({ areas: [], polylines: [], scale: 1, lots: [{ id: 1, x: 0, z: 0, fx: 0, fz: 1 }] }), /houseSize/);
	assert.deepEqual(getBuildingPads({ areas: [], polylines: [], scale: 2, lots: [{ id: 1, x: 10, z: 20, fx: 0, fz: 1 }], houseSize: { width: 4, depth: 10 } })[0].front, [[[16, 40], [24, 40]]]);
});
