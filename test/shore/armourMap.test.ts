import stampArmour from '../../src/tile3d/shore/armourMap.ts';
import {readWallWater, readWaterMap, WaterCells} from '../../src/tile3d/shore/waterMap.ts';

// Only the bits: what they do to whoever walks there is tested in the game (tin-apocalypse src/lib/game/waterArmour.test.ts)
const Size = 611.4962158203125, Cell = Size / WaterCells, Layer = WaterCells * WaterCells / 8;
/** Water from the 256th cell on */
const getMap = (halves = 2): Uint8Array => {
	const map = new Uint8Array(Layer * halves);

	map.fill(255, Layer / 2, Layer);

	return map;
};
const count = (map: Uint8Array): number => map.slice(Layer).reduce((sum, byte) => sum + byte.toString(2).split('1').length - 1, 0);

describe('armourMap', () => {
	it('marks every cell of water a piece reaches into, and says how many are new', () => {
		const map = getMap(), [x, z, radius] = [400, 250, 1.5];
		const marked = stampArmour(map, [{x, z, radius}], Size);
		let expected = 0;

		for (let i = 0; i < WaterCells; i++) {
			for (let j = 0; j < WaterCells; j++) {
				const near = [Math.min(Math.max(x, i * Cell), (i + 1) * Cell), Math.min(Math.max(z, j * Cell), (j + 1) * Cell)];
				const isReached = Math.hypot(near[0] - x, near[1] - z) <= radius;

				expected += isReached ? 1 : 0;
				if (readWallWater(map, (i + 0.5) * Cell, (j + 0.5) * Cell) !== isReached) {
					throw new Error(`cell ${i} ${j}`);
				}
			}
		}

		expect(marked).toBe(expected);
		expect(count(map)).toBe(expected);
		expect(marked).toBeGreaterThan(4);
		expect(stampArmour(map, [{x, z, radius}], Size)).toBe(0);
	});

	it('leaves the land, and where the water is, as they were', () => {
		const map = getMap(), edge = Size / 2;

		stampArmour(map, [{x: edge + 0.3, z: 100, radius: 3}, {x: 100, z: 100, radius: 3}], Size);

		expect(map.slice(0, Layer)).toEqual(getMap().slice(0, Layer));
		expect(readWallWater(map, edge - 0.5, 100)).toBe(false);
		expect(readWallWater(map, 100, 100)).toBe(false);
		expect(readWallWater(map, edge + 0.5, 100)).toBe(true);
	});

	it('leaves no gap between small pieces in a row', () => {
		const map = getMap();

		stampArmour(map, Array.from({length: 40}, (_, i) => ({x: 402, z: 200 + i * 2.3, radius: 0.71 * 1.45})), Size);

		for (let z = 200; z < 200 + 39 * 2.3; z += 0.1) {
			expect(readWallWater(map, 402, z)).toBe(true);
		}
	});

	it('stays on the tile at its edges', () => {
		const map = getMap(), last = Size - 0.1;

		stampArmour(map, [{x: last, z: last, radius: 3}, {x: 400, z: 0.1, radius: 3}, {x: 450, z: last, radius: 3}, {x: Size + 50, z: 300, radius: 3}], Size);

		expect(readWallWater(map, last, last)).toBe(true);
		expect(readWallWater(map, 400, 0)).toBe(true);
		// not around the edge to the other side of the next row
		expect(readWallWater(map, 450, last)).toBe(true);
		expect(readWallWater(map, 450, 0)).toBe(false);
		expect(readWallWater(map, 400, last)).toBe(false);
		expect(map.length).toBe(Layer * 2);
	});

	it('does nothing without water, pieces, or a second half of the map', () => {
		const single = getMap(1), piece = {x: 400, z: 250, radius: 2};

		expect(stampArmour(null, [piece], Size)).toBe(0);
		expect(stampArmour(single, [piece], Size)).toBe(0);
		expect(single).toEqual(getMap(1));
		expect(stampArmour(getMap(), [], Size)).toBe(0);
		expect(readWaterMap(single, 400, 250)).toBe(true);
	});
});
