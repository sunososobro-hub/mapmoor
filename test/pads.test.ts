import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Earthworks, EarthworksBuffers, GetHeight, GroundPoint, KeptLine, Pad, RoadLine } from '../src/earthworks.d.ts';
import type { BuildingPiece } from '../src/buildings.d.ts';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { buildingNumbers, readTown } from './buildingTile.mjs';
// @ts-ignore no types
import { materialNumbers } from './roadTile.mjs';

// The ground under houses on a slope is cut level with their front (#120). The built code, as a game runs it
const api: any = load();
const { createCoast, createEarthworks, createEarthworksMap, cutInCell, getBuildingPads, getFirstCell, getGroundGrid, getKeptGround, getRoadStrips, useEarthworks } = api;
const { cellSize: CellSize, tileCells: TileCells, levelSquares, levelOffsets, blockCorners, indexSide } = getGroundGrid();
const TileSize = CellSize * TileCells, Square = CellSize / levelSquares[0];
const { values } = inside(`export * as values from '../test/buildings/tin/values.ts';`);

type GetFace = (x: number, z: number) => boolean;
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

describe('a house below the road behind it', () => {
	// The front looks down the hill at a lane; behind the house runs a street with a sidewalk, askew to the grid. 2.5 m is the sidewalk
	const Beside = 2.5, dir: GroundPoint = [Math.sin(0.35), Math.cos(0.35)], out: GroundPoint = [dir[1], -dir[0]];
	const at = (along: number, away: number): GroundPoint => [330 + dir[0] * along + out[0] * away, 305 + dir[1] * along + out[1] * away];
	const upper: KeptLine = { points: [at(-120, 0), at(0, 0), at(120, 0)], halfWidth: 3, beside: Beside }, lane: KeptLine = { points: [at(-120, -28), at(120, -28)], halfWidth: 2, beside: 1.4 };
	/** With its back wall so far from the edge of the sidewalk */
	const below = (gap: number, walls?: number): Pad => {
		const back = -3 - Beside - gap, corners = [at(-9, back - 11), at(9, back - 11), at(9, back), at(-9, back)];
		return { outline: corners, front: [[corners[0]!, corners[1]!]], ...(walls && { walls }) };
	};
	const roads = [upper, lane], before = build(steep, roads, null), old = groundOf(before, steep);

	for (const gap of [0.1, 1, 2.5, 5]) test(`keeps the whole sidewalk, ${gap} m from its back wall, and has no pit beside it`, () => {
		const pad = below(gap), works = build(steep, roads, [pad]), ground = groundOf(works, steep), floor = highest(ground, along(pad.front[0]!));
		let least = Infinity, pits = 0;

		for (let t = -40; t <= 40; t += 0.4) {
			for (let away = -3 - Beside; away <= 3 + Beside; away += 0.25) {
				const [x, z] = at(t, away);
				assert.equal(works.getChange(x, z), before.getChange(x, z), `${t} along, ${away} from the middle`);
			}

			// Over the first meter behind it: level with the sidewalk, all along
			for (let d = 0.1; d < Math.min(1, gap); d += 0.2) {
				const down = old(...at(t, -3 - Beside - d)) - ground(...at(t, -3 - Beside - d));
				least = Math.min(least, -down);
				pits += Number(down > 0.35);
			}
		}

		assert.equal(pits, 0, `${least}`);
		assert.ok(old(...at(0, -3)) - floor > 4, 'the street is a storey higher');
		assert.ok(highest(ground, [at(0, -3 - Beside - gap - 5), at(-5, -3 - Beside - gap - 6), at(5, -3 - Beside - gap - 7)]) - floor < 0.05, 'and the house has its ground');
	});

	test('the sidewalk is what does it: a road that says nothing of one is kept as wide as it is', () => {
		const works = build(steep, [{ ...upper, beside: undefined }, lane], [below(1)]);
		let changed = 0;

		for (let t = -9; t <= 9; t += 0.4) for (let away = -3 - Beside; away < -3; away += 0.25) changed += Number(works.getChange(...at(t, away)) !== before.getChange(...at(t, away)));
		assert.ok(changed > 20, `${changed}`);
	});

	test('the face behind the sidewalk runs along it: as high at one place as at the next', () => {
		const ground = groundOf(build(steep, roads, [below(9)]), steep);

		for (const [d, most] of [[1, 0.5], [2, 1], [5, 2.2]] as const) {
			const heights = Array.from({ length: 15 }, (_, i) => ground(...at(i - 7, -3 - Beside - d)) - old(...at(i - 7, 0)));
			assert.ok(Math.max(...heights) - Math.min(...heights) < most, `${d}: ${Math.min(...heights)} to ${Math.max(...heights)}`);
		}
	});

	test('where the street is higher than the roof the ground does not stand out of it, beyond the squares the sidewalk needs', () => {
		const pad = below(4.5, 3), [low, free] = [pad, below(4.5)].map(one => groundOf(build(steep, roads, [one]), steep)), wall = along([pad.outline[2]!, pad.outline[3]!]);
		const over = (ground: GetHeight): number => wall.filter(([x, z]) => ground(x, z) - highest(ground, along(pad.front[0]!)) > 3).length;

		assert.ok(over(low!) < over(free!) / 2, `${over(low!)} of ${over(free!)}`);
	});

	test('isFace: where nothing can stand, and only there', () => {
		const works = build(steep, roads, [below(9)]), [cx, cz] = at(0, -3 - Beside - 15);
		let faces = 0;

		for (const [x, z] of across([at(-25, -30), at(0, 0), [at(25, 10)[0], at(25, 10)[1]]], 1)) {
			if (!works.isFace(x, z)) continue;
			faces++;
			assert.ok(works.getChange(x, z) < before.getChange(x, z), 'cut');
		}

		assert.ok(faces > 30, `${faces}`);
		assert.ok(works.isFace(...at(0, -3 - Beside - 6)) && !works.isFace(cx, cz), 'the face, not the floor');
		for (let t = -30; t <= 30; t++) for (const away of [-3 - Beside, 0, 3]) assert.ok(!works.isFace(...at(t, away)), 'not the street');
		for (const none of [before, build(steep, [], null), build(steep, roads, [])]) assert.ok(!none.isFace(...at(0, -3 - Beside - 6)), 'a hill is no face, however steep');
	});
});

