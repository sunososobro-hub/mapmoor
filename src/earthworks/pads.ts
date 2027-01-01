import {CellSize, getCornerWeights, LevelCount, LevelSquares, TileCells} from './grid.ts';

/**
 * The ground under houses on a slope (#120): cut level with the ground at the front, a little beyond the walls too, and behind that up to
 * the hill again. Only ever cut, never filled: on the low side the walls go down to the land. Roads and the shore keep their heights, and no
 * house loses the ground before its door to the one below it. Goes by what is there, never by where it is. Mercator meters in the tile
 */

type Point = [x: number, z: number];

/** A house as the ground knows it */
export interface Pad {
	/** Closed or not */
	outline: Point[];
	/** The walls towards the road: the highest ground along them is the floor. None, and the ground stays as it is */
	front: [a: Point, b: Point][];
	/** From the floor up to the roof. Where a road runs higher than that behind it, the ground beside the walls still ends below the roof */
	walls?: number;
}

/** What keeps its height: roads and paths, as wide as they are */
export interface KeptLine {
	points: Point[];
	halfWidth: number;
	/** So much along both sides belongs to it: a sidewalk, a shoulder. It stays as well, up to the walls that stand on it */
	beside?: number;
}

export interface PadCut {
	/** Corners of the grid of a level, from the south-west corner of the tile */
	cornerX: number;
	cornerZ: number;
	/** How far down. Above 0 */
	depth: number;
	/** Of made ground, above 0 and up to 1 */
	share: number;
}

export interface PadSource {
	pads: Pad[];
	kept: KeptLine[];
	/** The ground before, at a corner of the grid of a level */
	getGround: (cornerX: number, cornerZ: number, level: number) => number;
	/** No house cuts a corner lower than this: the shore has its own heights. -Infinity where there is none */
	getLowest: (cornerX: number, cornerZ: number, level: number) => number;
}

/** Ground that rises less than this under a house is left alone. Meters */
const LeastRise = 0.8;
/** The ground is level for at least so far around the walls */
const Apron = 0.8;
/** Beyond that the cut ends in a face: one meter back for so many up, but not shorter or longer than this */
const FaceSlope = 2.5;
const FaceLength = [4.8, 8];
/** A neighbor this much higher up stands on ground of its own, which is not cut away */
const OtherLevel = 0.6;
/** Roads and paths a little wider than they are: their edges stay too */
const KeptEdge = 0.2;
/** Where there is room the face ends so far before a road: its kerb and what is parked lie there */
const Shoulder = 2.5;
/** Ground beside a wall ends so far below the roof. Meters */
const BelowRoof = 0.3;
/** Between two heights asked for along a wall */
const SampleStep = 2;
/** Places to look for a sidewalk from a corner to the next one */
const WalkSamples = 5;
/** As far as nothing at all */
const FarOff = 1000;
/** So little is not worth a finer grid */
const LeastCut = 0.02;

interface Box {
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
}

interface House extends Box {
	ring: Point[];
	front: [Point, Point][];
	/** All walls, and those that are not its front */
	sides: [Point, Point][];
	others: [Point, Point][];
	/** Height of the floor; where no road is near the highest ground along the walls */
	floor: number;
	/** How far the ground rises above that under it */
	rise: number;
	walls: number;
}

const getBox = (points: Point[]): Box => {
	const box = {minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity};

	for (const [x, z] of points) {
		box.minX = Math.min(box.minX, x);
		box.maxX = Math.max(box.maxX, x);
		box.minZ = Math.min(box.minZ, z);
		box.maxZ = Math.max(box.maxZ, z);
	}

	return box;
};

/** Asked some hundred thousand times for a tile: no lists, no `hypot` */
const toSegment = (px: number, pz: number, a: Point, b: Point): number => {
	const dx = b[0] - a[0];
	const dz = b[1] - a[1];
	const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / (dx * dx + dz * dz || 1)));
	const x = a[0] + dx * t - px;
	const z = a[1] + dz * t - pz;

	return Math.sqrt(x * x + z * z);
};

const nearestOn = (px: number, pz: number, [ax, az]: Point, [bx, bz]: Point): Point => {
	const [dx, dz] = [bx - ax, bz - az];
	const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));

	return [ax + dx * t, az + dz * t];
};

const toRing = (x: number, z: number, ring: Point[]): number => {
	let nearest = Infinity;

	for (let i = 0, last = ring.length - 1; i < ring.length; last = i++) {
		nearest = Math.min(nearest, toSegment(x, z, ring[last], ring[i]));
	}

	return nearest;
};

