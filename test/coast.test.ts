import { test } from 'node:test';
import type { Coast, CoastSource, Rings } from '../src/earthworks.d.ts';
import { inside, load } from './built.ts';
import expect from './expect.ts';

// Moved from tin-apocalypse with the code (#6). Its tests of the walls and the water come along with those (tile3d/quayWalls, seaSurface)
const { createCoast, createEarthworks, createEarthworksMap, getGroundGrid } = load();
const { bedDepth: BedDepth, cellSize: CellSize, levelSquares: LevelSquares, quayTop: QuayTop, tileCells: TileCells } = getGroundGrid();
const { SeaShare } = inside("export {default as SeaShare} from './earthworks/seaShare.ts';");

const Size = CellSize * TileCells;
const scale = 1.1;
const box = (x0: number, z0: number, x1: number, z1: number): [number, number][] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

/** The sea in the south, a basin cut 120 m into the land, and a survey that knows of neither: a slope up to the north */
const shoreAt = 250;
const basin = box(shoreAt - 60, 200, shoreAt + 120, 330);
const sea: Rings = [[
	[-Size, -Size], [shoreAt, -Size], [shoreAt, 200], [shoreAt + 120, 200], [shoreAt + 120, 330], [shoreAt, 330], [shoreAt, 2 * Size], [-Size, 2 * Size]
]];
const hill = (x: number): number => Math.max(0, x - 180) * 0.025 * scale;
const make = (change: Partial<CoastSource> = {}): Coast => createCoast({
	water: sea, basins: [basin], ports: [], decks: [], getNatural: hill, scale, ...change
});
const move = (rings: Rings, x: number, z: number): Rings => rings.map(ring => ring.map(([px, pz]) => [px + x, pz + z]));

/** Ground on the triangles of the finest grid, as it is drawn */
const read = (coast: Coast, natural: (x: number, z: number) => number, level: number, x: number, z: number): number => {
	const squares = LevelSquares[level];
	const [i, j] = [x, z].map(v => Math.round(v / CellSize * squares));
	const [cellX, cellZ] = [i, j].map(v => Math.floor(v / squares));
	const change = coast.hasCell(cellX, cellZ) ? coast.getLevel(cellX, cellZ, level)[(j - cellZ * squares) * squares + i - cellX * squares].change : 0;

	return natural(i * CellSize / squares, j * CellSize / squares) + change;
};

test('all water of a harbour has one height, whatever the survey says', () => {
	const coast = make();

	for (const [x, z] of [[20, 20], [200, 100], [240, 260], [300, 210], [365, 325], [180, 600]]) {
		expect(coast.isWater(x, z)).toBe(true);
		expect(coast.getSurface(x, z)).toBeCloseTo(0, 6);
	}
});

test('a quay is level and higher than the water, the ground is below the water in front of it', () => {
	const coast = make();

	for (let away = 0.5; away < 30; away += 3) {
		expect(coast.getHeight(shoreAt + 60, 330 + away * scale)).toBeCloseTo(QuayTop * scale, 5);
		expect(coast.getHeight(shoreAt + 120 + away * scale, 260)).toBeCloseTo(QuayTop * scale, 5);
	}

	expect(coast.getHeight(shoreAt + 60, 260)).toBeCloseTo(-BedDepth * scale, 5);
	expect(coast.getHeight(230, 100)).toBeCloseTo(-BedDepth * scale, 5);
	// the survey has the open sea level already
	expect(coast.getHeight(100, 100)).toBe(0);
	// far behind it the land is as it was
	expect(coast.getHeight(shoreAt + 120 + 60 * scale, 260)).toBe(hill(shoreAt + 120 + 60 * scale));
});

test('no corner of the drawn ground that touches a quay is below it, on any level', () => {
	const coast = make();

	for (const level of [0, 1, 2]) {
		const step = CellSize / LevelSquares[level];

		for (let z = 334; z < 334 + 25; z += 2) {
			const [i, j] = [(shoreAt + 60) / step, z / step].map(Math.floor);

			for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
				expect(read(coast, hill, level, (i + u) * step, (j + v) * step)).toBeGreaterThan(QuayTop * scale - 0.01);
			}
		}
	}
});

