import earcut from 'earcut';
import {Clipper, ClipperOffset, ClipType, EndType, JoinType, Paths, PolyFillType, PolyType} from 'clipper-lib';
import AABB3D from '../../math/AABB3D.ts';
import Vec2 from '../../math/Vec2.ts';
import Vec3 from '../../math/Vec3.ts';
import VectorPolyline from '../../vector/features/VectorPolyline.ts';
import {appendArrayInPlace} from '../arrays.ts';
import {projectGeometryOnTerrain, projectLineOnTerrain} from '../builders/utils.ts';
import type Tile3DHuggingGeometry from '../features/Tile3DHuggingGeometry.ts';
import type Tile3DProjectedGeometry from '../features/Tile3DProjectedGeometry.ts';
import {ZIndexMap} from '../features/Tile3DProjectedGeometry.ts';
import GeometryGroundProjector from '../builders/GeometryGroundProjector.ts';
import {TileCells} from '../../earthworks/grid.ts';
import RoadBuilder, {RoadSide} from '../builders/RoadBuilder.ts';
import {Area, getDisc, getPieces, getRings, grow, unite} from '../taiwan/polygons.ts';
import {TileSize} from '../tileGrid.ts';
import {isDitchGround} from '../handlers/DitchHandler.ts';
import type WaterFlow from './flow.ts';
import {getShoreNumber, ShoreMaterialNumbers} from './materials.ts';

// A ditch as a trench (tin-apocalypse#1156). The squares of the land are wider than a ditch, so the land keeps its height and gets an
// opening instead: walls and a bed below it, a rim around it. All ditches of a tile are one outline, made by Clipper (Boost licence),
// which mitres the bends and joins what meets. Heights count from the land, as those of a fence. Meters

type Point = [number, number];
type Box = [x0: number, z0: number, x1: number, z1: number];

export interface DitchSizes {
	/** From the land to the bed */
	depth: number;
	/** Of the water on the bed */
	waterDepth: number;
	/** The rim on either side, and how far it stands out of the land */
	rim: number;
	lip: number;
	/** Land beside other water that belongs to its bank: a ditch ends before it */
	bank: number;
	/** How far the foot of a wall stands in from its top: 0 for one that is upright */
	batter: number;
	/** Of the mouth of the pipe where it ends. 0 for none */
	pipe: number;
	/** The sides and the bed: a mark in the V for whoever draws them, see `EarthMark` */
	look: 'concrete' | 'earth';
	/** The water stands as high as `levels` of `digDitches` says, where that is given */
	hasLevel: boolean;
}

/** Where the water stands at a height of its own (#214, `waterLevels.ts`), in place of a depth below the land. Map units in, meters out */
export interface DitchSurface {
	/** Of the water; null where nothing is known */
	getLevel(x: number, z: number): number | null;
	/** Of the land as it is drawn there */
	getGround(x: number, z: number): number;
}

/** The water never stands nearer to the top than this: a road beside it may lie lower than the land the heights come from */
const LeastDrop = 0.3;

export const DefaultSizes: DitchSizes = {depth: 0.75, waterDepth: 0.12, rim: 0.3, lip: 0.04, bank: 1.6, batter: 0, pipe: 0.24, look: 'concrete', hasLevel: false};
/** The V of the water in a trench, where that of a flat ditch is `DitchFlag` */
export const TrenchFlag = 3;
/** V of the concrete of a trench is this, less its depth below the land in pictures. Below 0, so it is no `StripeMark` */
export const TrenchMark = -64;
/** In the place of it where the sides are of earth */
export const EarthMark = -192;
/** One picture of concrete is so wide, as on a quay */
const PictureSize = 4;
/** Where a ditch ends it goes on in a pipe: how far its mouth is above the bed and before the wall */
const PipeAbove = 0.06;
const PipeBefore = 0.015;
/** Added to the depth in the V of the mouth: nothing is so deep, so it is black */
export const PipeDepth = 128;
/** What is left of a ditch between two banks has to be so long, or it stays flat */
const Shortest = 1.5;
/** The outside of the rim goes so far into the land, which is not level between its corners */
const Foot = 0.12;
/** The land ends below the middle of the rim: both may be a little off */
const UnderRim = 0.5;
/** Of a way the map gives no width. Meters */
const UsualWay = 3;
/** The feet of its two walls never meet: this share of half its width, at most */
const MostBatter = 0.7;
/** Ends that meet are one ditch */
const SamePlace = 0.05;
/** A ditch that leaves the tile has no end there: it goes on so far */
const Beyond = 3;

