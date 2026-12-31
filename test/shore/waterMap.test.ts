import getWaterMap, {readWaterMap} from '../../src/tile3d/shore/waterMap.ts';
import {ZIndexMap} from '../../src/tile3d/features/Tile3DProjectedGeometry.ts';

const T = {Water: 0, Pavement: 1, AsphaltRoad: 15, Grass: 24, Shore: 255};
const numbers = {water: T.Water, shore: T.Shore, concrete: 39};
const makeMap = (projected: any[]): Uint8Array => getWaterMap(projected, null, numbers);

const Size = 611.4962158203125;

/** A rectangle on the ground; `u` at its two ends along x */
function sheet(zIndex: number, id: number, [x0, z0, x1, z1]: number[], u: [number, number] = [1, 1], share: number = 0): any {
	const corners = [[x0, z0], [x0, z1], [x1, z1], [x0, z0], [x1, z1], [x1, z0]];

	return {
		zIndex,
		positionBuffer: new Float32Array(corners.flatMap(([x, z]) => [x, 0, z])),
		normalBuffer: new Float32Array(corners.flatMap(() => [share, 1, 0])),
		uvBuffer: new Float32Array(corners.flatMap(([x]) => [x === x0 ? u[0] : u[1], 0])),
		textureIdBuffer: new Uint8Array(6).fill(id)
	};
}

const sea = sheet(ZIndexMap.Water, T.Water, [300, -20, Size + 20, Size + 20]);

describe('waterMap', () => {
	it('is null without water', () => {
		expect(makeMap([sheet(ZIndexMap.Grass, T.Grass, [0, 0, 99, 99])])).toBeNull();
		expect(makeMap([])).toBeNull();
	});

	it('finds the sea up to the edge of the tile', () => {
		const map = makeMap([sea]);

		expect(readWaterMap(map, 290, 300)).toBe(false);
		expect(readWaterMap(map, 310, 300)).toBe(true);
		expect(readWaterMap(map, Size - 0.01, Size - 0.01)).toBe(true);
		expect(readWaterMap(map, Size - 0.01, 0)).toBe(true);
	});

	it('leaves out a bridge, a footbridge and a pier, whatever order they come in', () => {
		const map = makeMap([
			sheet(ZIndexMap.AsphaltRoadway, T.AsphaltRoad, [200, 100, 600, 107]),
			sheet(ZIndexMap.Footway, T.Pavement, [200, 200, 600, 202]),
			sheet(ZIndexMap.FootwayArea, T.Pavement, [300, 300, 340, 306]),
			sea
		]);

		for (let x = 301; x < 598; x += 0.5) {
			expect(readWaterMap(map, x, 103)).toBe(false);
			expect(readWaterMap(map, x, 201)).toBe(false);
		}

		expect(readWaterMap(map, 320, 303)).toBe(false);
		expect(readWaterMap(map, 360, 303)).toBe(true);
		expect(readWaterMap(map, 400, 112)).toBe(true);
	});

	it('takes the bank from the sheet along the shore', () => {
		const map = makeMap([sheet(ZIndexMap.Shore, T.Shore, [100, 0, 120, 600], [-10, 10])]);

		expect(readWaterMap(map, 107, 300)).toBe(false);
		expect(readWaterMap(map, 113, 300)).toBe(true);
	});

	it('is dry where the bank of a road reaches into the water', () => {
		expect(makeMap([sheet(ZIndexMap.Shore, T.Shore, [100, 0, 120, 600], [5, 5], 1)])).toBeNull();
	});

	it('has the brooks, which are lines', () => {
		expect(readWaterMap(makeMap([sheet(ZIndexMap.Waterway, T.Shore, [100, 50, 400, 58], [4, 4])]), 200, 54)).toBe(true);
	});
});
