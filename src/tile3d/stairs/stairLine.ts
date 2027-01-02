// The way of some stairs seen from above: its corners made round, so that steps turn with it and never lie over each other. Meters

export type Point = [x: number, z: number];

/** A place on the way */
export interface Station {
	along: number;
	x: number;
	z: number;
	/** One meter on */
	dx: number;
	dz: number;
	/** So far the stairs reach to both sides, curbs and all. Right is -dz, dx */
	left: number;
	right: number;
}

/** Of the lines beside a corner it takes this much at the most */
const CornerShare = 0.45;
/** Degrees: a bend of less has no arc */
const Straight = 2;
/** Degrees between two places on an arc */
const ArcStep = 15;

const getLength = (a: Point, b: Point): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** @param radius of the corners, where the line is long enough @returns the line, and the radius at each of its points */
export function roundCorners(line: Point[], radius: number): {points: Point[]; radii: number[]} {
	const points: Point[] = [line[0]];
	const radii = [Infinity];

	for (let i = 1; i < line.length - 1; i++) {
		const [a, b, c] = [line[i - 1], line[i], line[i + 1]];
		const [before, after] = [getLength(a, b), getLength(b, c)];
		const [ux, uz, vx, vz] = [(b[0] - a[0]) / before, (b[1] - a[1]) / before, (c[0] - b[0]) / after, (c[1] - b[1]) / after];
		const bend = Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz);

		if (Math.abs(bend) < Straight * Math.PI / 180) {
			points.push(b);
			radii.push(Infinity);
			continue;
		}

		const half = Math.tan(Math.min(Math.abs(bend), Math.PI * 0.95) / 2);
		const cut = Math.min(radius * half, before * CornerShare, after * CornerShare);
		const own = cut / half;
		const side = Math.sign(bend);
		const [cx, cz] = [b[0] - ux * cut - uz * own * side, b[1] - uz * cut + ux * own * side];
		const from = Math.atan2(b[1] - uz * cut - cz, b[0] - ux * cut - cx);
		const count = Math.max(1, Math.ceil(Math.abs(bend) * 180 / Math.PI / ArcStep));

		for (let k = 0; k <= count; k++) {
			const angle = from + bend * k / count;

			points.push([cx + own * Math.cos(angle), cz + own * Math.sin(angle)]);
			radii.push(own * side);
		}
	}

	points.push(line[line.length - 1]);
	radii.push(Infinity);

	return {points, radii};
}

/**
 * Places every `step` along the line and at each of its points
 * @param getRoom how far it is to both sides to what stands there, `Infinity` where nothing does
 */
export function getStations(
	line: Point[], half: number, step: number, getRoom: (x: number, z: number, dx: number, dz: number) => [left: number, right: number]
): Station[] {
	const {points, radii} = roundCorners(line, half * 1.3);
	const kept = points.map((point, i) => ({point, radius: radii[i]})).filter(({point}, i) => i === 0 || getLength(point, points[i - 1]) > 1e-4);
	const stations: Station[] = [];
	let along = 0;

	// At a point the direction is half of both sides, between two points it goes from one to the other
	const ways = kept.slice(1).map(({point}, i): Point => {
		const length = getLength(kept[i].point, point);

		return [(point[0] - kept[i].point[0]) / length, (point[1] - kept[i].point[1]) / length];
	});
	const turns = kept.map((_, i): Point => {
		const [a, b] = [ways[Math.max(0, i - 1)], ways[Math.min(ways.length - 1, i)]];
		const length = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1;

		return [(a[0] + b[0]) / length, (a[1] + b[1]) / length];
	});
	const add = (at: number, [x, z]: Point, [dx, dz]: Point, radius: number): void => {
		const [left, right] = getRoom(x, z, dx, dz);
		// On the inside of a narrow bend there is no more than up to its middle
		const inside = Math.max(0.3, Math.abs(radius) * 0.95);

		stations.push({
			along: at, x, z, dx, dz,
			left: Math.min(half, left, radius < 0 ? inside : Infinity), right: Math.min(half, right, radius > 0 ? inside : Infinity)
		});
	};

	kept.forEach(({point, radius}, i) => {
		add(along, point, turns[i], radius);

		if (i === kept.length - 1) {
			return;
		}

		const next = kept[i + 1];
		const length = getLength(point, next.point);
		const count = Math.ceil(length / step);

		for (let k = 1; k < count; k++) {
			const t = k / count;
			// It turns near the corners only
			const near = Math.max(0, 1 - length * Math.min(t, 1 - t) / half) / 2;
			const [corner, way] = [turns[t < 0.5 ? i : i + 1], ways[i]];
			const mixed: Point = [way[0] * (1 - near * 2) + corner[0] * near * 2, way[1] * (1 - near * 2) + corner[1] * near * 2];
			const size = Math.hypot(mixed[0], mixed[1]);

			add(
				along + length * t, [point[0] + (next.point[0] - point[0]) * t, point[1] + (next.point[1] - point[1]) * t],
				[mixed[0] / size, mixed[1] / size], radius === next.radius ? radius : Infinity
			);
		}

		along += length;
	});

	narrow(stations);

	return stations;
}