/** Lines whose ends meet, one after the other: the bend between them is a bend like any other */
export function joinLines(lines: Point[][]): Point[][] {
	const isSame = (a: Point, b: Point): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < SamePlace;
	const rest = lines
		.map(line => line.filter((p, i) => i === 0 || !isSame(p, line[i - 1])))
		.filter(line => line.length > 1);
	const joined: Point[][] = [];

	while (rest.length > 0) {
		let line = rest.shift();

		// Once along it, once the other way round
		for (let turn = 0; turn < 2; turn++) {
			for (;;) {
				const end = line[line.length - 1];
				const next = isSame(end, line[0]) ? [] : rest.filter(other => isSame(other[0], end) || isSame(other[other.length - 1], end));

				// Where three meet the first one ends
				if (next.length !== 1) {
					break;
				}

				rest.splice(rest.indexOf(next[0]), 1);
				line = [...line, ...(isSame(next[0][0], end) ? next[0] : [...next[0]].reverse()).slice(1)];
			}

			line = [...line].reverse();
		}

		joined.push(line);
	}

	return joined;
}

/** @param size of the tile */
function leaveTile(line: Point[], size: number): Point[] {
	const isOut = ([x, z]: Point): boolean => Math.min(x, z, size - x, size - z) < SamePlace;
	const extend = (from: Point, end: Point): Point[] => {
		const length = Math.hypot(end[0] - from[0], end[1] - from[1]);

		return isOut(end) ? [[end[0] + (end[0] - from[0]) / length * Beyond, end[1] + (end[1] - from[1]) / length * Beyond]] : [];
	};

	return [...extend(line[1], line[0]), ...line, ...extend(line[line.length - 2], line[line.length - 1])];
}

/** The part of a line that keeps clear of other water it runs into. Null where nothing is left */
function keepOffWater(line: Point[], waters: {points: Point[]; reach: number}[]): Point[] | null {
	const isIn = ([x, z]: Point): boolean => waters.some(({points, reach}) => points.some((b, i) => {
		const a = points[Math.max(0, i - 1)];
		const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
		const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));

		return Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) < reach;
	}));
	// Nothing is left of one that runs in the water from end to end (tin-apocalypse#1234)
	const trim = (points: Point[]): Point[] => {
		if (points.length === 0 || !isIn(points[0])) {
			return points;
		}

		for (let i = 1; i < points.length; i++) {
			const [a, b] = [points[i - 1], points[i]];
			const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1);

			for (let k = 1; k <= steps; k++) {
				const at: Point = [a[0] + (b[0] - a[0]) * k / steps, a[1] + (b[1] - a[1]) * k / steps];

				if (!isIn(at)) {
					return k === steps ? points.slice(i) : [at, ...points.slice(i)];
				}
			}
		}

		return [];
	};
	const kept = trim(trim(line).reverse()).reverse();
	const length = kept.reduce((sum, p, i) => i === 0 ? 0 : sum + Math.hypot(p[0] - kept[i - 1][0], p[1] - kept[i - 1][1]), 0);

	return length < Shortest ? null : kept;
}

/** What a ditch between two ways has to have left of its width, or it is not open there. Meters */
const LeastOpen = 0.5;

/**
 * The land the ways over some lines take, and `rim` more on either side, in meters: there a ditch goes on in a pipe, or under a bridge. Only of those
 * that come near one of the lines
 */
export function getCovered(lines: {points: Point[]; half: number}[], covers: VectorPolyline[], rim: number, scale: number): Area {
	const getBox = (points: Point[], margin: number): Box => [0, 1].flatMap(k => Math.min(...points.map(p => p[k])) - margin)
		.concat([0, 1].map(k => Math.max(...points.map(p => p[k])) + margin)) as Box;
	const boxes = lines.flatMap(({points, half}) => points.slice(1).map((b, i) => getBox([points[i], b], half + rim)));

	return unite(...covers.flatMap(({nodes, descriptor}) => {
		const half = (descriptor.width || UsualWay) / 2 + rim;
		const points = nodes.map(({x, y}): Point => [x / scale, y / scale]);

		return points.slice(1).some((b, i) => {
			const box = getBox([points[i], b], half);

			return boxes.some(other => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]);
		}) ? [getTrough(points, half)] : [];
	}));
}

