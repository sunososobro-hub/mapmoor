import type Coast from '../../earthworks/coast.ts';
import {CellSize, LevelSquares} from '../../earthworks/grid.ts';
import AABB3D from '../../math/AABB3D.ts';
import Vec3 from '../../math/Vec3.ts';
import type VectorPolyline from '../../vector/features/VectorPolyline.ts';
import Tile3DHuggingGeometry from '../features/Tile3DHuggingGeometry.ts';
import {getMaterialNumber, type GroundMaterialNumbers} from '../groundMaterials.ts';
import {TileSize} from '../tileGrid.ts';
import type {SeaWallOnTile, ShoreOnTile} from './coastSource.ts';
import extendSeaWalls, {type ExtensionRules} from './seaWallExtension.ts';
import SeaWallFacing, {DefaultFacing, getMarks, type FacingRules} from './seaWallFacing.ts';

// Walls against the sea (#119). Until then each was a plain box one meter high (tin-apocalypse#655: from the quay one has to see the sea).
// Now the one that faces the sea is higher than a person, the others stay low enough to look over, all are wider at the foot than at the
// top, and where a way goes through there is a gap. They stand on the ground as fences do: heights count from there. Meters

type Point = [number, number];

export interface SeaWallSizes {
	/** Where the map says no height: of a wall that faces the open sea, and of any other. A start, not measured */
	high: number;
	low: number;
	/** Across the top */
	top: number;
	/** So much wider to each side for every meter down */
	batter: number;
	/** From the edge of a way to the wall, at a gap */
	room: number;
}

export const DefaultSeaWalls: SeaWallSizes = {high: 4, low: 1.3, top: 0.8, batter: 0.15, room: 0.6};

export interface SeaWalls {
	walls: Tile3DHuggingGeometry;
	/**
	 * What is in the way, seen from above: lines along the foot of the walls, six numbers each: both ends, and how high the wall is there
	 * above the ground below its middle. Map units
	 */
	faces: Float32Array;
}

/** One picture of a wall is so wide and high */
const [PictureWidth, PictureHeight] = [4.5, 3];
/** The foot goes on so far below the ground, which is not quite even */
const Below = 0.6;
/** From the foot to the edge of the water */
const Ledge = 0.15;
/** The same where the map has no wall. Nearer to the water the drawn ground goes down in one of its finest squares, and the top would go up and down with it */
const Bank = CellSize / LevelSquares[0];
/** The widths of ways without one */
const Widths: Record<string, number> = {roadway: 6, footway: 2, cycleway: 2.5, railway: 4, tramway: 4, runway: 20};
/** A way that is nearly along a wall does not open all of it: the sine of the least angle that counts */
const LeastAngle = 0.35;
/** A way that ends this near to a wall goes through: the map has one point for both */
const Touch = 0.3;
/** Shorter pieces between two gaps are left out */
const LeastPiece = 1;

interface Way {
	points: Point[];
	half: number;
}

/** A place along a wall, `at` map units from its beginning */
interface Station {
	at: number;
	x: number;
	z: number;
	/** To the left, longer at a corner */
	side: Point;
	height: number;
	/** Half the width at the ground, to the left and to the right. Map units */
	foot: [number, number];
}

const getWays = (polylines: VectorPolyline[], scale: number): Way[] => polylines
	.filter(({descriptor, nodes}) => descriptor.type === 'path' && nodes.length > 1)
	.map(({descriptor, nodes}) => ({
		points: nodes.map((n): Point => [n.x, n.y]), half: (descriptor.width || Widths[descriptor.pathType] || 2) / 2 * scale
	}));

