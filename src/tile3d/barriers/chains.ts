import type {Point} from '../barrierGaps.ts';

// Barriers as they stand, not as they were mapped (#195): a wall around a lot is often several lines end to end. What is moved as one has
// to be known as one, or its corners come apart. Meters

export interface Chain {
	points: Point[];
	/** For each piece from one point to the next: the line it belongs to, and whether the chain runs along it from its end to its start */
	owners: {line: number; isBack: boolean}[];
	isClosed: boolean;
}

interface End {
	line: number;
	isLast: boolean;
	/** Away from where it ends, along the line */
	way: Point;
}

/** Points nearer than this are one */
const Same = 0.02;

export const getLength = (a: Point, b: Point): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const getWay = (a: Point, b: Point): Point => {
	const length = getLength(a, b);

	return [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
};
/** Both ends are one node of the map, so they are the same numbers */
const getKey = ([x, z]: Point): string => `${Math.round(x * 1000)}/${Math.round(z * 1000)}`;

/** Without points that lie on each other */
export const leaveOutSame = (points: Point[]): Point[] => points.reduce<Point[]>((all, p) => {
	if (all.length === 0 || getLength(all[all.length - 1], p) > Same) {
		all.push(p);
	}

	return all;
}, []);

/** `lines`: null for those that are no barriers to move */
export default function getChains(lines: (Point[] | null)[]): Chain[] {
	const chains: Chain[] = [];
	const open = new Map<number, Point[]>();
	const ends = new Map<string, End[]>();
	const passed = new Set<string>();

	lines.forEach((line, i) => {
		const points = line ? leaveOutSame(line) : [];

		if (points.length < 2) {
			return;
		}

		if (points.length > 3 && getLength(points[0], points[points.length - 1]) <= Same) {
			points[points.length - 1] = points[0];
			points.forEach(p => passed.add(getKey(p)));
			chains.push({points, owners: points.slice(1).map(() => ({line: i, isBack: false})), isClosed: true});

			return;
		}

		open.set(i, points);
		points.slice(1, -1).forEach(p => passed.add(getKey(p)));

		for (const isLast of [false, true]) {
			const [end, next] = isLast ? [points[points.length - 1], points[points.length - 2]] : [points[0], points[1]];
			const key = getKey(end);

			ends.set(key, [...ends.get(key) ?? [], {line: i, isLast, way: getWay(end, next)}]);
		}
	});

	const joined = new Map<string, End>();

	for (const [key, all] of ends) {
		if (all.length < 2 || passed.has(key)) {
			continue;
		}

		// Of more than two the straightest pair goes on, and the others end at it
		const [a, b] = all.flatMap((p, i) => all.slice(i + 1).map((q): [End, End] => [p, q])).filter(([p, q]) => p.line !== q.line)
			.sort(([p, q], [r, s]) => p.way[0] * q.way[0] + p.way[1] * q.way[1] - r.way[0] * s.way[0] - r.way[1] * s.way[1])[0] ?? [];

		if (a && b) {
			joined.set(`${a.line}/${a.isLast}`, b);
			joined.set(`${b.line}/${b.isLast}`, a);
		}
	}

	const used = new Set<number>();
	const follow = (line: number, isBack: boolean): void => {
		const chain: Chain = {points: [], owners: [], isClosed: false};
		let at: {line: number; isBack: boolean} | null = {line, isBack};

		while (at && !used.has(at.line)) {
			const {line: own, isBack: isOwnBack} = at;
			const points = isOwnBack ? [...open.get(own)].reverse() : open.get(own);

			used.add(own);
			chain.owners.push(...points.slice(1).map(() => ({line: own, isBack: isOwnBack})));
			chain.points.push(...chain.points.length === 0 ? points : points.slice(1));

			const next = joined.get(`${own}/${!isOwnBack}`);

			at = next ? {line: next.line, isBack: next.isLast} : null;
		}

		chain.isClosed = at !== null && chain.points.length > 3;

		if (chain.isClosed) {
			chain.points[chain.points.length - 1] = chain.points[0];
		}

		chains.push(chain);
	};

	for (const line of open.keys()) {
		for (const isLast of [false, true]) {
			if (!used.has(line) && !joined.has(`${line}/${isLast}`)) {
				follow(line, isLast);
			}
		}
	}

	// What is left goes round
	for (const line of open.keys()) {
		if (!used.has(line)) {
			follow(line, false);
		}
	}

	return chains;
}