/** What is left of a ditch beside the ways, without slivers */
export function leaveOut(inside: Area, covered: Area): Area {
	const left = covered.length > 0 ? cut(inside, covered) : inside;

	return covered.length > 0 && left.length > 0 ? grow(grow(left, -LeastOpen / 2, false), LeastOpen / 2, false) : left;
}

export function getTrough(line: Point[], half: number): Area {
	const offset = new ClipperOffset(3);
	const result = new Paths();

	offset.AddPath(line.map(([x, z]) => ({X: Math.round(x * 1000), Y: Math.round(z * 1000)})), JoinType.jtMiter, EndType.etOpenButt);
	offset.Execute(result, half * 1000);

	return result;
}

/** The ditches of one tile. Null without any */
export default class Trench {
	private readonly lines: {points: Point[]; half: number}[];
	/** Between the walls, and with half of the rim: what the land has to leave out. In meters */
	private readonly inside: Area;
	private readonly opening: Area;
	private triangles: Float32Array = null;
	private readonly mark: number;
	/** By ways */
	private readonly covered: Area;

	/** @param scale map units in a meter @param others streams and rivers that are no ditches @param larger ditches it ends at, and how far from their middle @param covers ways that lie over it @param surface how high the water stands; null: as deep below the land as `sizes` says */
	public constructor(
		ditches: VectorPolyline[], private readonly scale: number, private readonly flow: WaterFlow | null,
		private readonly materialNumbers: Pick<ShoreMaterialNumbers, 'shore' | 'concrete'>, private readonly sizes: DitchSizes,
		others: VectorPolyline[] = [], larger: {line: VectorPolyline; reach: number}[] = [], covers: VectorPolyline[] = [],
		private readonly surface: DitchSurface | null = null
	) {
		this.mark = sizes.look === 'earth' ? EarthMark : TrenchMark;

		getShoreNumber(materialNumbers, 'shore');
		getShoreNumber(materialNumbers, 'concrete');

		const byWidth = new Map<number, Point[][]>();

		for (const {nodes, descriptor} of ditches) {
			const points = nodes.map(({x, y}): Point => [x / scale, y / scale]);

			byWidth.set(descriptor.width, [...(byWidth.get(descriptor.width) ?? []), points]);
		}

		const waters = [...others.map(line => ({line, reach: line.descriptor.width / 2 + sizes.bank})), ...larger].map(({line: {nodes}, reach}) => ({
			points: nodes.map(({x, y}): Point => [x / scale, y / scale]), reach
		}));

		this.lines = [...byWidth].flatMap(([width, lines]) => joinLines(lines)
			.map(points => keepOffWater(points, waters))
			.filter(points => points !== null)
			.map(points => ({points: leaveTile(points, TileSize / scale), half: width / 2})));
		this.covered = covers.length > 0 && this.lines.length > 0 ? getCovered(this.lines, covers, sizes.rim, scale) : [];
		this.inside = leaveOut(unite(
			...this.lines.map(({points, half}) => getTrough(points, half)),
			// Where one ends at another the corner between them is filled
			...this.lines.flatMap(line => [line.points[0], line.points[line.points.length - 1]]
				.filter(end => this.isAtOther(line, end))
				.map(end => getDisc(end, line.half)))
		), this.covered);
		this.opening = this.inside.length > 0 ? grow(this.inside, sizes.rim * UnderRim, false) : [];
	}

	/** Meters from the land down to the water, at a place in map units */
	private getDrop(x: number, z: number): number {
		const {depth, waterDepth} = this.sizes;
		const level = this.surface?.getLevel(x, z) ?? null;

		return level === null ? depth - waterDepth : Math.max(LeastDrop, this.surface.getGround(x, z) - level);
	}

	/** Meters from the land down to the bed */
	private readonly getDepth = (x: number, z: number): number => this.surface ? this.getDrop(x, z) + this.sizes.waterDepth : this.sizes.depth;

