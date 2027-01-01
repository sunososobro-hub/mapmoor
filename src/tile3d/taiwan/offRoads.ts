import VectorArea, {VectorAreaRingType} from '../../vector/features/VectorArea.ts';
import VectorPolyline from '../../vector/features/VectorPolyline.ts';
import Grid from './Grid.ts';
import {getArea, getPieces, getStrip, grow, intersect, subtract, unite} from './polygons.ts';
import {isInsidePolygon} from './geometry.ts';

// No house stands on a carriageway (#73). The outlines of the map and the widths of the roads are both rough: a road
// whose width is only guessed gets narrower first, down to what one still drives through; what is then still on it is
// cut off along its edge. A width the map does say is kept, and the house gives way. All sizes are in meters

type Point = [number, number];

/** Lanes between houses: one car gets through, however many lanes were guessed */
const AlleyClasses = ['residential', 'living_street', 'service', 'unclassified', 'track'];
const MinAlleyWidth = 3;
/** Of the other roads, for each lane */
const MinLaneWidth = 2.5;
/** What may stand in the air over a road, or is meant to have one under it */
const OverRoadKinds = ['roof', 'bridge', 'carport'];
/** Less than this in square meters is not worth a new outline */
const MinOverlap = 0.25;
/** A house with less than this left is not built, nor one of which only this share is left */
const MinLeft = 10;
const MinShare = 0.3;
/** Nor one which is nowhere wider than this */
const MinDepth = 2;
/** A road with this much of a building on both sides of its middle goes through it: a passage, or a map too wrong to tell */
const PassageSide = 1;
const PassageStep = 0.5;
/** A road this near to a bridge line is that bridge */
const OnBridge = 0.5;

interface Road {
	line: VectorPolyline;
	points: Point[];
	/** As drawn now, and the least it may be narrowed to */
	half: number;
	minHalf: number;
	/** The nearest house along it */
	room: number;
}

interface Segment {
	road: Road;
	a: Point;
	b: Point;
}

const toPoints = (nodes: {x: number; y: number}[], scale: number): Point[] => nodes.map(({x, y}): Point => [x / scale, y / scale]);

function toSegment([px, py]: Point, [ax, ay]: Point, [bx, by]: Point): number {
	const [dx, dy] = [bx - ax, by - ay];
	const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));

	return Math.hypot(ax + dx * t - px, ay + dy * t - py);
}

const crosses = (a: Point, b: Point, c: Point, d: Point): boolean => {
	const turn = (p: Point, q: Point, r: Point): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);

	return turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
};

const isInRings = ([x, y]: Point, rings: Point[][]): boolean => rings.filter(ring => isInsidePolygon(x, y, ring)).length % 2 === 1;

/** How near the segment comes to the building: 0 where it runs into it */
function getDistance({a, b}: Segment, rings: Point[][]): number {
	if (isInRings(a, rings) || isInRings(b, rings)) {
		return 0;
	}

	let nearest = Infinity;

	for (const ring of rings) {
		for (let i = 1; i < ring.length; i++) {
			const [c, d] = [ring[i - 1], ring[i]];

			if (crosses(a, b, c, d)) {
				return 0;
			}

			nearest = Math.min(nearest, toSegment(c, a, b), toSegment(a, c, d), toSegment(b, c, d));
		}
	}

	return nearest;
}

/** From a point in the building straight to its wall in this direction */
function toWall([x, y]: Point, [dx, dy]: Point, rings: Point[][]): number {
	let nearest = Infinity;

	for (const ring of rings) {
		for (let i = 1; i < ring.length; i++) {
			const [[ax, ay], [bx, by]] = [ring[i - 1], ring[i]];
			const cross = dx * (by - ay) - dy * (bx - ax);

			if (cross === 0) {
				continue;
			}

			const along = ((ax - x) * (by - ay) - (ay - y) * (bx - ax)) / cross;
			const t = ((ax - x) * dy - (ay - y) * dx) / cross;

			if (along >= 0 && t >= 0 && t <= 1) {
				nearest = Math.min(nearest, along);
			}
		}
	}

	return nearest;
}

