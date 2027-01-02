import type {SettlementMap} from '../../settlement.ts';
import type VectorFeatureCollection from '../../vector/features/VectorFeatureCollection.ts';
import {type FinerMaterial, getMaterialNumber, type GroundMaterial, type GroundMaterialNumbers, isPartOfGround} from '../groundMaterials.ts';
import {TileSize} from '../tileGrid.ts';
import Grid from './Grid.ts';
import {isInsidePolygon} from './geometry.ts';
import type {Point} from './sidewalks.ts';
import StreetPlan, {getLuck} from './streetPlan.ts';
import {TownClasses} from './townDensity.ts';

// Where a road through a village runs along a hill, the hill is held by an upright wall of concrete close to the road, and grass grows on top of
// it (#162). The land itself stays as it is: the wall stands before the bank, and a ledge goes from its top back to where the bank is as
// high. All sizes are in meters

export interface RoadWallRules {
	/** The bank is a hill from so much rise per meter on, over so many meters from the edge of the road */
	slope: number;
	over: number;
	/** From the edge of the road to the face of the wall: what stands along the road has its place before it */
	room: number;
	/** How high a wall is. Where less would do, there is none, and above the highest the bank goes on */
	lowest: number;
	highest: number;
	/** How far back the ledge may go until it meets the bank, and how much it rises for each meter */
	deepest: number;
	rise: number;
	/** Of the concrete seen from above */
	thickness: number;
	/** Shorter ones are not built */
	leastLength: number;
	/** No wall before a house that stands so near behind it: one has to get to its door */
	houseRoom: number;
	/** What stands so near to the face is not walled in */
	thingRoom: number;
	/** Of the places for a clump of grass along the top, so many have one */
	plants: number;
}

export const DefaultRoadWalls: RoadWallRules = {
	slope: 0.3, over: 10, room: 0.95, lowest: 0.8, highest: 3, deepest: 6, rise: 0.05, thickness: 0.3, leastLength: 6, houseRoom: 12, thingRoom: 1, plants: 0.55
};

export interface RoadWalls {
	walls: {type: 'hugging'; boundingBox: {min: XYZ; max: XYZ}; positionBuffer: Float32Array; normalBuffer: Float32Array; uvBuffer: Float32Array; textureIdBuffer: Uint8Array};
	/** What is in the way, as in `SeaWalls.faces`: x, z, x, z and how high it is at both ends above the ground there. Map units */
	faces: Float32Array;
	/** One can stand on the ledges: triangles, x, height, z of each corner. Map units, heights of the map */
	ledges: Float32Array;
	plants: {type: 'instance'; instanceType: 'shrubbery'; x: number; y: number; z: number; scale: number; rotation: number}[];
}

interface XYZ {x: number; y: number; z: number}

/** From one place along the road to the next */
const Step = 2;
/** The height of the wall follows what so many places on both sides are like */
const Even = 3;
/** The foot goes on so far below the ground, which is not quite even */
const Below = 0.6;
/** The concrete stands out above the grass behind it */
const Curb = 0.08;
/** One picture of a wall is so wide and high, and one of grass */
const [PictureWidth, PictureHeight] = [4.5, 3];
const GrassSize = 4;
const PlantSpacing = 2.2;
/** The shrub cluster model is 7.4 m wide and 1.5 m high */
const PlantScale = [0.13, 0.24];
/** Nothing is walled in here, and no wall goes through it */
const Blocking = ['building', 'buildingPart', 'water', 'pitch', 'pavement', 'asphalt', 'helipad', 'harbour', 'quay'];
/** Further into a bend than this the line is cut */
const LeastTurn = 0.5;

interface Place {
	/** On the face of the wall */
	x: number;
	z: number;
	/** Away from the road, longer in a corner */
	nx: number;
	nz: number;
	/** Along the face */
	at: number;
	/** The ground at every meter from the face back */
	ground: number[];
	/** Above the ground at the face */
	height: number;
	/** Where the ledge meets the bank */
	back: number;
}

const getDistance = (x: number, z: number, [ax, az]: Point, [bx, bz]: Point): number => {
	const [dx, dz] = [bx - ax, bz - az];
	const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));

	return Math.hypot(ax + dx * t - x, az + dz * t - z);
};

interface Way {
	a: Point;
	b: Point;
	half: number;
}

