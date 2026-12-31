import DitchHandler, {DitchFlag, DitchWall, isDitchGround} from '../../src/tile3d/handlers/DitchHandler.ts';
import Tile3DProjectedGeometry, {ZIndexMap} from '../../src/tile3d/features/Tile3DProjectedGeometry.ts';
import VectorPolyline from '../../src/vector/features/VectorPolyline.ts';

const numbers = {water: 0, shore: 255, concrete: 39};
const ditch = (points: [number, number][]): VectorPolyline => ({
	type: 'polyline', osmReference: null, descriptor: {type: 'waterway', width: 1.2},
	nodes: points.map(([x, y]) => ({type: 'node', x, y, rotation: 0, osmReference: null, descriptor: null}))
});

it('lays a narrow strip with a wall on both sides', () => {
	const handler = new DitchHandler([ditch([[300, 300], [300, 500]])], null, numbers);
	handler.setMercatorScale(1.1);
	const [ground] = <Tile3DProjectedGeometry[]>handler.getFeatures();
	const xs = [...ground.positionBuffer.filter((_, i) => i % 3 === 0)];
	const [u, v] = [0, 1].map(k => [...ground.uvBuffer].filter((_, i) => i % 2 === k));

	expect(ground.zIndex).toBe(ZIndexMap.Waterway);
	expect(ground.flowBuffer).toBeUndefined();
	expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo((1.2 + DitchWall * 2) * 1.1, 3);
	// from the top of the wall to the middle of the water, on both sides
	expect(Math.min(...u)).toBeCloseTo(-DitchWall, 3);
	expect(Math.max(...u)).toBeCloseTo(0.6, 3);
	expect(v.every(value => value === DitchFlag)).toBe(true);
	expect(ground.textureIdBuffer.every(id => id === numbers.shore)).toBe(true);
	expect(isDitchGround(ground, numbers)).toBe(true);
	expect(isDitchGround({textureIdBuffer: ground.textureIdBuffer, uvBuffer: new Float32Array([1, 1])}, numbers)).toBe(false);
	xs.forEach((x, i) => expect(u[i]).toBeCloseTo(0.6 - Math.abs(x - 300) / 1.1, 3));
});

it('keeps both walls along a ditch with bends', () => {
	const bends: [number, number][] = [[300, 100], [306, 118], [301, 131], [318, 140], [320, 170]];
	const handler = new DitchHandler([ditch(bends)], null, numbers);
	const [{positionBuffer: p, uvBuffer: uv}] = <Tile3DProjectedGeometry[]>handler.getFeatures();
	// what the ground shows at a place, as the graphics card finds it
	const read = (x: number, z: number): number => {
		for (let i = 0; i < p.length; i += 9) {
			const [ax, az, bx, bz, cx, cz] = [p[i], p[i + 2], p[i + 3], p[i + 5], p[i + 6], p[i + 8]];
			const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
			const b = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area, c = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;

			if (b >= -1e-3 && c >= -1e-3 && b + c <= 1.001) {
				const k = i / 3 * 2;

				return uv[k] * (1 - b - c) + uv[k + 2] * b + uv[k + 4] * c;
			}
		}

		return NaN;
	};

	for (let i = 1; i < bends.length; i++) {
		const [[ax, az], [bx, bz]] = [bends[i - 1], bends[i]];
		const length = Math.hypot(bx - ax, bz - az);

		for (const t of [0.2, 0.5, 0.8]) {
			for (const [off, expected] of [[0, 0.6], [0.8, -0.2], [-0.8, -0.2], [0.4, 0.2], [-0.4, 0.2]]) {
				const u = read(ax + (bx - ax) * t - (bz - az) / length * off, az + (bz - az) * t + (bx - ax) / length * off);

				expect(Math.abs(u - expected)).toBeLessThan(0.08);
			}
		}
	}
});
