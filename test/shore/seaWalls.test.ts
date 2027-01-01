import getCoast, {getShoreOnTile, moveShore, type ShoreOnTile} from '../../src/tile3d/shore/coastSource.ts';
import getSeaWalls, {type SeaWalls} from '../../src/tile3d/shore/seaWalls.ts';
import {TileSize as Size} from '../../src/tile3d/tileGrid.ts';

// A harbour that opens to the west (small z): a mole in the south (small x) with the sea on its far side, and a quay inside.
// x to the north, z to the east, map units

type Point = [number, number];

const scale = 1.1;
const numbers = {concrete_wall: 30};
const node = ([x, y]: Point): any => ({type: 'node', osmReference: null, descriptor: null, x, y, rotation: 0});
const box = (x0: number, z0: number, x1: number, z1: number): Point[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const area = (descriptor: object, points: Point[]): any => (
	{type: 'area', osmReference: null, descriptor, rings: [{type: 1, nodes: [...points, points[0]].map(node)}]}
);
const line = (descriptor: object, id: number, ...points: Point[]): any => ({type: 'polyline', osmReference: {type: 2, id}, descriptor, nodes: points.map(node)});
const wall = (id: number, points: Point[], height?: number): any => line(
	{type: 'wall', wallType: 'concrete', isSeaWall: true, height: height ?? 1, ...(height !== undefined && {hasMappedHeight: true})}, id, ...points
);
const road = (width: number, ...points: Point[]): any => line({type: 'path', pathType: 'roadway', roadClass: 'service', width}, 9, ...points);

/** The sea in the south and the west, with the mole at x 200 to 215 that reaches out to z 150, and the basin behind it, open to the west */
const areas = [
	area({type: 'water'}, [[-Size, -Size], [2 * Size, -Size], [2 * Size, 130], [300, 130], [300, 400], [215, 400], [215, 150], [200, 150], [200, 2 * Size], [-Size, 2 * Size]]),
	area({type: 'harbour', harbourKind: 'basin'}, box(215, 150, 300, 400))
];

const shift = (features: any[], x: number, z: number): any[] => structuredClone(features).map((feature: any) => {
	(feature.nodes ?? feature.rings.flatMap((ring: any) => ring.nodes)).forEach((n: any) => {
		n.x += x;
		n.y += z;
	});

	return feature;
});

function build(polylines: any[], options: {extend?: boolean; height?: (x: number, z: number) => number; areas?: any[]; around?: ShoreOnTile[]; sizes?: object} = {}): SeaWalls | null {
	const map = {areas: options.areas ?? areas, polylines};
	const own = getShoreOnTile(map);
	const coast = getCoast(map, own, options.around ?? [], options.height ?? (() => 0), scale);

	return getSeaWalls({polylines, own, around: options.around ?? [], coast, scale, materialNumbers: numbers, sizes: options.sizes, extend: options.extend});
}

/** Each face: both ends, and the heights in meters */
const getFaces = ({faces}: SeaWalls): number[][] => Array.from({length: faces.length / 6}, (_, i) => [
	...faces.subarray(i * 6, i * 6 + 4), faces[i * 6 + 4] / scale, faces[i * 6 + 5] / scale
]);
const getHeights = (walls: SeaWalls): [number, number] => {
	const all = getFaces(walls).flatMap(face => face.slice(4));

	return [Math.min(...all), Math.max(...all)];
};
const expectHeight = (walls: SeaWalls, height: number): void => getHeights(walls).forEach(one => expect(one).toBeCloseTo(height, 3));
/** Whether somebody 0.3 m wide to each side can go straight from one place to another */
const isPassable = (walls: SeaWalls, a: Point, b: Point): boolean => {
	const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
	const [nx, nz] = [-(b[1] - a[1]) / length * 0.3 * scale, (b[0] - a[0]) / length * 0.3 * scale];
	const side = (p: Point, q: Point, r: Point): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);

	return [-1, 0, 1].every(k => getFaces(walls).every(([ax, az, bx, bz]) => {
		const [from, to]: Point[] = [[a[0] + nx * k, a[1] + nz * k], [b[0] + nx * k, b[1] + nz * k]];

		return !(side(from, to, [ax, az]) * side(from, to, [bx, bz]) < 0 && side([ax, az], [bx, bz], from) * side([ax, az], [bx, bz], to) < 0);
	}));
};