/** No further than this from anything in the box */
const toBox = (x: number, z: number, {minX, maxX, minZ, maxZ}: Box): number =>
	Math.max(minX - x, x - maxX, minZ - z, z - maxZ, 0);

const turn = ([ax, az]: Point, [bx, bz]: Point, [cx, cz]: Point): number => (bx - ax) * (cz - az) - (bz - az) * (cx - ax);

/** Between two segments, 0 where they cross */
const between = (a: Point, b: Point, c: Point, d: Point): number => {
	if (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) {
		return 0;
	}

	return Math.min(toSegment(a[0], a[1], c, d), toSegment(b[0], b[1], c, d), toSegment(c[0], c[1], a, b), toSegment(d[0], d[1], a, b));
};

const isInside = (x: number, z: number, ring: Point[]): boolean => {
	let inside = false;

	for (let i = 0, last = ring.length - 1; i < ring.length; last = i++) {
		const a = ring[last];
		const b = ring[i];

		if (a[1] > z !== b[1] > z && x < a[0] + (z - a[1]) / (b[1] - a[1]) * (b[0] - a[0])) {
			inside = !inside;
		}
	}

	return inside;
};

/** The outline of all triangles that touch a corner: on one corner in two it is the end of every diagonal around it */
const getStar = (cornerX: number, cornerZ: number, size: number): Point[] => {
	const [x, z] = [cornerX * size, cornerZ * size];

	return (cornerX + cornerZ & 1) === 0 ?
		[[x - size, z - size], [x + size, z - size], [x + size, z + size], [x - size, z + size]] :
		[[x - size, z], [x, z - size], [x + size, z], [x, z + size]];
};

const starTo = (star: Point[], a: Point, b: Point): number => {
	if (isInside(a[0], a[1], star)) {
		return 0;
	}

	let nearest = Infinity;

	for (let i = 0; i < star.length && nearest > 0; i++) {
		nearest = Math.min(nearest, between(star[i], star[(i + 1) % star.length], a, b));
	}

	return nearest;
};

/** Things with a box, asked which of them are near a place */
class Near<T extends Box> {
	private readonly buckets: Map<number, T[]> = new Map();

	public constructor(items: T[], private readonly reach: number) {
		for (const item of items) {
			for (let x = this.bucket(item.minX - reach); x <= this.bucket(item.maxX + reach); x++) {
				for (let z = this.bucket(item.minZ - reach); z <= this.bucket(item.maxZ + reach); z++) {
					const key = x * 1024 + z;
					const list = this.buckets.get(key);

					if (list) {
						list.push(item);
					} else {
						this.buckets.set(key, [item]);
					}
				}
			}
		}
	}

	private bucket(v: number): number {
		return Math.max(0, Math.min(1023, Math.floor(v / CellSize) + 4));
	}

	/** All that are nearer than `reach`, and some others */
	public at(x: number, z: number): T[] {
		return this.buckets.get(this.bucket(x) * 1024 + this.bucket(z)) ?? [];
	}
}

/** Where nothing is asked: more than a cell beyond the tile */
const isBeyond = ({minX, maxX, minZ, maxZ}: Box, reach: number): boolean =>
	Math.max(maxX, maxZ) < -CellSize - reach && Math.min(maxX, maxZ) < -CellSize - reach || maxX < -CellSize - reach || maxZ < -CellSize - reach ||
	Math.min(minX, minZ) > (TileCells + 1) * CellSize + reach || minX > (TileCells + 1) * CellSize + reach || minZ > (TileCells + 1) * CellSize + reach;