test('the slope behind a quay can be driven, and a shore without a harbour goes down to the water', () => {
	const coast = make();
	let last = coast.getHeight(371, 260);

	for (let x = 372; x < 480; x++) {
		const height = coast.getHeight(x, 260);

		expect(height - last).toBeLessThan(0.4);
		expect(height - last).toBeGreaterThan(-0.01);
		last = height;
	}

	const beach = [0.1, 2, 4, 6, 9.5].map(away => coast.getHeight(shoreAt + away * scale, 40));

	expect(beach[0]).toBeLessThan(0.1);
	expect(beach).toEqual([...beach].sort((a, b) => a - b));
	expect(beach[4]).toBeCloseTo(hill(shoreAt + 9.5 * scale), 5);
});

test('ponds, streams and lakes in the hills stay as they are', () => {
	const pond = [box(100, 100, 190, 220)];
	expect(createCoast({water: pond, basins: [], ports: [], decks: [], getNatural: () => 1, scale})).toBe(null);

	const lake = make({getNatural: () => 748 * scale});
	expect(lake.getSea(100, 100)).toBe(0);
	expect(lake.hasCell(6, 6)).toBe(false);
	expect(lake.getHeight(shoreAt + 5, 40)).toBe(748 * scale);
});

test('no quay is cut into a hill', () => {
	const steep = (x: number): number => Math.max(0, x - 340) * 0.6 * scale;
	const coast = make({getNatural: steep});

	expect(coast.getHeight(372, 260)).toBeLessThan(6 * scale);
	expect(coast.getHeight(395, 260)).toBeCloseTo(steep(395), 5);
});

test('where a hill stays behind the wall of a quay, no ditch is left between the two', () => {
	const high = (): number => 16 * scale;
	const coast = make({getNatural: (x, z) => z > 320 ? high() : hill(x)});
	const walls = coast.getQuayEdges().filter(({a, b}) => Math.min(a[1], b[1]) > 325);

	expect(walls.length).toBeGreaterThan(0);

	for (const away of [0.2, 1, 2, 4, 6, 8]) {
		expect(coast.getHeight(shoreAt + 60, 330 + away * scale)).toBeGreaterThan(QuayTop * scale - 0.01);
	}

	// level where the ground touches the wall, so its top is straight, and no cliff behind it
	expect(coast.getHeight(shoreAt + 60, 330 + 3 * scale)).toBeCloseTo(QuayTop * scale, 1);
	expect(coast.getHeight(shoreAt + 60, 330 + 19 * scale)).toBeCloseTo(high(), 1);

	for (const level of [0, 1, 2]) {
		const step = CellSize / LevelSquares[level];
		const [i, j] = [(shoreAt + 60) / step, 331 / step].map(Math.floor);

		for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
			expect(read(coast, (x, z) => z > 320 ? high() : hill(x), level, (i + u) * step, (j + v) * step)).toBeGreaterThan(QuayTop * scale - 0.01);
		}
	}
});

test('two tiles find the same ground where they meet', () => {
	const west = make({basins: [box(shoreAt - 60, 560, shoreAt + 90, 700)], water: [[
		[-Size, -Size], [shoreAt, -Size], [shoreAt, 560], [shoreAt + 90, 560], [shoreAt + 90, 700], [shoreAt, 700], [shoreAt, 2 * Size], [-Size, 2 * Size]
	]]});
	const east = createCoast({
		water: move([[
			[-Size, 0], [shoreAt, 0], [shoreAt, 560], [shoreAt + 90, 560], [shoreAt + 90, 700], [shoreAt, 700], [shoreAt, 3 * Size], [-Size, 3 * Size]
		]], 0, -Size),
		basins: move([box(shoreAt - 60, 560, shoreAt + 90, 700)], 0, -Size),
		ports: [], decks: [], getNatural: hill, scale
	});

	for (const level of [0, 1, 2]) {
		for (let cell = 0; cell < TileCells; cell++) {
			expect(west.hasCell(cell, TileCells)).toBe(east.hasCell(cell, 0));

			if (west.hasCell(cell, TileCells)) {
				west.getLevel(cell, TileCells, level).slice(0, LevelSquares[level]).forEach(({change, drop, toWall}, i) => {
					const other = east.getLevel(cell, 0, level)[i];

					expect(change).toBeCloseTo(other.change, 3);
					expect(drop).toBeCloseTo(other.drop, 3);
					expect(toWall[0]).toBeCloseTo(other.toWall[0], 2);
				});
			}
		}
	}
});