/** The gaps in a line: from and to, along it */
function getGaps(line: Point[], starts: number[], ways: Way[], room: number): [number, number][] {
	const gaps: [number, number][] = [];

	for (let i = 1; i < line.length; i++) {
		const [[ax, az], [bx, bz]] = [line[i - 1], line[i]];
		const [dx, dz] = [bx - ax, bz - az];
		const length = Math.hypot(dx, dz);

		for (const {points, half} of ways) {
			for (let j = 1; j < points.length; j++) {
				const [[cx, cz], [ex, ez]] = [points[j - 1], points[j]];
				const [wx, wz] = [ex - cx, ez - cz];
				const wayLength = Math.hypot(wx, wz);
				const cross = dx * wz - dz * wx;
				const sine = Math.abs(cross) / (length * wayLength);

				if (!(sine > 0.02)) {
					continue;
				}

				const along = ((cx - ax) * wz - (cz - az) * wx) / cross;
				const share = ((cx - ax) * dz - (cz - az) * dx) / cross;
				const [slackA, slackB] = [Touch / length, Touch / wayLength];

				if (along >= -slackA && along <= 1 + slackA && share >= -slackB && share <= 1 + slackB) {
					const wide = (half + room) / Math.max(LeastAngle, sine);

					gaps.push([starts[i - 1] + along * length - wide, starts[i - 1] + along * length + wide]);
				}
			}
		}
	}

	return gaps.sort((a, b) => a[0] - b[0]).reduce<[number, number][]>((all, [from, to]) => {
		const last = all[all.length - 1];

		if (last && from <= last[1]) {
			last[1] = Math.max(last[1], to);
		} else {
			all.push([from, to]);
		}

		return all;
	}, []);
}

export default function getSeaWalls(
	{polylines, own, around, coast, scale, materialNumbers, sizes, facing, extend = false}: {
		/** The ways that go through the walls, on the ground: not those on a bridge over them */
		polylines: VectorPolyline[];
		own: ShoreOnTile;
		around: ShoreOnTile[];
		coast: Coast | null;
		scale: number;
		materialNumbers: Pick<GroundMaterialNumbers, 'concrete_wall' | 'sea_wall'>;
		sizes?: Partial<SeaWallSizes>;
		facing?: Partial<FacingRules>;
		/** Also where the map has no wall: see `seaWallExtension.ts` */
		extend?: boolean | Partial<ExtensionRules>;
	}
): SeaWalls | null {
	const shores = [own, ...around];

	if (extend ? shores.every(({seaWalls}) => !seaWalls) : !own.seaWalls) {
		return null;
	}

	const size = {...DefaultSeaWalls, ...sizes};
	const looks = new SeaWallFacing(coast, shores, scale, {...DefaultFacing, ...facing});
	const ways = getWays(polylines, scale);
	const builder = new WallBuilder(scale);

	const inset = (size.top / 2 + size.high * size.batter) + Bank;
	const extensions = extend && coast ? extendSeaWalls(shores, coast, looks, scale, inset, extend === true ? {} : extend)
		.map((line): SeaWallOnTile => ({id: 0, line, height: size.high, corner: [0, 0]})) : [];

	for (const {id, line: mapped, height: said} of [...(own.seaWalls ?? []), ...extensions]) {
		const height = said > 0 ? said : undefined;
		const line = mapped.filter(([x, z], i) => i === 0 || Math.hypot(x - mapped[i - 1][0], z - mapped[i - 1][1]) > 0.01);

		if (line.length < 2) {
			continue;
		}

		const starts = line.reduce<number[]>((all, [x, z], i) =>
			[...all, i === 0 ? 0 : all[i - 1] + Math.hypot(x - line[i - 1][0], z - line[i - 1][1])], []);
		const length = starts[starts.length - 1];
		const marks = line.slice(1).flatMap((b, i) => getMarks(line[i], b).map(t => starts[i] + (starts[i + 1] - starts[i]) * t));
		const place = (at: number): {x: number; z: number; side: Point} => getPlace(line, starts, at);
		// Known at the marks, and a slope from one to the next
		const heights = new Map(marks.map(at => {
			const {x, z} = place(at);

			return [at, height ?? (looks.getShare(id, [x, z]) >= 0.5 ? size.high : size.low)];
		}));
		const getHeight = (at: number): number => {
			const after = marks.findIndex(mark => mark >= at);

			if (marks.length === 0) {
				const {x, z} = place(length / 2);

				return height ?? (looks.getShare(id, [x, z]) >= 0.5 ? size.high : size.low);
			}

			if (after <= 0) {
				return heights.get(after === 0 ? marks[0] : marks[marks.length - 1]);
			}

			const [from, to] = [marks[after - 1], marks[after]];

			return heights.get(from) + (heights.get(to) - heights.get(from)) * (at - from) / (to - from || 1);
		};
		const gaps = getGaps(line, starts, ways, size.room * scale);
		const pieces = [...gaps, <[number, number]>[length, length]]
			.map(([to], i): [number, number] => [i === 0 ? 0 : gaps[i - 1][1], Math.min(to, length)])
			.filter(([from, to]) => to - from > LeastPiece * scale);

		for (const [from, to] of pieces) {
			const stops = [...new Set([from, ...starts, ...marks, ...getEdges(line, starts), to])]
				.filter(at => at >= from && at <= to).sort((a, b) => a - b)
				.filter((at, i, all) => i === 0 || at - all[i - 1] > 0.02 || at === to);

			builder.add(stops.map((at): Station => {
				const {x, z, side} = place(at);
				const tall = getHeight(at);
				const most = (size.top / 2 + tall * size.batter) * scale;
				const least = size.top / 2 * scale;

				return {at, x, z, side, height: tall, foot: [
					getFoot(coast, ways, x, z, side, least, most, scale), getFoot(coast, ways, x, z, [-side[0], -side[1]], least, most, scale)
				]};
			}), size.top / 2 * scale);
		}
	}

	return builder.build(getMaterialNumber(<GroundMaterialNumbers>materialNumbers, 'sea_wall'));
}