/** For each level of the grid, which corners go down and how far */
export default function getPadCuts(source: PadSource): PadCut[][] {
	const coarsest = CellSize / LevelSquares[LevelCount - 1];
	const reach = coarsest * 1.5 + Math.max(FaceLength[1], coarsest);
	const houses = source.pads.map((pad): House => {
		const {outline, front, walls = Infinity} = pad;
		const [first, last] = [outline[0], outline[outline.length - 1]];
		const ring = outline.length > 1 && first[0] === last[0] && first[1] === last[1] ? outline.slice(0, -1) : outline;

		const sides = ring.map((a, i): [Point, Point] => [a, ring[(i + 1) % ring.length]]);
		const isSame = ([ax, az]: Point, [bx, bz]: Point): boolean => Math.abs(ax - bx) + Math.abs(az - bz) < 1e-6;
		const others = sides.filter(([a, b]) => !front.some(([c, d]) => isSame(a, c) && isSame(b, d) || isSame(a, d) && isSame(b, c)));

		return {ring, front, sides, others, floor: -Infinity, rise: 0, walls, ...getBox(ring)};
	}).filter(house => house.ring.length > 2 && !isBeyond(house, reach));
	const ground = new Map<number, number>();
	const getGround = (cornerX: number, cornerZ: number): number => {
		const key = cornerX * 65536 + cornerZ;
		let height = ground.get(key);

		if (height === undefined) {
			height = source.getGround(cornerX, cornerZ, 0);
			ground.set(key, height);
		}

		return height;
	};

	for (const house of houses) {
		findFloor(house, getGround);
	}

	if (houses.every(({rise}) => rise <= LeastRise)) {
		return LevelSquares.map(() => []);
	}

	const lines = source.kept.flatMap(({points, halfWidth, beside = 0}) => points.slice(1).map((b, i) => {
		const a = points[i];
		const half = halfWidth + KeptEdge;
		const all = half + beside;

		return {a, b, half, beside, minX: Math.min(a[0], b[0]) - all, maxX: Math.max(a[0], b[0]) + all, minZ: Math.min(a[1], b[1]) - all, maxZ: Math.max(a[1], b[1]) + all};
	}));
	const nearLines = new Near(lines, reach);
	const nearHouses = new Near(houses, reach);
	// Kept corners decide how low the floor comes, so the finest grid is first
	const grids = LevelSquares.map((squares, level) => new PadGrid(source, squares, level, nearHouses, nearLines));

	const needy = houses.filter(({rise}) => rise > LeastRise);
	// All of them by what the others were before: the next tile has them in another order
	const floors = needy.map(house => grids[0].settle(house, getGround));

	needy.forEach((house, i) => {
		house.rise += house.floor - floors[i];
		house.floor = floors[i];
	});

	return grids.map(grid => grid.cut(needy));
}

/** The highest ground along the front, and how much higher it is elsewhere under the house */
function findFloor(house: House, getGround: (cornerX: number, cornerZ: number) => number): void {
	const size = CellSize / LevelSquares[0];
	let highest = -Infinity;

	for (let i = 0; i < house.ring.length; i++) {
		for (const at of getSamples(house.ring[i], house.ring[(i + 1) % house.ring.length])) {
			highest = Math.max(highest, interpolate(at, size, getGround));
		}
	}

	for (const [a, b] of house.front) {
		for (const at of getSamples(a, b)) {
			house.floor = Math.max(house.floor, interpolate(at, size, getGround));
		}
	}

	if (house.front.length === 0) {
		house.floor = highest;

		return;
	}

	for (let x = Math.ceil(house.minX / size); x <= house.maxX / size; x++) {
		for (let z = Math.ceil(house.minZ / size); z <= house.maxZ / size; z++) {
			const height = getGround(x, z);

			if (height > highest && isInside(x * size, z * size, house.ring)) {
				highest = height;
			}
		}
	}

	house.rise = highest - house.floor;
}

function getSamples(a: Point, b: Point): Point[] {
	const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / SampleStep));

	return Array.from({length: steps + 1}, (_, k): Point => [a[0] + (b[0] - a[0]) * k / steps, a[1] + (b[1] - a[1]) * k / steps]);
}

const interpolate = ([x, z]: Point, size: number, getGround: (cornerX: number, cornerZ: number) => number): number => {
	const [cornerX, cornerZ] = [Math.floor(x / size), Math.floor(z / size)];

	return getCornerWeights(cornerX, cornerZ, x / size - cornerX, z / size - cornerZ).reduce((sum, weight, i) =>
		weight === 0 ? sum : sum + weight * getGround(cornerX + (i & 1), cornerZ + (i >> 1)), 0);
};

interface KeptPiece extends Box {
	a: Point;
	b: Point;
	half: number;
	beside: number;
}

/** What a corner has to do with the nearest road: as far as its edge, and as that of its sidewalk. Do the triangles around it touch them */
interface RoadAt {
	edge: number;
	isTouched: boolean;
	walk: number;
	isWalkTouched: boolean;
	/** The nearest place on the middle of the road that `walk` is about, and how high that lies once it was asked for */
	nearest: Point | null;
	top?: number;
}

/** One of the grids the ground is drawn on */
class PadGrid {
	private readonly size: number;
	/** To the edge of the nearest road, and whether a corner keeps its height for one: asked for by every house beside it */
	private readonly roads: Map<number, RoadAt> = new Map();

	public constructor(
		private readonly source: PadSource, private readonly squares: number, private readonly level: number,
		private readonly houses: Near<House>, private readonly lines: Near<KeptPiece>
	) {
		this.size = CellSize / squares;
	}