/** Places along one side of a road, in rows that are cut at sharp bends */
function getRows(points: Point[], side: number, out: number, size: number): Place[][] {
	const line = points.filter(([x, z], i) => i === 0 || Math.hypot(x - points[i - 1][0], z - points[i - 1][1]) > 0.05);
	const normals = line.slice(1).map(([bx, bz], i): Point => {
		const [ax, az] = line[i];
		const length = Math.hypot(bx - ax, bz - az);

		return [-(bz - az) / length * side, (bx - ax) / length * side];
	});
	const rows: Place[][] = [[]];
	const add = (x: number, z: number, [nx, nz]: Point): void => {
		rows[rows.length - 1].push({x: x + nx * out, z: z + nz * out, nx, nz, at: 0, ground: [], height: 0, back: 0});
	};

	for (let i = 0; i < normals.length; i++) {
		const [[ax, az], [bx, bz], n] = [line[i], line[i + 1], normals[i]];
		const length = Math.hypot(bx - ax, bz - az);
		const before = normals[i - 1];

		if (!before) {
			add(ax, az, n);
		} else if (before[0] * n[0] + before[1] * n[1] < LeastTurn) {
			add(ax, az, before);
			rows.push([]);
			add(ax, az, n);
		} else {
			const [x, z] = [before[0] + n[0], before[1] + n[1]];
			const scale = 2 / (x * x + z * z);

			add(ax, az, [x * scale, z * scale]);
		}

		const steps = Math.max(1, Math.round(length / Step));
		const stops = Array.from({length: steps - 1}, (_, k) => (k + 1) / steps);

		// Where the face leaves the tile, the next one goes on
		for (const [a, b] of [[ax + n[0] * out, bx + n[0] * out], [az + n[1] * out, bz + n[1] * out]]) {
			stops.push(...[0, size].filter(edge => (a - edge) * (b - edge) < 0).map(edge => (edge - a) / (b - a)));
		}

		stops.sort((a, b) => a - b).forEach(t => add(ax + (bx - ax) * t, az + (bz - az) * t, n));

		if (i === normals.length - 1) {
			add(bx, bz, n);
		}
	}

	return rows;
}

export interface RoadWallOptions {
	map: Pick<VectorFeatureCollection, 'polylines' | 'areas'>;
	settlement: SettlementMap;
	scale: number;
	/** Of the ground as it is drawn, in meters */
	getHeights: (positions: Float64Array) => Promise<Float64Array>;
	materialNumbers: Partial<GroundMaterialNumbers>;
	/** What the walls and the ledges are made of, names of materials */
	material?: GroundMaterial | FinerMaterial;
	ledgeMaterial?: GroundMaterial;
	rules?: Partial<RoadWallRules>;
	/** What stands along the roads already. Map units */
	things?: {x: number; z: number}[];
	/** As `village.steady` of `createStreet`, so that both say the same of a road */
	steady: number;
}