describe('walls against the sea', () => {
	test('the one with the open sea in front is higher than a person, the one along the quay can be looked over', () => {
		expectHeight(build([wall(1, [[207, 200], [207, 380]])]), 4);
		expectHeight(build([wall(2, [[303, 250], [303, 380]])]), 1.3);
	});

	test('at the mouth of a harbour the sea begins behind some of its water: on no breakwater, and still high', () => {
		// across the basin on a spur, 50 m from the mouth
		const spur = [...areas, area({type: 'harbour', harbourKind: 'land', harbourType: 'quay'}, box(215, 200, 260, 206))];

		expect(getHeights(build([wall(3, [[217, 201], [255, 201]])], {areas: spur}))[1]).toBeCloseTo(4, 3);
		// far inside it is the water of the harbour for more than 100 m
		expect(getHeights(build([wall(4, [[225, 380], [290, 380]])]))[1]).toBeCloseTo(1.3, 3);
	});

	test('land or another breakwater out there is in the way', () => {
		const island = area({type: 'water'}, [[-Size, -Size], [60, -Size], [60, 2 * Size], [-Size, 2 * Size]]);
		const channel = area({type: 'water'}, box(140, -Size, 200, 2 * Size));

		expect(getHeights(build([wall(1, [[207, 200], [207, 380]])], {areas: [island, channel]}))[1]).toBeCloseTo(1.3, 3);

		const own = getShoreOnTile({areas, polylines: [wall(1, [[207, 200], [207, 380]])], seaBarriers: [
			line({type: 'seaBarrier', barrierKind: 'breakwater'}, 8, [120, -400], [120, 900])
		] as any});
		const coast = getCoast({areas, polylines: []}, own, [], () => 0, scale);

		expect(getHeights(getSeaWalls({polylines: [], own, around: [], coast, scale, materialNumbers: numbers}))[1]).toBeCloseTo(1.3, 3);
	});

	test('a height of the map is taken as it is, and a game may have its own numbers', () => {
		expectHeight(build([wall(1, [[207, 200], [207, 380]], 2.5)]), 2.5);
		expectHeight(build([wall(2, [[303, 250], [303, 380]], 2.5)]), 2.5);
		expect(getHeights(build([wall(1, [[207, 200], [207, 380]])], {sizes: {high: 5}}))[1]).toBeCloseTo(5, 3);
	});

	test('it is wider at the foot than at the top, closed all around, and its faces look out', () => {
		const {walls} = build([wall(1, [[207, 200], [207, 380]])]);
		const p = walls.positionBuffer;
		const width = (isWanted: (y: number) => boolean): number => {
			const xs = Array.from({length: p.length / 3}, (_, i) => i).filter(i => isWanted(p[i * 3 + 1])).map(i => p[i * 3]);

			return (Math.max(...xs) - Math.min(...xs)) / scale;
		};

		expect(width(y => y > 3.9 * scale)).toBeCloseTo(0.8, 2);
		// 0.6 m below the ground
		expect(width(y => y < 0)).toBeCloseTo(0.8 + 2 * 0.15 * 4.6, 2);

		for (let i = 0; i < p.length; i += 9) {
			const middle = [0, 1, 2].map(k => (p[i + k] + p[i + 3 + k] + p[i + 6 + k]) / 3);
			const [nx, ny, nz] = walls.normalBuffer.subarray(i, i + 3);

			expect((middle[0] - 207) * nx + (middle[1] - 2) * ny + (middle[2] - 290) * nz).toBeGreaterThan(0);
		}

		expect(new Set(walls.textureIdBuffer)).toEqual(new Set([30]));
	});

	test('a road goes through, wherever it crosses', () => {
		const points: Point[] = [[207, 200], [207, 380]];
		const closed = build([wall(1, points)]);
		const open = build([wall(1, points), road(5, [202, 300], [207, 300], [214, 302])]);

		expect(isPassable(closed, [201, 300], [214, 300])).toBe(false);
		expect(isPassable(open, [201, 300], [214, 300])).toBe(true);
		expect(isPassable(open, [201, 302.5], [214, 302.5])).toBe(true);
		// the gap is that of the road, no wider
		expect(isPassable(open, [201, 305], [214, 305])).toBe(false);
		expect(isPassable(open, [201, 295], [214, 295])).toBe(false);
		// it ends at the wall, where the map has one point for both
		expect(isPassable(build([wall(1, points), road(5, [207, 300], [214, 300])]), [201, 300], [214, 300])).toBe(true);
		// beside the wall it opens nothing, and the foot keeps off it
		const beside = build([wall(1, points), road(5, [211, 190], [211, 390])]);

		expect(isPassable(beside, [201, 300], [214, 300])).toBe(false);
		expect(Math.max(...getFaces(beside).flatMap(([ax, , bx]) => [ax, bx]))).toBeLessThan(211 - 2.5 * scale + 0.01);
	});

	test('the foot stays on the quay', () => {
		// the water of the basin begins at 300
		const walls = build([wall(2, [[300.6, 250], [300.6, 380]], 4)]);

		expect(Math.min(...getFaces(walls).flatMap(([ax, , bx]) => [ax, bx]))).toBeGreaterThan(300);
	});

	test('two tiles build the same wall where they meet, each its own half', () => {
		// a corner just before the edge, and out at sea land from a little beyond it on, so that the wall gets lower around there
		const land = [area({type: 'water'}, [[-Size, -Size], [200, -Size], [200, Size + 12], [-Size, Size + 12]])];
		const at = (z: number): Point => [209 - (z - Size + 20) / 60, z];

		const west = {areas: land, polylines: [wall(5, [[207, Size - 90], at(Size - 20), at(Size + 10)])]};
		const east = {areas: shift(land, 0, -Size), polylines: shift([wall(5, [at(Size - 10), at(Size + 100)])], 0, -Size)};
		const make = (own: any, other: any, move: number): SeaWalls => {
			const [mine, beside] = [getShoreOnTile(own), moveShore(getShoreOnTile(other), 0, move)];

			return getSeaWalls({
				polylines: own.polylines, own: mine, around: [beside], coast: getCoast(own, mine, [beside], () => 0, scale), scale, materialNumbers: numbers
			});
		};
		const [a, b] = [make(west, east, Size), make(east, west, -Size)];
		const getAtEdge = (walls: SeaWalls, edge: number): number[][] => getFaces(walls).flatMap(([ax, az, bx, bz, p, q]) => [[ax, az, p], [bx, bz, q]])
			.filter(([, z]) => Math.abs(z - edge) < 0.05).map(([x, , height]) => [x, height]).sort((p, q) => p[0] - q[0]);
		const [atA, atB] = [getAtEdge(a, Size), getAtEdge(b, 0)];

		// one on each side, and no end wall across it
		expect(atA.length).toBe(2);
		expect(atB.length).toBe(2);
		atA.forEach(([x, height], i) => {
			expect(x).toBeCloseTo(atB[i][0], 1);
			expect(height).toBeCloseTo(atB[i][1], 2);
		});
		expect(Math.max(...getFaces(a).flatMap(([, az, , bz]) => [az, bz]))).toBeLessThan(Size + 0.05);
		expect(Math.min(...getFaces(b).flatMap(([, az, , bz]) => [az, bz]))).toBeGreaterThan(-0.05);
	});

	describe('going on where the map has none', () => {
		// the wall of the map ends at the edge of the mole, which goes on to its head at z 150
		const drawn = wall(1, [[207, 320], [207, 260], [201, 258]]);
		const west = (walls: SeaWalls): number => Math.min(...getFaces(walls).flatMap(([, az, , bz]) => [az, bz]));

		test('only when it is asked for, along the sea to the head of the mole', () => {
			expect(west(build([drawn]))).toBeGreaterThan(255);

			const longer = build([drawn], {extend: true});

			expect(west(longer)).toBeLessThan(155);
			expect(west(longer)).toBeGreaterThan(149);
			expectHeight(longer, 4);
			// on the mole, and behind the slope at its edge: the squares of the ground are 2.4 wide there
			getFaces(longer).filter(([, az, , bz]) => Math.max(az, bz) < 250).forEach(([ax, , bx]) => expect(Math.min(ax, bx)).toBeGreaterThan(202.38));
			expect(isPassable(longer, [200.5, 200], [214, 200])).toBe(false);
		});

		test('a road goes through there as well', () => {
			expect(isPassable(build([drawn, road(5, [200, 200], [214, 200])], {extend: true}), [200.5, 200], [214, 200])).toBe(true);
		});

		test('not where the wall ends away from the water, nor in front of another, nor on land without a harbour behind', () => {
			const same = (polylines: any[], others = areas): void => {
				expect(build(polylines, {extend: true, areas: others}).faces).toEqual(build(polylines, {areas: others}).faces);
			};

			same([wall(1, [[209, 320], [209, 260]])]);
			same([drawn, wall(2, [[208, 250], [208, 152]])]);
			same([drawn], [areas[0]]);
		});

		test('not across the mouth of a harbour, where the map leaves a sliver of land between two waters', () => {
			const mouth = [
				area({type: 'water'}, [[-Size, -Size], [200, -Size], [200, 2 * Size], [-Size, 2 * Size]]),
				area({type: 'water'}, box(202, 100, 300, 250)), area({type: 'harbour', harbourKind: 'basin'}, box(202, 100, 300, 250))
			];

			expect(west(build([drawn], {extend: true, areas: mouth}))).toBeGreaterThan(245);
		});
	});

	test('no wall against the sea, nothing; no sea, all low', () => {
		expect(build([road(5, [202, 300], [214, 300])])).toBe(null);

		const own = getShoreOnTile({areas: [], polylines: [wall(1, [[207, 200], [207, 380]])]});

		expect(getHeights(getSeaWalls({polylines: [], own, around: [], coast: null, scale, materialNumbers: numbers}))[1]).toBeCloseTo(1.3, 3);
	});
});
