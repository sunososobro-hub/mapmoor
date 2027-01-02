import type VectorNode from '../../vector/features/VectorNode.ts';
import type VectorPolyline from '../../vector/features/VectorPolyline.ts';
import openBarriers, {type BarrierGapRules} from '../barrierGaps.ts';

// Between a road and a drop beside it stands a low wall, and railings on that where the drop is a wide one (#171). They come out as lines
// of the map, `wall` and `fence`: those are drawn already, and cut open where a way goes through (`barrierGaps.ts`). What the drop is does
// not matter here. Meters, and map units where it says so

type Point = [number, number];

export interface RoadBarrierRules {
	beside: number;
	inset: number;
	wallHeight: number;
	wallWidth: number;
	railHeight: number;
	railFrom: number;
	railMaterial: 'metal' | 'chainLink' | 'wood' | 'concrete';
	leastPiece: number;
	gaps?: Partial<BarrierGapRules>;
}

export const DefaultRoadBarriers: RoadBarrierRules = {
	beside: 5, inset: -0.15, wallHeight: 0.7, wallWidth: 0.25, railHeight: 0.5, railFrom: 3, railMaterial: 'metal', leastPiece: 4
};

/** Whether a road is near is asked every so many meters */
const Step = 2;
/** A road that crosses needs no wall along it: within this angle both run the same way. Its sine */
const SameWay = Math.sin(35 * Math.PI / 180);
/** Where the map does not say how wide a roadway is */
const UsualWidth = 6;
const SquareSize = 40;

interface Stretch {
	a: Point;
	b: Point;
	half: number;
}

const getLength = (a: Point, b: Point): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** A line so far to the left of another, with its bends mitred. Map units */
export function moveAside(points: Point[], by: number): Point[] {
	return points.map((p, i) => {
		const sides = [[points[i - 1], p], [p, points[i + 1]]].filter(([a, b]) => a && b).map(([a, b]): Point => {
			const length = getLength(a, b) || 1;

			return [(b[1] - a[1]) / length, -(b[0] - a[0]) / length];
		});
		const [x, z] = sides.reduce((sum, side): Point => [sum[0] + side[0] / sides.length, sum[1] + side[1] / sides.length], [0, 0]);
		const square = Math.max(0.3, x * x + z * z);

		return [p[0] + x / square * by, p[1] + z / square * by];
	});
}

/** The roadways by the squares they go through */
function getRoads(polylines: VectorPolyline[], reach: number, scale: number): (at: Point, way: Point) => boolean {
	const squares = new Map<string, Stretch[]>();
	const toSquare = (v: number): number => Math.floor(v / SquareSize);

	for (const {descriptor: {type, pathType, width}, nodes} of polylines) {
		if (type !== 'path' || pathType !== 'roadway') {
			continue;
		}

		const half = (width || UsualWidth) / 2 * scale;

		for (let i = 1; i < nodes.length; i++) {
			const [a, b]: Point[] = [[nodes[i - 1].x, nodes[i - 1].y], [nodes[i].x, nodes[i].y]];
			const margin = half + reach;

			for (let m = toSquare(Math.min(a[0], b[0]) - margin); m <= toSquare(Math.max(a[0], b[0]) + margin); m++) {
				for (let n = toSquare(Math.min(a[1], b[1]) - margin); n <= toSquare(Math.max(a[1], b[1]) + margin); n++) {
					const key = `${m}/${n}`;

					squares.set(key, [...squares.get(key) ?? [], {a, b, half}]);
				}
			}
		}
	}

	return ([x, z], [wx, wz]) => (squares.get(`${toSquare(x)}/${toSquare(z)}`) ?? []).some(({a, b, half}) => {
		const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
		const length = Math.hypot(dx, dz);
		const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (length * length || 1)));
		const distance = Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z);

		// Not on the road itself: what it covers has no edge there
		return distance <= half + reach && distance > half && Math.abs(dx * wz - dz * wx) <= SameWay * length;
	});
}