export default async function getRoadWalls({
	map: {polylines, areas}, settlement, scale, getHeights, materialNumbers, material = 'concrete_wall', ledgeMaterial = 'grass', rules, things = [], steady
}: RoadWallOptions): Promise<RoadWalls | null> {
	const rule = {...DefaultRoadWalls, ...rules};
	const size = TileSize / scale;
	const toPoints = (nodes: {x: number; y: number}[]): Point[] => nodes.map(({x, y}): Point => [x / scale, y / scale]);
	const getKey = (points: Point[]): string => [points[0], points[points.length - 1]].flat().map(Math.round).join();
	const ways = polylines.filter(({descriptor, nodes}) => descriptor.type === 'path' && nodes.length > 1)
		.map(({descriptor, nodes}) => ({descriptor, points: toPoints(nodes), half: (descriptor.width || 2) / 2}));
	// The sidewalk a road is tagged with is a wider path over the same points
	const widest = new Map<string, number>();

	ways.forEach(({points, half}) => widest.set(getKey(points), Math.max(widest.get(getKey(points)) ?? 0, half)));

	const roads = ways.filter(({descriptor}) => descriptor.pathType === 'roadway' && !isPartOfGround(descriptor));
	const withSidewalk = new Set(ways.filter(({descriptor}) => descriptor.side && descriptor.pathType === 'footway').map(({points}) => getKey(points)));
	const plan = new StreetPlan(roads.map(({points, half}) => ({points, halfWidth: half, hint: {sidewalk: withSidewalk.has(getKey(points)) || null}})), settlement, scale, size, {steady});

	if (!plan.kinds.has('village')) {
		return null;
	}

	const [far, step] = [Math.ceil(rule.deepest) + 1, 1];
	const ask = async (positions: number[]): Promise<Float64Array> => positions.length === 0 ? new Float64Array(0) :
		await getHeights(Float64Array.from(positions, v => v * scale));
	const rows = roads.filter(({descriptor}) => TownClasses.includes(descriptor.roadClass!)).flatMap(({points}) => [1, -1]
		.flatMap(side => getRows(points, side, widest.get(getKey(points))! + rule.room, size)));
	const margin = 2 * Step * Even;
	// First only whether there is a hill: most roads have none
	const candidates = rows.flatMap(row => row).filter(({x, z}) =>
		x > -margin && z > -margin && x < size + margin && z < size + margin && plan.getAt(x, z) === 'village');
	const first = await ask(candidates.flatMap(({x, z, nx, nz}) => [x - nx * rule.room, z - nz * rule.room, x + nx * (rule.over - rule.room), z + nz * (rule.over - rule.room)]));

	if (!candidates.some((_, i) => first[i * 2 + 1] - first[i * 2] >= rule.slope * rule.over)) {
		return null;
	}

	const segments = new Grid<Way>();
	const fences = new Grid<Way>();
	const outlines = new Grid<{points: Point[]; isHouse: boolean}>();
	const standing = new Grid<Point>();

	for (const {points} of ways) {
		const half = widest.get(getKey(points))!;

		points.slice(1).forEach((b, i) => segments.addAround({a: points[i], b, half}, [points[i], b], half + 1));
	}

	for (const {descriptor, nodes} of polylines) {
		if (descriptor.type === 'wall' || descriptor.type === 'fence' || descriptor.type === 'waterway') {
			const points = toPoints(nodes);
			const half = (descriptor.type === 'waterway' ? descriptor.width ?? 1 : 0) / 2 + 0.5;

			points.slice(1).forEach((b, i) => fences.addAround({a: points[i], b, half}, [points[i], b], half));
		}
	}

	for (const {descriptor, rings} of areas) {
		if (Blocking.includes(descriptor.type)) {
			const isHouse = descriptor.type === 'building' || descriptor.type === 'buildingPart';

			rings.forEach(({nodes}) => outlines.addAround({points: toPoints(nodes), isHouse}, toPoints(nodes), 1.5));
		}
	}

	things.forEach(({x, z}) => standing.add([x / scale, z / scale], x / scale, z / scale, x / scale, z / scale));

	const isFree = ({x, z, nx, nz}: Place): boolean => {
		const near = rule.thingRoom;

		if (Array.from(standing.find(x - near, z - near, x + near, z + near)).some(([px, pz]) =>
			Math.hypot(px - x, pz - z) < near && (px - x) * nx + (pz - z) * nz > -0.25)) {
			return false;
		}

		for (let d = -rule.room + 0.1; d <= rule.houseRoom; d += step) {
			const [px, pz] = [x + nx * d, z + nz * d];
			const isOwn = d <= far;

			// A way along or across, other than the road itself
			if (isOwn && d >= 0 && Array.from(segments.find(px, pz, px, pz)).some(({a, b, half}) => getDistance(px, pz, a, b) < half + Math.min(0.9, rule.room - 0.05))) {
				return false;
			}

			if (isOwn && Array.from(fences.find(px, pz, px, pz)).some(({a, b, half}) => getDistance(px, pz, a, b) < half)) {
				return false;
			}

			if (Array.from(outlines.find(px, pz, px, pz)).some(({points, isHouse}) => (isOwn || isHouse) &&
				(isInsidePolygon(px, pz, points) || isHouse && points.slice(1).some((b, i) => getDistance(px, pz, points[i], b) < 1.5)))) {
				return false;
			}
		}

		return true;
	};
	const beside = new Set(candidates.filter((place, i) => first[i * 2 + 1] - first[i * 2] >= rule.slope * rule.over && isFree(place)));
	const places = Array.from(beside);
	const ground = await ask(places.flatMap(({x, z, nx, nz}) => Array.from({length: far + 1}, (_, d) => [x + nx * d, z + nz * d]).flat()));

	places.forEach((place, i) => {
		place.ground = Array.from(ground.subarray(i * (far + 1), (i + 1) * (far + 1)));
		// As high as the bank is at the end of the ledge
		place.height = Math.min(rule.highest, place.ground[Math.floor(rule.deepest)] - place.ground[0] - rule.rise * rule.deepest);
	});

	const builder = new Builder(scale, size);

	for (const row of rows) {
		for (const run of getRuns(row, place => beside.has(place) && place.height >= rule.lowest)) {
			run.forEach((place, i) => place.at = i === 0 ? 0 : run[i - 1].at + Math.hypot(place.x - run[i - 1].x, place.z - run[i - 1].z));

			if (run[run.length - 1].at < rule.leastLength) {
				continue;
			}

			const even = run.map(({height}, i) => {
				const around = run.slice(Math.max(0, i - Even), i + Even + 1);

				return Math.min(height, around.reduce((sum, place) => sum + place.height, 0) / around.length);
			});

			run.forEach((place, i) => {
				place.height = even[i];

				const getGap = (d: number): number => place.height + rule.rise * d - (place.ground[d] - place.ground[0]);
				const end = Array.from({length: far}, (_, d) => d + 1).find(d => getGap(d) <= 0) ?? far;

				// A little into the bank
				place.back = Math.max(rule.thickness + 0.3, end - 1 + getGap(end - 1) / (getGap(end - 1) - getGap(end) || 1)) + 0.3;
			});
			builder.add(run, rule);
		}
	}

	return builder.build(getMaterialNumber(<GroundMaterialNumbers>materialNumbers, material), getMaterialNumber(<GroundMaterialNumbers>materialNumbers, ledgeMaterial));
}

