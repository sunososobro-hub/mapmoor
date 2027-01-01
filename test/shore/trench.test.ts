import Trench, {DefaultSizes, joinLines, PipeDepth, TrenchFlag, TrenchMark} from '../../src/tile3d/shore/ditches.ts';
import DitchHandler from '../../src/tile3d/handlers/DitchHandler.ts';
import Tile3DProjectedGeometry from '../../src/tile3d/features/Tile3DProjectedGeometry.ts';
import AABB3D from '../../src/math/AABB3D.ts';
import Vec3 from '../../src/math/Vec3.ts';
import {TileSize} from '../../src/tile3d/tileGrid.ts';
import VectorPolyline from '../../src/vector/features/VectorPolyline.ts';

type Point = [number, number];
const numbers = {shore: 255, concrete: 39};
const ditch = (points: Point[], width: number = 1.2): VectorPolyline => ({
	type: 'polyline', osmReference: null, descriptor: {type: 'waterway', width},
	nodes: points.map(([x, y]) => ({type: 'node', x, y, rotation: 0, osmReference: null, descriptor: null}))
});
const dig = (lines: Point[][], scale: number = 1): Trench => new Trench(lines.map(line => ditch(line)), scale, null, numbers, DefaultSizes);
const {depth, rim, lip, waterDepth} = DefaultSizes;

/** Level triangles over a place, by their height */
function getLevels({positionBuffer: p, normalBuffer: n}: {positionBuffer: Float32Array; normalBuffer: Float32Array}, x: number, z: number): number[] {
	const heights: number[] = [];

	for (let i = 0; i < p.length; i += 9) {
		const [ax, az, bx, bz, cx, cz] = [p[i], p[i + 2], p[i + 3], p[i + 5], p[i + 6], p[i + 8]];
		const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
		const b = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area, c = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;

		if (n[i + 1] === 1 && b >= 0 && c >= 0 && b + c <= 1) {
			heights.push(p[i + 1]);
		}
	}

	return heights;
}

const isIn = (triangles: Float32Array, x: number, z: number): boolean => {
	for (let i = 0; i < triangles.length; i += 6) {
		const [ax, az, bx, bz, cx, cz] = triangles.subarray(i, i + 6);
		const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
		const b = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area, c = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;

		if (b >= 0 && c >= 0 && b + c <= 1) {
			return true;
		}
	}

	return false;
};

it('is a trench: bed and water below the land, a rim just above it, and nothing of the land in between', () => {
	const scale = 1.1;
	const trench = dig([[[300, 300], [300, 340]]], scale);
	const [concrete, water, opening] = [trench.getConcrete(), trench.getWater(), trench.getOpening()];
	const near = (list: number[], expected: number): void => {
		expect(list.length > 0).toBe(true);
		list.forEach(height => expect(height).toBeCloseTo(expected * scale, 4));
	};

	near(getLevels(concrete, 300.1, 320.3), -depth);
	near(getLevels(water, 300.1, 320.3), waterDepth - depth);
	near(getLevels(concrete, 300 + (0.6 + rim / 2) * scale, 320.3), lip);
	expect(getLevels(concrete, 300 + (0.6 + rim + 0.05) * scale, 320.3)).toEqual([]);
	expect(isIn(opening, 300.1, 320.3)).toBe(true);
	expect(isIn(opening, 300 + 0.65 * scale, 320.3)).toBe(true);
	expect(isIn(opening, 300 + 0.85 * scale, 320.3)).toBe(false);
	expect(water.uvBuffer.every((value, i) => i % 2 === 0 || value === TrenchFlag)).toBe(true);
	expect(Math.max(...water.uvBuffer.filter((_, i) => i % 2 === 0))).toBeCloseTo(0.6, 3);

	// V says how deep a place is, for the walls too
	concrete.positionBuffer.forEach((height, i) => i % 3 === 1 &&
		expect((concrete.uvBuffer[(i - 1) / 3 * 2 + 1] - TrenchMark) * 4 * scale % (PipeDepth * scale)).toBeCloseTo(height, 2));
	expect(concrete.far.positionBuffer.length).toBe(0);
});