test('getKeptGround: every road and path, with the sidewalk or the shoulder its class has', () => {
	const line = (pathType: string, width: number, roadClass?: string): any => ({ descriptor: { type: 'path', pathType, width, roadClass }, nodes: [{ x: 1, y: 2 }, { x: 3, y: 4 }] });
	const kept = getKeptGround({ scale: 2, polylines: [line('roadway', 8, 'secondary'), line('roadway', 4, 'residential'), line('footway', 2), { descriptor: { type: 'waterway', width: 3 }, nodes: [] }] });

	assert.deepEqual(kept.map(({ points, halfWidth, beside }: KeptLine) => [points, halfWidth, beside]), [[[[1, 2], [3, 4]], 8, 5.2], [[[1, 2], [3, 4]], 4, 2.8], [[[1, 2], [3, 4]], 2, undefined]]);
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

	test('no sidewalk and no shoulder is touched, and nothing of the street stands on a face', async () => {
		const { map, town, roads, pads } = await plan(), kept: KeptLine[] = getKeptGround({ polylines: town.polylines, scale });
		const before = build(hill, roads, null), after = createEarthworks({ strips: getRoadStrips(roads, TileSize, hill), getNatural: hill, houses: { pads, kept } }), part1 = build(hill, roads, pads);
		// What `createStreet` paves, as triangles: the middle of each that is no house
		const street = (isFace: GetFace | null): any[] => {
			const part = api.createStreet({ map: { nodes: [], ...map }, x, y, scale, ground: { materialNumbers: materialNumbers(api) }, scooterColors: 8, houseWidth: 4.5, lots: town.lots, isFace });
			part.getRequestedHeightPositions()?.callback(new Float64Array(1e5));
			return part.getFeatures();
		};
		const isFace: GetFace = (px, pz) => after.isFace(px, pz), all = street(null), free = street(isFace);
		const standing = (features: any[]): any[] => features.filter(f => f.type === 'instance' && f.instanceType !== 'wire' && isFace(f.x, f.z));

		assert.ok(standing(all).length > 5, `${standing(all).length}`);
		assert.equal(standing(free).length, 0);
		assert.deepEqual(street(() => false).length, all.length);

		const isBuilt = ([px, pz]: GroundPoint): boolean => pads.some(({ outline }) => outline.reduce((is, b, i) => {
			const a = outline[(i + outline.length - 1) % outline.length]!;
			return a[1] > pz !== b[1] > pz && px < a[0] + (pz - a[1]) / (b[1] - a[1]) * (b[0] - a[0]) ? !is : is;
		}, false));
		const count = (works: Earthworks): [cut: number, all: number] => {
			let [cut, all] = [0, 0];

			for (const { points, halfWidth, beside = 0 } of kept) for (let i = 1; beside > 0 && i < points.length; i++) {
				const [[ax, az], [bx, bz]] = [points[i - 1]!, points[i]!], length = Math.hypot(bx - ax, bz - az) || 1;
				for (let t = 0; t <= length; t += 2) for (const side of [-1, 1]) for (const d of [0.3, 0.6, 0.9]) {
					const off = side * (halfWidth + beside * d), [px, pz] = [ax + (bx - ax) * t / length - (bz - az) / length * off, az + (bz - az) * t / length + (bx - ax) / length * off];
					if (Math.min(px, pz) < 0 || Math.max(px, pz) > TileSize || isBuilt([px, pz])) continue;
					all++;
					cut += Number(works.getChange(px, pz) !== before.getChange(px, pz));
				}
			}

			return [cut, all];
		};

		assert.ok(count(part1)[0] > 50, 'without `beside` they are cut');
		assert.equal(count(after)[0], 0);
		assert.ok(count(after)[1] > 2000);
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

test('getBuildingPads tells how high the walls are only where that is known before the houses are styled', () => {
	const area = (deep: number, more: object): any => ({ descriptor: { type: 'building', buildingHeight: 4, buildingRoofHeight: 0, ...more }, rings: [{ type: 1, nodes: box(0, 0, deep, 10).map(([x, y]) => ({ x, y })) }] });
	const walls = getBuildingPads({ scale: 1, polylines: [], areas: [area(10, {}), area(10, { buildingFoundation: true }), area(200, { buildingFoundation: true }), area(10, { buildingHeight: 9, buildingRoofHeight: 2 })] }).map((pad: Pad) => pad.walls);

	assert.deepEqual(walls, [4, undefined, 4, 7]);
});

test('a house below the road behind it gets storeys enough to stand above it, where the map knows no height', () => {
	const nodes = (points: GroundPoint[]): any => points.map(([x, y]) => ({ x, y }));
	/** How high the house reaches above its floor: the front is at 10, the ground at its back at `back` */
	const rise = (back: number, isGroundCut: boolean, more: object = {}): number => {
		const descriptor = { type: 'building', buildingHeight: 4, buildingLevels: 1, buildingMinHeight: 0, buildingRoofHeight: 0, buildingRoofType: 'flat', buildingRoofMaterial: 'default', buildingFacadeMaterial: 'plaster', buildingFacadeColor: 0xffffff, buildingWindows: true, buildingFoundation: true, ...more };
		const house = { type: 'area', descriptor, osmReference: { type: 1, id: 12 }, rings: [{ type: 1, nodes: nodes([...box(100, 100, 12, 10), [100, 100]]) }] };
		const road = { type: 'polyline', descriptor: { type: 'path', pathType: 'roadway', roadClass: 'residential', width: 4 }, nodes: nodes([[94, 50], [94, 160]]), osmReference: { type: 1, id: 2 } };
		const part = api.createAreas({
			map: { nodes: [], areas: [house], polylines: [road] }, scale: 1, isTaiwan: true, ground: { materialNumbers: materialNumbers(api) },
			buildings: { materialNumbers: buildingNumbers(api), colors: values.Colors, houseWidth: values.House.width, signShape: values.Signs, houseLevels: [2, 4], floorToRoad: true, isGroundCut }
		}), asked = part.getRequestedHeightPositions();
		asked.callback(Float64Array.from({ length: asked.positions.length / 2 }, (_, i) => asked.positions[i * 2] > 111 ? back : 10));
		const piece = part.getFeatures().find((f: any) => f.type === 'extruded');
		assert.ok(!isGroundCut || piece.floorHeight === 10);
		return Math.max(...Array.from(piece.positionBuffer as Float32Array).filter((_, i) => i % 3 === 1)) - piece.floorHeight;
	};
	const low = rise(10, true), storey = 3.3;

	assert.ok(low < 9, `${low}`);
	assert.ok(Math.abs(rise(10 + low + 0.1, true) - low - storey) < 0.01, 'one storey more');
	assert.ok(Math.abs(rise(10 + low + 0.1, false) - low) < 0.01, 'not in a game that does not cut the ground');
	assert.ok(Math.abs(rise(40, true) - low) < 0.01, 'nor where no house here is as high as that');
	const known = { buildingFoundation: false, buildingHeight: 6 };
	assert.equal(rise(18, true, known), rise(10, true, known));
});

test('houseSize has to come with lots', () => {
	assert.throws(() => getBuildingPads({ areas: [], polylines: [], scale: 1, lots: [{ id: 1, x: 0, z: 0, fx: 0, fz: 1 }] }), /houseSize/);
	assert.deepEqual(getBuildingPads({ areas: [], polylines: [], scale: 2, lots: [{ id: 1, x: 10, z: 20, fx: 0, fz: 1 }], houseSize: { width: 4, depth: 10 } })[0].front, [[[16, 40], [24, 40]]]);
});