/** Around a narrow place the sides come in slowly. Meters for each meter along */
const Narrowing = 0.35;

export function narrow(stations: Station[]): void {
	const fit = (station: Station, other: Station): void => {
		const room = Math.abs(station.along - other.along) * Narrowing;

		station.left = Math.min(station.left, other.left + room);
		station.right = Math.min(station.right, other.right + room);
	};

	for (let i = 1; i < stations.length; i++) {
		fit(stations[i], stations[i - 1]);
	}

	for (let i = stations.length - 2; i >= 0; i--) {
		fit(stations[i], stations[i + 1]);
	}
}

/** Between two of them */
export function getStationAt(stations: Station[], along: number): Station {
	let [low, high] = [0, stations.length - 1];

	if (along <= stations[low].along || along >= stations[high].along) {
		return stations[along <= stations[low].along ? low : high];
	}

	while (high - low > 1) {
		const middle = low + high >> 1;

		[low, high] = stations[middle].along <= along ? [middle, high] : [low, middle];
	}

	const [a, b] = [stations[low], stations[high]];
	const t = (along - a.along) / (b.along - a.along);
	const mix = (key: keyof Station): number => a[key] + (b[key] - a[key]) * t;
	const [dx, dz] = [mix('dx'), mix('dz')];
	const size = Math.hypot(dx, dz) || 1;

	return {along, x: mix('x'), z: mix('z'), dx: dx / size, dz: dz / size, left: mix('left'), right: mix('right')};
}

/** The stretches where `isOpen`, each with a station at both ends and those between. Shorter ones than `least` are left out */
export function getOpen(stations: Station[], isOpen: (station: Station) => boolean, least: number): Station[][] {
	const open = stations.map(isOpen);
	const runs: Station[][] = [];
	let run: Station[] = [];
	/** Just inside the edge between an open station and the one beside it */
	const findEdge = (inside: Station, outside: Station): Station => {
		let [a, b] = [inside.along, outside.along];

		for (let i = 0; i < 14; i++) {
			const middle = (a + b) / 2;

			[a, b] = isOpen(getStationAt(stations, middle)) ? [middle, b] : [a, middle];
		}

		return getStationAt(stations, a);
	};

	stations.forEach((station, i) => {
		if (open[i]) {
			if (run.length === 0 && i > 0) {
				run.push(findEdge(station, stations[i - 1]));
			}

			run.push(station);
		}

		if (run.length > 0 && (!open[i] || i === stations.length - 1)) {
			if (!open[i]) {
				run.push(findEdge(stations[i - 1], station));
			}

			run = run.filter(({along}, k) => k === 0 || along - run[k - 1].along > 1e-4);

			if (run[run.length - 1].along - run[0].along >= least) {
				runs.push(run);
			}

			run = [];
		}
	});

	return runs;
}