	/** Walls, bed and rim. Null where no ditch is on the tile */
	public getConcrete(): Tile3DHuggingGeometry | null {
		const {rim, lip} = this.sizes;
		const toBed = (x: number, z: number): number => -this.getDepth(x, z);
		const position: number[] = [];
		const normal: number[] = [];
		const uv: number[] = [];

		if (this.inside.length === 0) {
			return null;
		}

		// Of the outside only the part around the rim: where two ditches run side by side their rims are one
		const outside = grow(this.inside, rim, false);

		const isUpright = this.sizes.batter <= 0;

		if (isUpright) {
			this.addLevel(this.inside, toBed, position, normal, uv);
		}

		this.addLevel(cut(outside, this.inside), () => lip, position, normal, uv);

		if (isUpright) {
			this.addWalls(this.inside, toBed, lip, false, position, normal, uv);
		} else {
			this.addSlopes(position, normal, uv);
		}

		this.addWalls(outside, () => -Foot, lip, true, position, normal, uv);
		this.addPipes(position, normal, uv);

		if (position.length === 0) {
			return null;
		}

		return {
			type: 'hugging',
			boundingBox: getBox(position),
			positionBuffer: new Float32Array(position),
			normalBuffer: new Float32Array(normal),
			uvBuffer: new Float32Array(uv),
			textureIdBuffer: new Uint8Array(position.length / 3).fill(this.materialNumbers.concrete),
			// In the distance nobody looks into it: the flat strip of `DitchHandler` is all there is
			far: {positionBuffer: new Float32Array(), normalBuffer: new Float32Array(), uvBuffer: new Float32Array(), textureIdBuffer: new Uint8Array()}
		};
	}

	/** U is the distance to the wall, V is `TrenchFlag` */
	public getWater(): Tile3DProjectedGeometry | null {
		const {depth, waterDepth, batter} = this.sizes;
		const position: number[] = [];
		const uv: number[] = [];

		for (const {points, half: top} of this.lines) {
			const half = top - Math.min(batter, top * MostBatter) * (1 - waterDepth / depth);

			for (const side of [RoadSide.Left, RoadSide.Right]) {
				const strip = RoadBuilder.build({
					vertices: points.map(([x, z]) => new Vec2(x * this.scale, z * this.scale)), width: half * 2 * this.scale, uvFollowRoad: true, side,
					uvMinX: 0, uvMaxX: 1
				});
				// U runs from one wall to the other
				const distances = strip.uv.map((value, i) => i % 2 ? TrenchFlag : (0.5 - Math.abs(value - 0.5)) * 2 * half);
				const projected = projectGeometryOnTerrain({position: strip.position, uv: distances, height: (waterDepth - depth) * this.scale});

				if (this.surface) {
					for (let i = 0; i < projected.position.length; i += 3) {
						projected.position[i + 1] = -this.getDrop(projected.position[i], projected.position[i + 2]) * this.scale;
					}
				}

				appendArrayInPlace(position, projected.position);
				appendArrayInPlace(uv, projected.uv);
			}
		}

		if (position.length === 0) {
			return null;
		}

		const count = position.length / 3;
		const positionBuffer = new Float32Array(position);

		return {
			type: 'projected',
			zIndex: ZIndexMap.Waterway,
			boundingBox: getBox(position),
			positionBuffer,
			normalBuffer: new Float32Array(count * 3).map((_, i) => i % 3 === 1 ? 1 : 0),
			uvBuffer: new Float32Array(uv),
			textureIdBuffer: new Uint8Array(count).fill(this.materialNumbers.shore),
			...(this.flow && {flowBuffer: this.flow.getBuffer(positionBuffer)}),
			far: {
				positionBuffer: new Float32Array(), normalBuffer: new Float32Array(), uvBuffer: new Float32Array(), textureIdBuffer: new Uint8Array(),
				...(this.flow && {flowBuffer: new Int8Array()})
			}
		};
	}

	/** Triangles x, z of what the land has to leave out, in map units */
	public getOpening(): Float32Array {
		return this.triangles ??= this.surface ? this.getSmallTriangles() : new Float32Array(getTriangles(this.opening).map(value => value * this.scale));
	}