/** The road runs through the building, with enough of it left and right: such a house is left as it is for this road */
function isPassage({points}: Road, rings: Point[][]): boolean {
	return points.slice(1).some((b, i) => {
		const a = points[i];
		const length = Math.hypot(b[0] - a[0], b[1] - a[1]);

		if (length === 0) {
			return false;
		}

		const normal: Point = [(a[1] - b[1]) / length, (b[0] - a[0]) / length];
		const back: Point = [-normal[0], -normal[1]];

		for (let s = 0; s <= length; s += PassageStep) {
			const p: Point = [a[0] + (b[0] - a[0]) * s / length, a[1] + (b[1] - a[1]) * s / length];

			if (isInRings(p, rings) && toWall(p, normal, rings) >= PassageSide && toWall(p, back, rings) >= PassageSide) {
				return true;
			}
		}

		return false;
	});
}

function getSignedArea(points: Point[]): number {
	return points.reduce((sum, [x, y], i) => {
		const [nx, ny] = points[(i + 1) % points.length];
		return sum + x * ny - nx * y;
	}, 0) / 2;
}

const getSize = (area: ReturnType<typeof getArea>): number => getPieces(area, 0).reduce((sum, {outer, holes}) =>
	sum + Math.abs(getSignedArea(outer)) - holes.reduce((s, h) => s + Math.abs(getSignedArea(h)), 0), 0);

/** The building without what is on the roads: itself where that is next to nothing, null where too little is left */
function cut(area: VectorArea, rings: Point[][], strips: ReturnType<typeof getArea>, scale: number): VectorArea | null {
	const isOuter = (i: number): boolean => area.rings[i].type === VectorAreaRingType.Outer;
	const shape = subtract(getArea(rings.filter((_, i) => isOuter(i))), getArea(rings.filter((_, i) => !isOuter(i))));

	if (getSize(intersect(shape, strips)) < MinOverlap) {
		return area;
	}

	const piece = getPieces(subtract(shape, strips), MinLeft)
		.sort((a, b) => Math.abs(getSignedArea(b.outer)) - Math.abs(getSignedArea(a.outer)))[0];

	if (!piece || Math.abs(getSignedArea(piece.outer)) < getSize(shape) * MinShare ||
		grow(getArea([piece.outer]), -MinDepth / 2, false).length === 0) {
		return null;
	}

	const turn = Math.sign(getSignedArea(rings.find((_, i) => isOuter(i)))) || 1;
	const toRing = (points: Point[], wanted: number, type: VectorAreaRingType): VectorArea['rings'][number] => {
		const ordered = Math.sign(getSignedArea(points)) === wanted ? points : points.slice().reverse();

		return {
			type,
			nodes: [...ordered, ordered[0]].map(([x, y]) =>
				({type: <const>'node', osmReference: null, descriptor: null, x: x * scale, y: y * scale, rotation: 0}))
		};
	};

	return {
		...area,
		descriptor: {...area.descriptor, ombb: undefined, poi: undefined},
		rings: [
			toRing(piece.outer, turn, VectorAreaRingType.Outer),
			...piece.holes.map(hole => toRing(hole, -turn, VectorAreaRingType.Inner))
		]
	};
}