/** Where along the line, and which way is left. In a corner that is halfway between both, and longer */
function getPlace(line: Point[], starts: number[], at: number): {x: number; z: number; side: Point} {
	let i = 1;

	while (i < line.length - 1 && starts[i] < at - 1e-6) {
		i++;
	}

	const getNormal = (k: number): Point => {
		const [[ax, az], [bx, bz]] = [line[k - 1], line[k]];
		const length = Math.hypot(bx - ax, bz - az);

		return [-(bz - az) / length, (bx - ax) / length];
	};
	const t = (at - starts[i - 1]) / (starts[i] - starts[i - 1]);
	const [[ax, az], [bx, bz]] = [line[i - 1], line[i]];
	const normal = getNormal(i);
	const corner = Math.abs(at - starts[i]) < 1e-6 && i < line.length - 1 ? i : 0;

	if (corner > 0) {
		const next = getNormal(corner + 1);
		const [x, z] = [normal[0] + next[0], normal[1] + next[1]];
		const square = x * x + z * z;
		// twice as long at most, in a sharp corner
		const long = square < 1e-6 ? 0 : Math.min(2 / square, 2 / Math.sqrt(square));

		return {x: bx, z: bz, side: long === 0 ? normal : [x * long, z * long]};
	}

	return {x: ax + (bx - ax) * t, z: az + (bz - az) * t, side: normal};
}

/** Where the line leaves the tile */
function getEdges(line: Point[], starts: number[]): number[] {
	return line.slice(1).flatMap(([bx, bz], i) => {
		const [ax, az] = line[i];

		return [[ax, bx], [az, bz]].flatMap(([a, b]) => [0, TileSize]
			.filter(edge => (a - edge) * (b - edge) < 0)
			.map(edge => starts[i] + (starts[i + 1] - starts[i]) * (edge - a) / (b - a)));
	});
}

/** How far out the foot goes: not over the edge of a quay, and not onto a way beside the wall */
function getFoot(
	coast: Coast | null, ways: Way[], x: number, z: number, [dx, dz]: Point, least: number, most: number, scale: number
): number {
	let foot = most;

	if (coast && !coast.isWater(x, z)) {
		for (let out = least; out < most + Ledge * scale; out += 0.1 * scale) {
			if (coast.isWater(x + dx * out, z + dz * out)) {
				foot = out - Ledge * scale;
				break;
			}
		}
	}

	for (const {points, half} of ways) {
		for (let i = 1; i < points.length; i++) {
			const [[ax, az], [bx, bz]] = [points[i - 1], points[i]];
			const [wx, wz] = [bx - ax, bz - az];
			const t = Math.max(0, Math.min(1, ((x - ax) * wx + (z - az) * wz) / (wx * wx + wz * wz || 1)));
			const [toX, toZ] = [ax + wx * t - x, az + wz * t - z];

			if (toX * dx + toZ * dz > 0) {
				foot = Math.min(foot, Math.hypot(toX, toZ) - half);
			}
		}
	}

	return Math.max(least, foot);
}

class WallBuilder {
	private readonly position: number[] = [];
	private readonly normal: number[] = [];
	private readonly uv: number[] = [];
	private readonly faces: number[] = [];
	private readonly box: AABB3D = new AABB3D();

	public constructor(private readonly scale: number) {
	}