	/** No larger than a cell of the land, or the bed below one would not be flat */
	private getSmallTriangles(): Float32Array {
		const corners = getTriangles(this.opening).map(value => value * this.scale);
		const small: number[] = [];

		for (let i = 0; i < corners.length; i += 6) {
			const {position} = GeometryGroundProjector.project({
				triangle: [0, 2, 4].map((k): Point => [corners[i + k], corners[i + k + 1]]), attributes: {}, tileSize: TileSize, segmentCount: TileCells
			});

			for (let k = 0; k < position.length; k += 3) {
				small.push(position[k], position[k + 2]);
			}
		}

		return new Float32Array(small);
	}

	/** See `cutGround` below: of this one alone */
	public cutGround<T extends Tile3DProjectedGeometry>(projected: T[]): T[] {
		return cutGround(projected, [this], this.scale, this.materialNumbers);
	}

	/** Around everything it cuts, map units */
	public getBoxes(): Box[] {
		return this.lines.flatMap(({points, half}) => points.slice(1).map((b, i): Box => {
			const a = points[i];
			const margin = half * 2 + this.sizes.rim;

			return [
				(Math.min(a[0], b[0]) - margin) * this.scale, (Math.min(a[1], b[1]) - margin) * this.scale,
				(Math.max(a[0], b[0]) + margin) * this.scale, (Math.max(a[1], b[1]) + margin) * this.scale
			];
		}));
	}

	/** With the rim, and the opening. In meters */
	public getOutline(): {outside: Area; opening: Area} {
		return {outside: this.inside.length > 0 ? grow(this.inside, this.sizes.rim + 0.02, false) : [], opening: this.opening};
	}

	/** How deep the bed is below each triangle of `getOpening` */
	public getDepths(): Float32Array {
		const opening = this.getOpening();

		return new Float32Array(opening.length / 6).map((_, i) => {
			const [ax, az, bx, bz, cx, cz] = opening.subarray(i * 6, i * 6 + 6);

			return this.getDepth((ax + bx + cx) / 3, (az + bz + cz) / 3);
		});
	}

	/** Height of the bed at each corner of `getOpening`, in meters as the land's; NaN where it is as deep as `getDepths` says */
	public getBeds(): Float32Array {
		const opening = this.getOpening();

		return new Float32Array(opening.length / 2).map((_, i) => {
			const [x, z] = [opening[i * 2], opening[i * 2 + 1]];

			return this.surface ? this.surface.getGround(x, z) - this.getDepth(x, z) : NaN;
		});
	}

	/** Sides that lean, and the bed between their feet */
	private addSlopes(position: number[], normal: number[], uv: number[]): void {
		const {depth, lip, batter} = this.sizes;
		const most = Math.min(batter, ...this.lines.map(({half}) => half * MostBatter));
		const feet: Area = [];

		for (const closed of getRings(this.inside)) {
			const ring = closed.slice(0, -1);
			// From each corner to the foot below it, in the middle of the bend
			const moved = ring.map((b, i): Point => {
				const a = ring[(i + ring.length - 1) % ring.length], c = ring[(i + 1) % ring.length];
				const sides = [[a, b], [b, c]].map(([p, q]): Point => {
					const length = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;

					return [-(q[1] - p[1]) / length, (q[0] - p[0]) / length];
				});
				const [x, z] = [sides[0][0] + sides[1][0], sides[0][1] + sides[1][1]];
				// A sharp corner does not run off
				const factor = most / Math.max(0.5, (x * x + z * z) / 2);

				return [b[0] + x * factor, b[1] + z * factor];
			});

			feet.push(moved.map(([x, z]) => ({X: Math.round(x * 1000), Y: Math.round(z * 1000)})));

			for (let i = 0; i < ring.length; i++) {
				const k = (i + 1) % ring.length;
				const [a, b, footA, footB] = [ring[i], ring[k], moved[i], moved[k]];
				const length = Math.hypot(b[0] - a[0], b[1] - a[1]);

				if (length < 1e-4) {
					continue;
				}

				const steep = Math.hypot(most, depth + lip);
				const [nx, ny, nz] = [-(b[1] - a[1]) / length * (depth + lip) / steep, most / steep, (b[0] - a[0]) / length * (depth + lip) / steep];

				for (const {vertices} of projectLineOnTerrain([a, b].map(([x, z]) => new Vec2(x * this.scale, z * this.scale)))) {
					for (let n = 1; n < vertices.length; n++) {
						const corners = [vertices[n - 1], vertices[n]].map(({x, y}) => {
							const t = Math.hypot(x / this.scale - a[0], y / this.scale - a[1]) / length;

							return {t, x, z: y, footX: (footA[0] + (footB[0] - footA[0]) * t) * this.scale + x - (a[0] + (b[0] - a[0]) * t) * this.scale,
								footZ: (footA[1] + (footB[1] - footA[1]) * t) * this.scale + y - (a[1] + (b[1] - a[1]) * t) * this.scale};
						});
						const [p, q] = corners;
						const add = ({t, x, z, footX, footZ}: typeof p, isFoot: boolean): void => {
							const height = isFoot ? -this.getDepth(footX, footZ) : lip;

							position.push(isFoot ? footX : x, height * this.scale, isFoot ? footZ : z);
							normal.push(nx, ny, nz);
							uv.push(t * length / PictureSize, this.toV(height));
						};

						add(p, true); add(q, true); add(p, false);
						add(q, true); add(q, false); add(p, false);
					}
				}
			}
		}

		this.addLevel(feet, (x, z) => -this.getDepth(x, z), position, normal, uv);
	}