	private getRoad(cornerX: number, cornerZ: number): RoadAt {
		const key = cornerX * 65536 + cornerZ;
		let road = this.roads.get(key);

		if (!road) {
			const [x, z] = [cornerX * this.size, cornerZ * this.size];
			const star = getStar(cornerX, cornerZ, this.size);

			road = {edge: FarOff, isTouched: false, walk: FarOff, isWalkTouched: false, nearest: null};

			for (const line of this.lines.at(x, z)) {
				// From there on it makes no difference
				if (toBox(x, z, line) > Math.max(FaceLength[1] * 2, this.size * Math.SQRT2)) {
					continue;
				}

				const {a, b, half, beside} = line;
				const away = toSegment(x, z, a, b) - half;
				const [edge, walk] = [Math.max(0, away), Math.max(0, away - beside)];

				road.edge = Math.min(road.edge, edge);

				if (walk < road.walk) {
					road.walk = walk;
					road.nearest = nearestOn(x, z, a, b);
				}

				if (walk <= this.size * Math.SQRT2 && !(road.isTouched && road.isWalkTouched)) {
					const nearest = starTo(star, a, b);

					road.isTouched ||= nearest <= half;
					road.isWalkTouched ||= nearest <= half + beside;
				}
			}

			this.roads.set(key, road);
		}

		return road;
	}

	/** Roads have the say. Far away, where the squares are as large as a house, only as far as the house is not nearer */
	private isKept(cornerX: number, cornerZ: number, toHouse: number): boolean {
		const {edge, isTouched} = this.getRoad(cornerX, cornerZ);

		return isTouched && (this.level === 0 || edge === 0 || edge < toHouse);
	}

	/**
	 * Beside a road that is higher than the floor the ground stays level with it as far as a square reaches from its sidewalk, and then goes down
	 * in an even face: along a line, not from one corner that is kept to the next one that is not. 1: nothing in the way of the cut
	 */
	private getFall(house: House, road: RoadAt, height: number): number {
		const length = Math.max(this.size, Math.min(FaceLength[0], house.rise / FaceSlope));
		const left = 1 - (road.walk - this.size * Math.SQRT2) / length;

		if (left <= 0 || !road.nearest || height <= house.floor) {
			return 1;
		}

		road.top ??= interpolate(road.nearest, this.size, (cornerX, cornerZ) => this.source.getGround(cornerX, cornerZ, 0));

		return 1 - Math.max(0, Math.min(height, road.top) - house.floor) / (height - house.floor) * Math.min(1, left);
	}

	/** Is there any sidewalk between the walls and the other ends of the triangles around a corner under the house */
	private holdsWalk(house: House, cornerX: number, cornerZ: number): boolean {
		const {size} = this;
		const isWide = (cornerX + cornerZ & 1) === 0;

		for (let i = -WalkSamples; i <= WalkSamples; i++) {
			for (let j = -WalkSamples; j <= WalkSamples; j++) {
				if (!isWide && Math.abs(i) + Math.abs(j) > WalkSamples) {
					continue;
				}

				const [x, z] = [(cornerX + i / WalkSamples) * size, (cornerZ + j / WalkSamples) * size];

				if (!isInside(x, z, house.ring) && this.lines.at(x, z).some(({a, b, half, beside}) => toSegment(x, z, a, b) <= half + beside)) {
					return true;
				}
			}
		}

		return false;
	}

	private limit(cornerX: number, cornerZ: number, height: number, depth: number): number {
		return depth > 0 ? Math.max(0, Math.min(depth, height - this.source.getLowest(cornerX, cornerZ, this.level))) : 0;
	}