/** The parts of a line, map units, with a road along them */
function getGuarded(points: Point[], isBeside: (at: Point, way: Point) => boolean, least: number, step: number): Point[][] {
	const steps: {from: Point; to: Point; isOn: boolean}[] = points.slice(1).flatMap((b, i) => {
		const a = points[i], length = getLength(a, b), count = Math.ceil(length / step);
		const way: Point = [(b[0] - a[0]) / (length || 1), (b[1] - a[1]) / (length || 1)];
		const at = (t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

		return Array.from({length: count}, (_, k) => ({from: at(k / count), to: at((k + 1) / count), isOn: isBeside(at((k + 0.5) / count), way)}));
	});
	const runs: {isOn: boolean; length: number; points: Point[]}[] = [];

	for (const {from, to, isOn} of steps) {
		const last = runs[runs.length - 1];

		if (last?.isOn === isOn) {
			last.points.push(to);
			last.length += getLength(from, to);
		} else {
			runs.push({isOn, points: [from, to], length: getLength(from, to)});
		}
	}

	const guarded: typeof runs = [];

	runs.forEach((run, i) => {
		const last = guarded[guarded.length - 1];
		const isGap = !run.isOn && i > 0 && i < runs.length - 1 && run.length < least;

		if (isGap || run.isOn && last && i > 0 && last.points[last.points.length - 1] === run.points[0]) {
			last.points.push(...run.points.slice(1));
			last.length += run.length;
		} else if (run.isOn) {
			guarded.push({...run, points: [...run.points]});
		}
	});

	return guarded.filter(({length}) => length >= least).map(({points}) => simplify(points));
}

/** Without the points in the middle of a straight stretch */
function simplify(points: Point[]): Point[] {
	return points.filter((p, i) => {
		const [a, b] = [points[i - 1], points[i + 1]];

		return !a || !b || Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) > 1e-3 * getLength(a, b);
	});
}

export default function createRoadBarriers({drops, map: {polylines, bridges = []}, scale, rules = {}}: {
	drops: VectorPolyline[];
	map: {polylines: VectorPolyline[]; bridges?: VectorPolyline[]};
	scale: number;
	rules?: Partial<RoadBarrierRules>;
}): {lines: VectorPolyline[]; faces: Float32Array} {
	const all = {...DefaultRoadBarriers, ...rules};
	const isBeside = drops.length > 0 ? getRoads(polylines, all.beside * scale, scale) : null;
	const toNodes = (points: Point[]): VectorNode[] => points.map(([x, y]) => ({type: 'node', x, y, rotation: 0, osmReference: null, descriptor: null}));
	const walls: VectorPolyline[] = [];
	const wide = new Set<VectorPolyline['osmReference'] | object>();

	for (const {nodes, descriptor} of drops) {
		const middle = nodes.map(({x, y}): Point => [x, y]);

		for (const side of [1, -1]) {
			const edge = moveAside(middle, side * (descriptor.width / 2 - all.inset) * scale);

			for (const points of getGuarded(edge, isBeside, all.leastPiece * scale, Step * scale)) {
				const wall: VectorPolyline = {
					type: 'polyline', osmReference: null, nodes: toNodes(points),
					descriptor: {type: 'wall', wallType: 'concrete', height: all.wallHeight, minHeight: 0, width: all.wallWidth}
				};

				walls.push(wall);

				if (all.railHeight > 0 && descriptor.width >= all.railFrom) {
					wide.add(wall.descriptor);
				}
			}
		}
	}

	if (walls.length === 0) {
		return {lines: [], faces: new Float32Array()};
	}

	// Ways and walls only: other fences have nothing to do with it
	const open = openBarriers([...polylines.filter(({descriptor}) => descriptor.type === 'path'), ...walls], bridges, scale, all.gaps)
		.filter(({descriptor}) => descriptor.type === 'wall');
	const faces: number[] = [];
	const rails: VectorPolyline[] = [];

	for (const wall of open) {
		const isWide = wide.has(wall.descriptor);
		const height = (all.wallHeight + (isWide ? all.railHeight : 0)) * scale;

		wall.nodes.slice(1).forEach((b, i) => faces.push(wall.nodes[i].x, wall.nodes[i].y, b.x, b.y, height, height));

		if (isWide) {
			rails.push({...wall, descriptor: {type: 'fence', fenceMaterial: all.railMaterial, minHeight: all.wallHeight, height: all.wallHeight + all.railHeight}});
		}
	}

	return {lines: [...open, ...rails], faces: new Float32Array(faces)};
}