	/** getHeight: from the land, for a place in map units */
	private addLevel(area: Area, getHeight: (x: number, z: number) => number, position: number[], normal: number[], uv: number[]): void {
		const flat = getTriangles(area).map(value => value * this.scale);
		const corners: number[] = [];

		for (let i = 0; i < flat.length; i += 2) {
			corners.push(flat[i], 0, flat[i + 1]);
		}

		const projected = projectGeometryOnTerrain({position: corners, uv: new Array(flat.length).fill(0)});

		for (let i = 0; i < projected.position.length; i += 3) {
			const [x, z] = [projected.position[i], projected.position[i + 2]];
			const height = getHeight(x, z);

			position.push(x, height * this.scale, z);
			normal.push(0, 1, 0);
			uv.push(x / this.scale / PictureSize, this.toV(height));
		}
	}

	/** The mouth of a pipe in the wall at each end, but where one ditch ends in another */
	private addPipes(position: number[], normal: number[], uv: number[]): void {
		if (this.sizes.pipe <= 0) {
			return;
		}

		for (const line of this.lines) {
			for (const [end, before] of [[line.points[0], line.points[1]], [line.points[line.points.length - 1], line.points[line.points.length - 2]]]) {
				const [x, z] = end.map(value => value * this.scale);

				if (this.isAtOther(line, end) || Math.min(x, z, TileSize - x, TileSize - z) < 0 || isInArea(this.covered, end)) {
					continue;
				}

				const length = Math.hypot(before[0] - end[0], before[1] - end[1]);
				const [nx, nz] = [(before[0] - end[0]) / length, (before[1] - end[1]) / length];
				const radius = Math.min(this.sizes.pipe, line.half * 0.7);
				const middle = PipeAbove + radius - this.getDepth(x, z);
				const add = (across: number, up: number): void => {
					position.push(
						(end[0] + nx * PipeBefore - nz * across) * this.scale, (middle + up) * this.scale, (end[1] + nz * PipeBefore + nx * across) * this.scale
					);
					normal.push(nx, 0, nz);
					uv.push(across / PictureSize, this.toV(middle + up - PipeDepth));
				};

				for (let i = 0; i < 12; i++) {
					const [from, to] = [i, i + 1].map(k => k * Math.PI / 6);

					add(0, 0);
					add(Math.cos(from) * radius, Math.sin(from) * radius);
					add(Math.cos(to) * radius, Math.sin(to) * radius);
				}
			}
		}
	}

	private toV(height: number): number {
		return this.mark + height / PictureSize;
	}