it('has walls all around that look into it, with one across each end', () => {
	const {positionBuffer: p, normalBuffer: n} = dig([[[300, 300], [300, 340]]]).getConcrete();
	const ends = new Set<number>();

	for (let i = 0; i < p.length; i += 9) {
		const [x, z] = [(p[i] + p[i + 3] + p[i + 6]) / 3, (p[i + 2] + p[i + 5] + p[i + 8]) / 3];
		const isInner = Math.min(p[i + 1], p[i + 4], p[i + 7]) < -0.5;

		if (n[i + 1] !== 0 || !isInner) {
			continue;
		}

		// To the middle of the ditch
		expect(n[i] * (300 - x) + n[i + 2] * (Math.min(339, Math.max(301, z)) - z) > 0).toBe(true);

		if (Math.abs(n[i + 2]) > 0.9) {
			ends.add(Math.round(z));
		}
	}

	expect([...ends].sort()).toEqual([300, 340]);
});

it('mitres bends and joins what meets, without a hole or two beds over each other', () => {
	const bend: Point[] = [[300, 300], [300, 320], [318, 332]];
	const trench = dig([bend, [[318, 332], [340, 332]], [[300, 310], [285, 310]]]);
	const concrete = trench.getConcrete();

	for (const [x, z] of [[300, 319.9], [299.6, 320.1], [310, 326.7], [318, 332], [318.1, 332.4], [300, 310.01], [299.2, 310.1], [290, 310.2]]) {
		expect(getLevels(concrete, x + 0.003, z + 0.002).map(height => Math.round(height * 100))).toEqual([-depth * 100]);
	}

	// no wall in the way where the side ditch comes in
	const {positionBuffer: p, normalBuffer: n} = concrete;

	for (let i = 0; i < p.length; i += 9) {
		const [x, z] = [(p[i] + p[i + 3] + p[i + 6]) / 3, (p[i + 2] + p[i + 5] + p[i + 8]) / 3];

		expect(n[i + 1] === 0 && Math.abs(x - 299.4) < 0.1 && Math.abs(z - 310) < 0.5).toBe(false);
	}
});

it('goes on into the next tile: no wall across the edge', () => {
	const {positionBuffer: p, normalBuffer: n} = dig([[[300, 600], [300, TileSize]]]).getConcrete();

	for (let i = 0; i < p.length; i += 9) {
		expect(p[i + 2] <= TileSize + 1e-3).toBe(true);
		expect(Math.abs(n[i + 2]) > 0.9 && p[i + 2] > TileSize - 1).toBe(false);
	}
});

it('joins lines end to end, whichever way they run, one of them ends where three meet', () => {
	expect(joinLines([[[0, 0], [1, 0]], [[2, 0], [1, 0]]]).length).toBe(1);
	expect(joinLines([[[0, 0], [1, 0]], [[2, 0], [1, 0]], [[1, 0], [1, 5]]]).length).toBe(2);
	expect(joinLines([[[0, 0], [0, 0]]])).toEqual([]);
});

it('takes the ground under it away and leaves the rest and what lies over it as they are', () => {
	const trench = dig([[[300, 300], [300, 340]]]);
	const box = new AABB3D(new Vec3(290, 0, 290), new Vec3(310, 0, 350));
	const field = (zIndex: number): any => ({
		type: 'projected', zIndex, boundingBox: box,
		positionBuffer: new Float32Array([290, 0, 290, 290, 0, 350, 310, 0, 290, 310, 0, 290, 290, 0, 350, 310, 0, 350]),
		normalBuffer: new Float32Array(18).map((_, i) => i % 3 === 1 ? 1 : 0),
		uvBuffer: new Float32Array([290, 290, 290, 350, 310, 290, 310, 290, 290, 350, 310, 350]),
		textureIdBuffer: new Uint8Array(6).fill(3), ground: 'kept'
	});
	const road = field(20);
	const [grass, same] = trench.cutGround([field(1), road]);
	const {positionBuffer: p, uvBuffer: uv} = grass;
	let area = 0;

	expect(same).toBe(road);
	expect(getLevels(grass, 300.1, 320)).toEqual([]);
	expect(getLevels(grass, 301, 320)).toEqual([0]);
	expect(grass.ground).toBe('kept');

	for (let i = 0; i < p.length; i += 9) {
		const turned = (p[i + 3] - p[i]) * (p[i + 8] - p[i + 2]) - (p[i + 6] - p[i]) * (p[i + 5] - p[i + 2]);

		expect(turned < 0).toBe(true);
		area -= turned / 2;
	}

	for (let i = 0; i < p.length / 3; i++) {
		expect(uv[i * 2]).toBeCloseTo(p[i * 3], 2);
		expect(uv[i * 2 + 1]).toBeCloseTo(p[i * 3 + 2], 2);
	}

	// half of the rim more on every side
	expect(area).toBeCloseTo(20 * 60 - (1.2 + rim) * (40 + rim), 1);
});