	/** How much of a cut for this house goes on at a corner: 1 under it and beside its walls, 0 where the hill goes on */
	private getShare(house: House, cornerX: number, cornerZ: number, height: number): number {
		const {size} = this;
		const [x, z] = [cornerX * size, cornerZ * size];
		const length = Math.max(size, Math.min(FaceLength[1], Math.max(FaceLength[0], house.rise / FaceSlope)));

		if (toBox(x, z, house) > size * Math.SQRT2 + Apron + length) {
			return 0;
		}

		const isIn = isInside(x, z, house.ring);
		const edge = toRing(x, z, house.ring);

		if (!isIn && edge > size * Math.SQRT2 + Apron + length || this.isKept(cornerX, cornerZ, isIn ? 0 : edge)) {
			return 0;
		}

		// The ground before the door stays as the road has it
		if (!isIn && house.front.some(([a, b]) => toSegment(x, z, a, b) <= edge + 1e-6)) {
			return 0;
		}

		let isUnder = isIn;
		/** The ground out there hangs on this corner too */
		let isOutside = !isIn;

		if (edge <= size * Math.SQRT2 + Apron) {
			const star = getStar(cornerX, cornerZ, size);
			const toWall = (walls: [Point, Point][]): number => walls.reduce((least, [a, b]) => Math.min(least, starTo(star, a, b)), FarOff);

			if (isIn) {
				isOutside = this.level === 0 && toWall(house.others) === 0;
			} else {
				isUnder = toWall(house.sides) < Apron;
			}
		}

		const road = this.getRoad(cornerX, cornerZ);

		if (isOutside && road.isWalkTouched && (isIn ? this.holdsWalk(house, cornerX, cornerZ) : this.level === 0 || road.walk === 0 || road.walk < edge)) {
			return 0;
		}

		const most = this.level === 0 && !isIn ? this.getFall(house, road, height) : 1;

		// Of those higher up the door stays level with its street, and the hill under them stays too
		let free = Math.max(0, road.edge - Shoulder);

		for (const other of this.houses.at(x, z)) {
			if (other === house || other.floor < house.floor + OtherLevel) {
				continue;
			}

			if (toBox(x, z, other) >= free && toBox(x, z, other) >= size * Math.SQRT2) {
				continue;
			}

			const toOther = isInside(x, z, other.ring) ? 0 : toRing(x, z, other.ring);

			free = Math.min(free, toOther);

			if (isUnder && !isIn && toOther < size * Math.SQRT2 && other.front.length > 0) {
				const star = getStar(cornerX, cornerZ, size);

				if (other.front.some(([a, b]) => starTo(star, a, b) === 0)) {
					return 0;
				}
			}
		}

		if (isUnder) {
			const roof = house.floor + Math.max(0, house.walls - BelowRoof);

			return Math.min(1, Math.max(most, (height - roof) / Math.max(LeastCut, height - house.floor)));
		}

		const beyond = Math.max(0, edge - size);

		return beyond === 0 ? most : Math.max(0, Math.min(most, 1 - beyond / length, free / (free + beyond)));
	}

	/**
	 * The ground at the front lies between corners before it, which stay, and corners under the house, which are cut: the floor is where
	 * both agree, or the cut ground would stand above the door step
	 */
	public settle(house: House, getGround: (cornerX: number, cornerZ: number) => number): number {
		const {size} = this;
		const shares = new Map<number, number>();
		const samples = house.front.flatMap(([a, b]) => getSamples(a, b));
		let lowest = Infinity;
		const getCutGround = (floor: number) => (cornerX: number, cornerZ: number): number => {
			const key = cornerX * 65536 + cornerZ;
			const height = getGround(cornerX, cornerZ);
			let share = shares.get(key);

			if (share === undefined) {
				share = this.getShare(house, cornerX, cornerZ, height);
				shares.set(key, share);
			}

			lowest = Math.min(lowest, height);

			return height - this.limit(cornerX, cornerZ, height, share * Math.max(0, height - floor));
		};
		const getFront = (floor: number): number => Math.max(...samples.map(at => interpolate(at, size, getCutGround(floor))));
		let high = house.floor;

		if (getFront(high) < high - LeastCut) {
			let low = lowest;

			for (let i = 0; i < 20 && high - low > LeastCut / 4; i++) {
				const middle = (low + high) / 2;

				if (getFront(middle) > middle) {
					low = middle;
				} else {
					high = middle;
				}
			}
		}

		return high;
	}

	public cut(houses: House[]): PadCut[] {
		const {size, squares} = this;
		const cuts: Map<number, PadCut> = new Map();
		const [first, last] = [-squares, (TileCells + 1) * squares - 1];

		for (const house of houses) {
			const reach = size * Math.SQRT2 + Apron + Math.max(size, FaceLength[1]);

			for (let cornerX = Math.max(first, Math.ceil((house.minX - reach) / size)); cornerX <= Math.min(last, (house.maxX + reach) / size); cornerX++) {
				for (let cornerZ = Math.max(first, Math.ceil((house.minZ - reach) / size)); cornerZ <= Math.min(last, (house.maxZ + reach) / size); cornerZ++) {
					const height = this.source.getGround(cornerX, cornerZ, this.level);
					const above = height - house.floor;

					if (above <= LeastCut) {
						continue;
					}

					const share = this.getShare(house, cornerX, cornerZ, height);
					const key = cornerX * 65536 + cornerZ;
					const other = cuts.get(key);
					const depth = this.limit(cornerX, cornerZ, height, share * above);

					if (depth > LeastCut && !(other?.depth > depth)) {
						cuts.set(key, {cornerX, cornerZ, depth, share});
					}
				}
			}
		}

		return Array.from(cuts.values());
	}
}