	private isAtOther(line: Trench['lines'][number], end: Point): boolean {
		return this.lines.some(other => other !== line && other.points.some((b, i) => {
			const a = other.points[Math.max(0, i - 1)];
			const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
			const t = Math.min(1, Math.max(0, ((end[0] - a[0]) * dx + (end[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));

			return Math.hypot(a[0] + dx * t - end[0], a[1] + dz * t - end[1]) < other.half;
		}));
	}

	/** @param isOutside they look away from the area, else into it */
	private addWalls(area: Area, getBottom: (x: number, z: number) => number, top: number, isOutside: boolean, position: number[], normal: number[], uv: number[]): void {
		for (const ring of getRings(area)) {
			// Clipper turns holes the other way round, so the area is always on the same side
			for (const {vertices, startProgress} of projectLineOnTerrain(ring.map(([x, z]) => new Vec2(x * this.scale, z * this.scale)))) {
				let along = startProgress / this.scale;

				for (let i = 1; i < vertices.length; i++) {
					const [a, b] = [vertices[i - 1], vertices[i]];
					const length = Math.hypot(b.x - a.x, b.y - a.y);

					if (length < 1e-4) {
						continue;
					}

					const way = isOutside ? 1 : -1;
					const [nx, nz] = [(b.y - a.y) / length * way, -(b.x - a.x) / length * way];
					const next = along + length / this.scale;
					const [left, right] = [along / PictureSize, next / PictureSize];

					const [low, lowNext] = [getBottom(a.x, a.y), getBottom(b.x, b.y)];

					position.push(
						a.x, low * this.scale, a.y, b.x, lowNext * this.scale, b.y, a.x, top * this.scale, a.y,
						b.x, lowNext * this.scale, b.y, b.x, top * this.scale, b.y, a.x, top * this.scale, a.y
					);
					uv.push(left, this.toV(low), right, this.toV(lowNext), left, this.toV(top), right, this.toV(lowNext), right, this.toV(top), left, this.toV(top));

					for (let k = 0; k < 6; k++) {
						normal.push(nx, 0, nz);
					}

					along = next;
				}
			}
		}
	}
}

/**
 * Takes the openings out of what lies on the land under the ditches: grass, sand, a yard. What is drawn over it, as a road that crosses, stays, and so does open water.
 * Near by only: in the distance the flat strip covers it. Of the strip itself only what lies along a trench is left, none in the bank of a stream
 */
export function cutGround<T extends Tile3DProjectedGeometry>(
	projected: T[], trenches: Trench[], scale: number, materialNumbers: Pick<ShoreMaterialNumbers, 'shore'>
): T[] {
	const boxes = trenches.flatMap(trench => trench.getBoxes());
	const outlines = trenches.map(trench => trench.getOutline());
	const isNear = (x0: number, z0: number, x1: number, z1: number): boolean =>
		boxes.some(box => x1 > box[0] && x0 < box[2] && z1 > box[1] && z0 < box[3]);
	const join = (areas: Area[]): Area => areas.length === 1 ? areas[0] : unite(...areas);
	const opening = join(outlines.map(one => one.opening));
	const outside = join(outlines.map(one => one.outside));

	const size = TileSize / scale + 1;
	const around: Area = [[[-1, -1], [size, -1], [size, size], [-1, size]].map(([x, z]) => ({X: Math.round(x * 1000), Y: Math.round(z * 1000)}))];
	const beside = outside.length > 0 ? cut(around, outside) : around;

	return projected.map(feature => {
		if (isDitchGround(feature, materialNumbers)) {
			return cutFeature(feature, beside, scale, () => true);
		}

		if (feature.zIndex >= ZIndexMap.Waterway || feature.zIndex <= ZIndexMap.River || !feature.positionBuffer.length ||
			!isNear(feature.boundingBox.min.x, feature.boundingBox.min.z, feature.boundingBox.max.x, feature.boundingBox.max.z)) {
			return feature;
		}

		return cutFeature(feature, opening, scale, isNear);
	});
}

function isInArea(area: Area, [x, z]: Point): boolean {
	const at = {X: Math.round(x * 1000), Y: Math.round(z * 1000)};

	// Holes turn the other way: a place in one is in two of them
	return area.reduce((isIn, path) => Clipper.PointInPolygon(at, path) !== 0 ? !isIn : isIn, false);
}

function getBox(position: number[]): AABB3D {
	const box = new AABB3D();

	for (let i = 0; i < position.length; i += 3) {
		box.includePoint(new Vec3(position[i], position[i + 1], position[i + 2]));
	}

	return box;
}

function cut(area: Area, other: Area): Area {
	const clipper = new Clipper();
	const result = new Paths();

	clipper.AddPaths(area, PolyType.ptSubject, true);
	clipper.AddPaths(other, PolyType.ptClip, true);
	clipper.Execute(ClipType.ctDifference, result, PolyFillType.pftNonZero, PolyFillType.pftNonZero);

	return result;
}

/** x, z of the corners */
function getTriangles(area: Area): number[] {
	return getPieces(area, 0).flatMap(({outer, holes}) => {
		const corners = [...outer, ...holes.flat()];
		const starts = holes.map((_, i) => outer.length + holes.slice(0, i).reduce((sum, hole) => sum + hole.length, 0));

		return earcut(corners.flat(), starts).flatMap(i => corners[i]);
	});
}

function cutFeature<T extends Tile3DProjectedGeometry>(
	feature: T, opening: Area, scale: number, isNear: (x0: number, z0: number, x1: number, z1: number) => boolean
): T {
	const {positionBuffer: p, normalBuffer, uvBuffer, textureIdBuffer, flowBuffer} = feature;
	const [position, normal, uv, ids, flow]: number[][] = [[], [], [], [], []];
	let isCut = false;

	for (let i = 0; i < textureIdBuffer.length; i += 3) {
		const [ax, az, bx, bz, cx, cz] = [p[i * 3], p[i * 3 + 2], p[i * 3 + 3], p[i * 3 + 5], p[i * 3 + 6], p[i * 3 + 8]];
		const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
		let left: number[] = null;

		if (area !== 0 && isNear(Math.min(ax, bx, cx), Math.min(az, bz, cz), Math.max(ax, bx, cx), Math.max(az, bz, cz))) {
			const triangle = [[ax, az], [bx, bz], [cx, cz]].map(([x, z]) => ({X: Math.round(x / scale * 1000), Y: Math.round(z / scale * 1000)}));
			const size = Math.abs(Clipper.Area(triangle));
			const rest = cut([triangle], opening);

			// Untouched ones keep their exact corners
			if (Math.abs(size - Math.abs(rest.reduce((sum, path) => sum + Clipper.Area(path), 0))) > Math.max(2000, size * 1e-3)) {
				left = getTriangles(rest).map(value => value * scale);
				isCut = true;
			}
		}

		if (!left) {
			for (let k = i; k < i + 3; k++) {
				position.push(p[k * 3], p[k * 3 + 1], p[k * 3 + 2]);
				normal.push(normalBuffer[k * 3], normalBuffer[k * 3 + 1], normalBuffer[k * 3 + 2]);
				uv.push(uvBuffer[k * 2], uvBuffer[k * 2 + 1]);
				ids.push(textureIdBuffer[k]);
				flowBuffer && flow.push(...flowBuffer.subarray(k * 4, k * 4 + 4));
			}

			continue;
		}

		for (let k = 0; k < left.length; k += 6) {
			const corners = [[left[k], left[k + 1]], [left[k + 2], left[k + 3]], [left[k + 4], left[k + 5]]];
			const turn = (corners[1][0] - corners[0][0]) * (corners[2][1] - corners[0][1]) - (corners[2][0] - corners[0][0]) * (corners[1][1] - corners[0][1]);

			// Seen from the same side as the triangle they come from
			for (const [x, z] of turn * area < 0 ? corners.reverse() : corners) {
				const b = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area;
				const c = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;
				const at = (values: ArrayLike<number>, numbers: number, n: number): number =>
					values[i * numbers + n] * (1 - b - c) + values[(i + 1) * numbers + n] * b + values[(i + 2) * numbers + n] * c;

				position.push(x, at(p, 3, 1), z);
				normal.push(at(normalBuffer, 3, 0), at(normalBuffer, 3, 1), at(normalBuffer, 3, 2));
				uv.push(at(uvBuffer, 2, 0), at(uvBuffer, 2, 1));
				ids.push(textureIdBuffer[i]);
				flowBuffer && flow.push(...[0, 1, 2, 3].map(n => at(flowBuffer, 4, n)));
			}
		}
	}

	return isCut ? {
		...feature,
		positionBuffer: new Float32Array(position),
		normalBuffer: new Float32Array(normal),
		uvBuffer: new Float32Array(uv),
		textureIdBuffer: new Uint8Array(ids),
		...(flowBuffer && {flowBuffer: new Int8Array(flow)})
	} : feature;
}