function getRuns(row: Place[], test: (place: Place) => boolean): Place[][] {
	const runs: Place[][] = [[]];

	row.forEach(place => test(place) ? runs[runs.length - 1].push(place) : runs.push([]));

	return runs.filter(({length}) => length > 1);
}

/** Of the ground so far behind the face */
const getGround = ({ground}: Place, d: number): number => {
	const i = Math.min(ground.length - 2, Math.floor(d));

	return ground[i] + (ground[i + 1] - ground[i]) * (d - i);
};

class Builder {
	private readonly position: number[] = [];
	private readonly normal: number[] = [];
	private readonly uv: number[] = [];
	/** Of every triangle: whether it is grass */
	private readonly isLedge: boolean[] = [];
	private readonly faces: number[] = [];
	private readonly ledges: number[] = [];
	private readonly plants: RoadWalls['plants'] = [];

	public constructor(private readonly scale: number, private readonly size: number) {
	}

	private isOwn(x: number, z: number): boolean {
		return x >= 0 && z >= 0 && x < this.size && z < this.size;
	}

	public add(run: Place[], {thickness, rise, plants}: RoadWallRules): void {
		// y counts from the ground below each corner
		const at = (place: Place, d: number, height: number): XYZ => (
			{x: place.x + place.nx * d, y: height - (getGround(place, d) - place.ground[0]), z: place.z + place.nz * d}
		);
		const top = (place: Place, d: number): number => place.height + rise * d;
		const wallUV = (along: number, height: number): Point => [along / PictureWidth, height / PictureHeight];
		const grassUV = ({x, z}: XYZ): Point => [x / GrassSize, z / GrassSize];

		for (let i = 1; i < run.length; i++) {
			const [a, b] = [run[i - 1], run[i]];

			if (!this.isOwn((a.x + b.x) / 2, (a.z + b.z) / 2)) {
				continue;
			}

			const [ha, hb] = [a.height + Curb, b.height + Curb];
			const toRoad: Point = [-(a.nx + b.nx) / 2, -(a.nz + b.nz) / 2];
			const wall = (d: number, towards: Point, lowA: number, lowB: number): void => this.addQuad(
				[at(a, d, lowA), at(b, d, lowB), at(a, d, ha), at(b, d, hb)],
				[wallUV(a.at, lowA), wallUV(b.at, lowB), wallUV(a.at, ha), wallUV(b.at, hb)], [towards[0], 0, towards[1]], false
			);

			wall(0, toRoad, -Below, -Below);
			this.addQuad(
				[at(a, 0, ha), at(b, 0, hb), at(a, thickness, ha), at(b, thickness, hb)],
				[wallUV(a.at, 0), wallUV(b.at, 0), wallUV(a.at, thickness), wallUV(b.at, thickness)], [0, 1, 0], false
			);

			const ledge = [
				at(a, thickness, top(a, thickness) - Curb), at(b, thickness, top(b, thickness) - Curb), at(a, a.back, top(a, a.back)), at(b, b.back, top(b, b.back))
			];

			this.addQuad(ledge, <[Point, Point, Point, Point]>ledge.map(grassUV), [0, 1, 0], true);
			this.faces.push(...[a.x, a.z, b.x, b.z, ha, hb].map(v => v * this.scale));

			// From the face on: one can stand on the concrete too
			const [p, q, r, s] = [[a, 0], [b, 0], [a, a.back], [b, b.back]].map(([place, d]: any): number[] => [
				place.x + place.nx * d, place.ground[0] + top(place, d), place.z + place.nz * d
			].map(v => v * this.scale));

			this.ledges.push(...p, ...q, ...r, ...q, ...s, ...r);

			const plantsHere = Math.floor(b.at / PlantSpacing) > Math.floor(a.at / PlantSpacing);

			if (plantsHere && getLuck(b.x, b.z, 5) < plants) {
				const d = thickness + 0.25 + getLuck(b.x, b.z, 6) * 0.7;
				const lot = getLuck(b.x, b.z, 7);

				this.plants.push({
					type: 'instance', instanceType: 'shrubbery', x: (b.x + b.nx * d) * this.scale, z: (b.z + b.nz * d) * this.scale,
					y: (b.ground[0] + top(b, d) - Curb) * this.scale, scale: (PlantScale[0] + lot * (PlantScale[1] - PlantScale[0])) * this.scale,
					rotation: getLuck(b.x, b.z, 8) * Math.PI * 2
				});
			}
		}

		for (const [end, next] of [[run[0], run[1]], [run[run.length - 1], run[run.length - 2]]]) {
			if (!this.isOwn((end.x + next.x) / 2, (end.z + next.z) / 2)) {
				continue;
			}

			const away: Point = [end.x - next.x, end.z - next.z];
			const stops = [0, ...Array.from({length: Math.ceil(end.back)}, (_, d) => d + 1).filter(d => d < end.back - 0.1), end.back];

			// The side of the ledge, down to the bank
			for (let k = 1; k < stops.length; k++) {
				const [from, to] = [stops[k - 1], stops[k]];
				const [low, high] = [from, to].map(d => getGround(end, d) - end.ground[0] - Below);
				const [topFrom, topTo] = [from, to].map(d => top(end, d) + (d < end.back ? Curb : 0));

				this.addQuad(
					[at(end, from, low), at(end, to, high), at(end, from, topFrom), at(end, to, topTo)],
					[wallUV(from, low), wallUV(to, high), wallUV(from, topFrom), wallUV(to, topTo)], [away[0], 0, away[1]], false
				);
			}

			const [x, z] = [end.x + end.nx * end.back * 0.6, end.z + end.nz * end.back * 0.6];

			this.faces.push(...[end.x, end.z, x, z, end.height + Curb, Math.max(0, top(end, end.back * 0.6) - (getGround(end, end.back * 0.6) - end.ground[0]))].map(v => v * this.scale));
		}
	}