export default function keepBuildingsOffRoads(areas: VectorArea[], polylines: VectorPolyline[], scale: number): {
	/** Those which had to give way are new objects, those with too little left are gone */
	replaced: Map<VectorArea, VectorArea | null>;
	/** With the narrowed roads */
	polylines: VectorPolyline[];
} {
	const segments = new Grid<Segment>();
	const bridges = new Grid<[Point, Point]>();
	const roads: Road[] = [];

	for (const {descriptor, nodes} of polylines) {
		if (descriptor.type === 'bridge') {
			const points = toPoints(nodes, scale);
			points.slice(1).forEach((b, i) => bridges.addAround([points[i], b], [points[i], b], OnBridge));
		}
	}

	const isBridge = ([x, y]: Point): boolean => Array.from(bridges.find(x, y, x, y)).some(([a, b]) => toSegment([x, y], a, b) <= OnBridge);
	let widest = 0;

	for (const line of polylines) {
		const d = line.descriptor;

		if (d.type !== 'path' || d.pathType !== 'roadway' || line.nodes.length < 2 || !(d.width > 0)) {
			continue;
		}

		const lanes = (d.lanesForward || 0) + (d.lanesBackward || 0);
		const least = d.hasMappedWidth ? d.width :
			Math.min(d.width, AlleyClasses.includes(d.roadClass) ? MinAlleyWidth : Math.max(MinAlleyWidth, lanes * MinLaneWidth));
		const road: Road = {line, points: toPoints(line.nodes, scale), half: d.width / 2, minHalf: least / 2, room: Infinity};

		roads.push(road);
		widest = Math.max(widest, road.half);
		road.points.slice(1).forEach((b, i) => {
			const a = road.points[i];

			if (!isBridge([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])) {
				segments.addAround({road, a, b}, [a, b], road.half);
			}
		});
	}

	const replaced = new Map<VectorArea, VectorArea | null>();

	for (const area of areas) {
		const d = area.descriptor;

		if (d.type !== 'building' && d.type !== 'buildingPart' || d.buildingMinHeight > 0 || OverRoadKinds.includes(d.buildingKind)) {
			continue;
		}

		const rings = area.rings.map(r => toPoints(r.nodes, scale));
		const xs = rings.flat().map(p => p[0]);
		const ys = rings.flat().map(p => p[1]);
		const near = new Set(segments.find(Math.min(...xs) - widest, Math.min(...ys) - widest, Math.max(...xs) + widest, Math.max(...ys) + widest));
		const passages = new Map<Road, boolean>();
		const inTheWay: Segment[] = [];

		for (const segment of near) {
			const {road} = segment;
			const distance = getDistance(segment, rings);

			if (distance >= road.half) {
				continue;
			}

			if (distance === 0) {
				if (!passages.has(road)) {
					passages.set(road, isPassage(road, rings));
				}

				if (passages.get(road)) {
					continue;
				}
			}

			road.room = Math.min(road.room, distance);

			if (distance < road.minHalf) {
				inTheWay.push(segment);
			}
		}

		if (inTheWay.length === 0) {
			continue;
		}

		// Whole roads at once, so that their bends are closed
		const strips = unite(...Array.from(new Set(inTheWay.map(s => s.road)), road => {
			const mine = inTheWay.filter(s => s.road === road);
			const runs: Point[][] = [];

			for (const {a, b} of road.points.slice(1).map((b, i) => ({a: road.points[i], b}))) {
				if (!mine.some(s => s.a === a && s.b === b)) {
					continue;
				}

				const run = runs[runs.length - 1];

				if (run && run[run.length - 1] === a) {
					run.push(b);
				} else {
					runs.push([a, b]);
				}
			}

			return runs.flatMap(run => getStrip(run, road.minHalf * 2));
		}));
		const result = cut(area, rings, strips, scale);

		if (result !== area) {
			replaced.set(area, result);
		}
	}

	// The paths beside a narrowed road are drawn over the same points, wider: they come in with it
	const getKey = ({nodes}: VectorPolyline): string => [nodes[0], nodes[nodes.length - 1]].flatMap(n => [n.x, n.y]).map(Math.round).join();
	const less = new Map<string, number>();
	const narrowed = new Map<VectorPolyline, number>();

	for (const {line, half, minHalf, room} of roads) {
		// Down to a tenth of a meter, so that the last bits of a sum make no difference
		const width = Math.max(minHalf, Math.floor(Math.min(half, room) * 20) / 20) * 2;

		if (width < half * 2) {
			narrowed.set(line, width);
			less.set(getKey(line), half * 2 - width);
		}
	}

	return {
		replaced,
		polylines: narrowed.size === 0 ? polylines : polylines.map(line => {
			const d = line.descriptor;

			if (narrowed.has(line)) {
				return {...line, descriptor: {...d, width: narrowed.get(line)}};
			}

			const delta = d.type === 'path' && d.pathType !== 'roadway' && less.get(getKey(line));

			return delta ? {...line, descriptor: {...d, width: d.width - delta}} : line;
		})
	};
}