test('a road over the water stands on walls, and the water goes on behind it', () => {
	const deck = box(shoreAt + 40, 195, shoreAt + 50, 335);
	const holed: Rings = [
		[[-Size, -Size], [shoreAt, -Size], [shoreAt, 200], [shoreAt + 40, 200], [shoreAt + 40, 330], [shoreAt, 330], [shoreAt, 2 * Size], [-Size, 2 * Size]],
		box(shoreAt + 50, 200, shoreAt + 120, 330)
	];
	const coast = make({water: holed, decks: [deck], basins: []});

	expect(coast.getHeight(shoreAt + 45, 260)).toBeCloseTo(QuayTop * scale, 5);
	expect(coast.getSea(shoreAt + 90, 260)).toBe(1);
	expect(coast.getQuayEdges().length).toBeGreaterThan(20);
});

test('a channel belongs to the sea for some hundred meters, then less and less', () => {
	const share = new SeaShare([box(-Size, -Size, 0, 2 * Size), box(-20, 300, 2 * Size, 340)], [], Size, 1);

	expect(share.getAt(100, 320).open).toBe(1);
	const values = [100, 300, 350, 400, 600].map(x => share.getAt(x, 320).open);

	expect(values).toEqual([...values].sort((a, b) => b - a));
	expect(values[4]).toBe(0);
});

test('the drawn ground has a wall where the water begins: no corner of the land out on it, none of the water on the land', () => {
	const coast = make();
	let count = 0;

	for (const level of [0, 1, 2]) {
		const size = CellSize / LevelSquares[level];

		for (let cell = 6; cell < 11; cell++) {
			for (const [i, {change, drop, toWall}] of coast.getLevel(cell, 8, level).entries()) {
				const x = cell * CellSize + i % LevelSquares[level] * size;
				const z = 8 * CellSize + Math.floor(i / LevelSquares[level]) * size;
				const height = hill(x) + change + drop;

				if (x > 265 && (toWall[0] !== 0 || toWall[1] !== 0)) {
					// both sides end a little behind the edge of the basin
					expect(Math.hypot(Math.max(0, z + toWall[1] - 330), Math.max(0, x + toWall[0] - 370))).toBeCloseTo(0.3 * scale, 1);
					count++;
				}

				if (x > 395) {
					continue;
				}

				expect(height).toBeCloseTo((coast.isWater(x, z) ? -BedDepth : QuayTop) * scale, 1);
			}
		}
	}

	expect(count).toBeGreaterThan(40);
});

test('nobody wades beside a wall', () => {
	const coast = make();

	expect(coast.isBelowWall(300, 329)).toBe(true);
	expect(coast.isBelowWall(300, 331)).toBe(false);
	expect(coast.isBelowWall(shoreAt - 1, 40)).toBe(false);
});

test('who falls off a quay is down at the water, who stands at its edge is not', () => {
	const works = createEarthworksMap();

	works.add(createEarthworks({ strips: [], getNatural: hill, coast: make() }).getBuffers(), 0, 0);

	const at = (x: number, z: number): number => hill(x) + works.getChange(x, z);

	for (let x = 275; x < 360; x += 0.7) {
		expect(at(x, 330.1)).toBeCloseTo(QuayTop * scale, 1);
		expect(at(x, 335)).toBeCloseTo(QuayTop * scale, 1);
		expect(at(x, 329.3)).toBeCloseTo(-BedDepth * scale, 1);
		expect(at(x, 325)).toBeCloseTo(-BedDepth * scale, 1);
		expect(at(x, 300)).toBeCloseTo(-BedDepth * scale, 1);
	}
});