	/** Two below, two above them, seen from where `towards` points: turned round if they are not */
	private addQuad(corners: XYZ[], uvs: Point[], towards: [number, number, number], isLedge: boolean): void {
		const [a, b, c] = corners;
		const [p, q] = [[b.x - a.x, b.y - a.y, b.z - a.z], [c.x - a.x, c.y - a.y, c.z - a.z]];
		const normal = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
		const order = normal[0] * towards[0] + normal[1] * towards[1] + normal[2] * towards[2] >= 0 ? [0, 1, 2, 1, 3, 2] : [1, 0, 3, 0, 2, 3];
		const length = Math.hypot(...towards) || 1;

		for (const i of order) {
			this.position.push(corners[i].x * this.scale, corners[i].y * this.scale, corners[i].z * this.scale);
			this.normal.push(...towards.map(n => n / length));
			this.uv.push(...uvs[i]);
			this.isLedge.push(isLedge);
		}
	}

	public build(wall: number, ledge: number): RoadWalls | null {
		if (this.position.length === 0) {
			return null;
		}

		const [min, max] = [{x: Infinity, y: Infinity, z: Infinity}, {x: -Infinity, y: -Infinity, z: -Infinity}];

		for (let i = 0; i < this.position.length; i += 3) {
			(<const>['x', 'y', 'z']).forEach((axis, k) => {
				min[axis] = Math.min(min[axis], this.position[i + k]);
				max[axis] = Math.max(max[axis], this.position[i + k]);
			});
		}

		return {
			walls: {
				type: 'hugging', boundingBox: {min, max}, positionBuffer: new Float32Array(this.position), normalBuffer: new Float32Array(this.normal),
				uvBuffer: new Float32Array(this.uv), textureIdBuffer: Uint8Array.from(this.isLedge, is => is ? ledge : wall)
			},
			faces: new Float32Array(this.faces), ledges: new Float32Array(this.ledges), plants: this.plants
		};
	}
}