it('is nothing without a ditch', () => {
	const trench = dig([]);

	expect([trench.getConcrete(), trench.getWater()]).toEqual([null, null]);
	expect(trench.getOpening().length).toBe(0);
	expect(trench.cutGround([])).toEqual([]);
});

it('ends before the bank of a stream, with a pipe in the wall, and is left out where nothing remains', () => {
	const stream = ditch([[300, 340], [300, 400]], 4);
	const trench = new Trench([ditch([[300, 300], [300, 340]])], 1, null, numbers, DefaultSizes, [stream]);
	const concrete = trench.getConcrete();
	const {positionBuffer: p, uvBuffer: uv} = concrete;
	const pipes = new Set<number>();

	// 2 m of water and 1.6 m of bank
	expect(getLevels(concrete, 300.1, 336.2).length).toBe(1);
	expect(getLevels(concrete, 300.1, 336.9)).toEqual([]);

	for (let i = 0; i < uv.length / 2; i++) {
		if (uv[i * 2 + 1] < TrenchMark - 16) {
			pipes.add(Math.round(p[i * 3 + 2]));
			expect(p[i * 3 + 1] > -depth && p[i * 3 + 1] < 0).toBe(true);
		}
	}

	expect([...pipes].sort()).toEqual([300, 336]);

	// the flat strip keeps to the trench
	const handler = new DitchHandler([ditch([[300, 300], [300, 340]])], null, numbers);
	const [strip] = trench.cutGround(<Tile3DProjectedGeometry[]>handler.getFeatures());

	expect(getLevels(strip, 300.1, 335)).toEqual([0]);
	expect(getLevels(strip, 300.1, 338)).toEqual([]);
	expect(new Trench([ditch([[300, 335], [300, 340]])], 1, null, numbers, DefaultSizes, [stream]).getConcrete()).toBe(null);
});

it('leaves out a ditch that runs in the water from end to end, and digs the others of the tile', () => {
	const river = ditch([[300, 280], [300, 420]], 20);
	const lost = [ditch([[300, 300], [300, 340]]), ditch([[302, 360], [303, 361]])];
	const trench = new Trench([...lost, ditch([[500, 300], [500, 340]])], 1, null, numbers, DefaultSizes, [river]);

	expect(getLevels(trench.getConcrete(), 500.1, 320).length).toBeGreaterThan(0);
	expect(getLevels(trench.getConcrete(), 300.1, 320)).toEqual([]);
	expect(new Trench(lost, 1, null, numbers, DefaultSizes, [river]).getConcrete()).toBe(null);
});

it('makes nothing of a ditch of one point, or of which one point is outside the water', () => {
	const river = ditch([[300, 280], [300, 420]], 20);

	for (const points of <Point[][]>[[[300, 300]], [[500, 300]], [[300, 300], [300, 300]], [[300, 300], [311.6, 300]], [[311.6, 300], [300, 300]], []]) {
		const trench = new Trench([ditch(points)], 1, null, numbers, DefaultSizes, [river]);

		expect([trench.getConcrete(), trench.getWater()]).toEqual([null, null]);
	}
});