	/** @param top half the width up there. Map units */
	public add(stations: Station[], top: number): void {
		const isOwn = (i: number): boolean => {
			const [x, z] = [(stations[i - 1].x + stations[i].x) / 2, (stations[i - 1].z + stations[i].z) / 2];

			return x >= 0 && x < TileSize && z >= 0 && z < TileSize;
		};

		for (let i = 1; i < stations.length; i++) {
			if (!isOwn(i)) {
				continue;
			}

			const [a, b] = [stations[i - 1], stations[i]];

			this.addSide(a, b, top, 0);
			this.addSide(b, a, top, 1);

			const [a0, a1, b0, b1] = [this.at(a, top, 0), this.at(a, top, 1), this.at(b, top, 0), this.at(b, top, 1)];
			const [u0, u1, across] = [a.at / this.scale / PictureWidth, b.at / this.scale / PictureWidth, 2 * top / this.scale / PictureHeight];

			this.addQuad([a0, b0, a1, b1], [[u0, 0], [u1, 0], [u0, across], [u1, across]]);

			// The ends of the map's line and of a gap. At the edge of the tile the next one goes on
			if (i === 1) {
				this.addEnd(a, top, false);
			}

			if (i === stations.length - 1) {
				this.addEnd(b, top, true);
			}
		}
	}

	private at({x, z, side, height}: Station, out: number, k: 0 | 1): [number, number, number] {
		const way = k === 0 ? out : -out;

		return [x + side[0] * way, height * this.scale, z + side[1] * way];
	}

	private getBase(station: Station, top: number, k: 0 | 1): [number, number, number] {
		const out = station.foot[k] + (station.foot[k] - top) / station.height * Below;
		const [x, , z] = this.at(station, out, k);

		return [x, -Below * this.scale, z];
	}

	/** Left of the way from a to b, seen from b's side when k is 1 */
	private addSide(a: Station, b: Station, top: number, k: 0 | 1): void {
		const [u0, u1] = [a.at / this.scale / PictureWidth, b.at / this.scale / PictureWidth];
		const low = -Below / PictureHeight;

		this.addQuad(
			[this.getBase(a, top, k), this.getBase(b, top, k), this.at(a, top, k), this.at(b, top, k)],
			[[u0, low], [u1, low], [u0, a.height / PictureHeight], [u1, b.height / PictureHeight]]
		);

		const [p, q] = [this.at(a, a.foot[k], k), this.at(b, b.foot[k], k)];

		this.faces.push(p[0], p[2], q[0], q[2], a.height * this.scale, b.height * this.scale);
	}

	private addEnd(station: Station, top: number, isLast: boolean): void {
		const [k, other]: [0 | 1, 0 | 1] = isLast ? [1, 0] : [0, 1];
		const corners = [this.getBase(station, top, other), this.getBase(station, top, k), this.at(station, top, other), this.at(station, top, k)];
		const wide = (i: number): number => (i % 2 === 0 ? -1 : 1) * (i < 2 ? station.foot[i % 2 === 0 ? other : k] : top) / this.scale / PictureWidth;

		this.addQuad(corners, [0, 1, 2, 3].map(i => [wide(i), (i < 2 ? -Below : station.height) / PictureHeight]));

		const [p, q] = [this.at(station, station.foot[0], 0), this.at(station, station.foot[1], 1)];

		this.faces.push(p[0], p[2], q[0], q[2], station.height * this.scale, station.height * this.scale);
	}

	/** Two below, two above them; seen from outside the first is on the right */
	private addQuad([a, b, c, d]: [number, number, number][], [ua, ub, uc, ud]: number[][]): void {
		const [p, q] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]];
		const normal = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
		const length = Math.hypot(...normal) || 1;

		for (const [[x, y, z], [u, v]] of [[a, ua], [b, ub], [c, uc], [b, ub], [d, ud], [c, uc]]) {
			this.position.push(x, y, z);
			this.normal.push(...normal.map(n => n / length));
			this.uv.push(u, v);
			this.box.includePoint(new Vec3(x, y, z));
		}
	}

	public build(texture: number): SeaWalls | null {
		return this.position.length === 0 ? null : {
			walls: {
				type: 'hugging',
				boundingBox: this.box,
				positionBuffer: new Float32Array(this.position),
				normalBuffer: new Float32Array(this.normal),
				uvBuffer: new Float32Array(this.uv),
				textureIdBuffer: new Uint8Array(this.position.length / 3).fill(texture)
			},
			faces: new Float32Array(this.faces)
		};
	}
}
