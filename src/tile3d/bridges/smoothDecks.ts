import Solver, {type Term} from './solver.ts';

// The decks of motorways as somebody builds them (#169): `decks.ts` says how high a deck has to be at every place, one after the other, and that
// has a corner wherever the map changes its layer or the ground has a bump. Here the whole line is laid smooth over those heights: its slope
// changes little by little, carriageways side by side are equally high, and where a ramp joins both decks are one surface. All other decks stay
// as they are, and where a motorway meets one it comes to its height

/** How the decks of motorways are laid. All in meters, and all with a usual value */
export interface SmoothRules {
	/** The roundest a deck may bend up or down: radius of the curve its slope changes along */
	minRadius?: number;
	/** The same where the ground below leaves no room for that: never less than this */
	leastRadius?: number;
	/** Rise per meter at most, where the heights to go over and the ends allow it */
	steepest?: number;
	/** Bumps shorter than about six times this are levelled out */
	reach?: number;
	/** Carriageways whose edges are no further apart than this are equally high */
	sideBySide?: number;
	/** Of two decks that are one surface the lesser lies this much lower, so that neither shows through the other */
	under?: number;
	/**
	 * Decks go as high as the ground along them wants it, and not by the straight way between the two ends of the bridge, which may be kilometres
	 * apart (#201): hills and valleys shorter than about six times this are levelled out. Left out: by the straight way
	 */
	follow?: number;
	/** With `follow`: how far the ground may be below a deck, where a valley is wide enough to go down into. The highest pier of a freeway of Taiwan has 72 */
	highest?: number;
}

const Usual: Required<Omit<SmoothRules, 'follow'>> = {minRadius: 400, leastRadius: 120, steepest: 0.06, reach: 70, sideBySide: 14, under: 0.02, highest: 70};

export interface DeckNode {x: number; z: number; cut: boolean; links: {to: number; length: number; edge: number}[]}
export interface DeckEdge {a: number; b: number; half: number; layer: number; length: number}
export interface DeckNet {
	nodes: DeckNode[];
	edges: DeckEdge[];
	/** Map units as all here. Null where the ground is not known yet */
	height: (number | null)[];
	grounds: (number | null)[];
	/** How much of `height` is not the way between the ends */
	rise: number[];
	/** Way along the deck to where it comes down, and the longest such way in its bridge */
	apart: number[];
	longest: number[];
	/** Is this edge a motorway: 2, a ramp of one: 1, else 0 */
	getKind: (edge: number) => number;
	getGround: (x: number, z: number) => number | null;
	scale: number;
	clearance: number;
	perLayer: number;
	slope: number;
}

/** Carriageways that run side by side no longer than this are equally high only if they nearly are already: a stream under one of them */
const ShortRun = 150;
const NearlyLevel = 2.5;
/** Cosine: two lines go the same way, and one goes on in the other */
const Parallel = 0.94;
const GoesOn = 0.6;
/** Two decks are one surface while the gap between them is less than this */
const Touching = 0.5;
/** With `follow`, meters: so much may be missing between the ground, a deck and the one above it, and it still is a way through */
const LessRoom = 2;
/** With `follow`: a deck that would have to come down so many times as steep as usual from above another road is too near to its end for that */
const Steeper = 4;
/** Meters outside the end of a deck where the ground says how steep the road comes in */
const Approach = 16;
const Rounds = 16;
/** From this round on what was broken once keeps counting, or two rules that are at odds take turns for ever */
const Settling = 7;
/** With `follow`: so many more */
const LongerWay = 26;
/** Less than this over a limit is none */
const Slack = 1e-6;
const Cell = 40;
const getCell = (i: number, j: number): number => i * 0x4000000 + j;

/** A rule that only counts while it is broken: the sum of the term may not be less, or more, than this. Which of the two it is now: -1, 1 or 0 */
interface Limit {term: Term; least: number; most: number; side: number}

/** Changes `height` of the motorways */
export default function *smoothDecks(net: DeckNet, rules: SmoothRules): Generator<void> {
	const {nodes, edges, height, grounds, rise, apart, longest, getKind, getGround, scale, clearance, perLayer, slope} = net;
	const {minRadius, leastRadius, steepest, reach, sideBySide, under, highest, follow} = {...Usual, ...rules};
	const kinds = edges.map((_, i) => getKind(i));
	const isOver = nodes.map(({links}, n) => height[n] !== null && links.some(({edge}) => kinds[edge] > 0));
	/** Nodes whose height is looked for; the others are held: where a deck comes down, and where it meets a road of another kind */
	const free: number[] = [];
	const index = new Int32Array(nodes.length).fill(-1);

	nodes.forEach(({links, cut}, n) => {
		if (isOver[n] && links.every(({edge}) => kinds[edge] > 0) && (links.length > 1 || cut)) {
			index[n] = free.push(n) - 1;
		}
	});

	if (!free.length) {
		return;
	}

	if (follow) {
		free.forEach(n => {
			height[n] = grounds[n] + rise[n];
		});
	}

	const meters = (n: number): number => height[n] / scale;
	const terms: Term[] = [];
	const limits: Limit[] = [];
	/** Numbers that are known go to the other side */
	const makeTerm = (parts: [number, number][], wanted: number, weight: number): Term | null => {
		const at: number[] = [];
		const by: number[] = [];

		for (const [n, share] of parts) {
			const i = index[n];

			if (i === -1) {
				wanted -= share * meters(n);
			} else if (at.includes(i)) {
				by[at.indexOf(i)] += share;
			} else {
				at.push(i);
				by.push(share);
			}
		}

		return at.length ? {at, by, wanted, weight} : null;
	};
	const add = (parts: [number, number][], wanted: number, weight: number): void => {
		const term = makeTerm(parts, wanted, weight);

		if (term) {
			terms.push(term);
		}
	};
	const limit = (parts: [number, number][], least: number, most: number, weight: number): void => {
		// what is known of the sum goes off both
		const term = makeTerm(parts, 0, weight);

		if (term) {
			limits.push({term, least: least + term.wanted, most: most + term.wanted, side: 0});
		}
	};
	const stiff = reach ** 4;
	// what a meter too low costs, in the measure of what bending costs over the stretch between two nodes
	const firm = stiff / 8 ** 3;
	const lost = slope * slope * minRadius / 2;

	for (const n of free) {
		const {links} = nodes[n];
		const wide = links.reduce((sum, {length}) => sum + length, 0) / 2 / scale;
		const way = apart[n] * slope / scale;
		const most = longest[n] * slope / scale;
		// A long bridge leaves the ground in a curve; one that is hardly high enough keeps its slope, and is round at its top
		const early = Math.min(1, Math.max(0, (most - clearance) / lost));
		const toTop = Math.max(0, 1 - (most - way) / slope / (slope * minRadius));
		const least = Math.min(clearance, way - lost * early) - (most < clearance + lost ? lost * toTop * toTop * (1 - early) : 0);

		add([[n, 1]], meters(n), follow ? wide * (reach / follow) ** 4 : wide);
		limit([[n, 1]], grounds[n] / scale + Math.max(0, least), Infinity, firm);
		limit([[n, 1]], grounds[n] / scale, Infinity, firm * 1000);

		if (follow) {
			limit([[n, 1]], -Infinity, grounds[n] / scale + highest, firm);
		}
	}

	yield;

	const isOnward = (n: number, a: number, b: number): boolean => {
		const [p, q, r] = [nodes[a], nodes[n], nodes[b]];
		const [ux, uz, vx, vz] = [q.x - p.x, q.z - p.z, r.x - q.x, r.z - q.z];

		return ux * vx + uz * vz > GoesOn * Math.hypot(ux, uz) * Math.hypot(vx, vz);
	};
	/** How much the slope changes at n from a to b */
	const bend = (parts: [number, number][], wide: number, share: number): void => {
		add(parts, 0, stiff / wide * share);
		limit(parts, -wide / minRadius * 0.95, wide / minRadius * 0.95, stiff / wide * 300);
		limit(parts, -wide / leastRadius, wide / leastRadius, stiff / wide * 1e6);
	};

	nodes.forEach(({x, z, links}, n) => {
		if (!isOver[n]) {
			return;
		}

		const over = links.filter(({edge}) => kinds[edge] > 0);

		over.forEach((a, i) => over.slice(i + 1).forEach(b => {
			if (links.length === 2 || isOnward(n, a.to, b.to)) {
				const [la, lb] = [a.length / scale, b.length / scale];

				bend([[a.to, 1 / la], [n, -1 / la - 1 / lb], [b.to, 1 / lb]], (la + lb) / 2, 1);
			}
		}));

		// where it comes down the road goes on over the ground
		if (links.length === 1 && index[n] === -1) {
			const [{to, length}] = links;
			const out = Approach * scale / length;
			const ground = getGround(x + (x - nodes[to].x) * out, z + (z - nodes[to].z) * out);
			const long = Math.min(1, Math.max(0, (longest[n] * slope / scale - clearance) / lost));

			if (ground !== null && long > 0) {
				const size = length / scale;

				add([[to, 1 / size], [n, -1 / size]], Math.max(-steepest, Math.min(steepest, (height[n] - ground) / scale / Approach)), stiff / size * long);
			}
		}
	});

	// Two bridges that come down at one place, each with an end of its own there: the road goes on from one to the other
	const ends = new Map<number, number[]>();

	nodes.forEach(({x, z, links}, n) => {
		if (isOver[n] && links.length === 1 && index[n] === -1) {
			const key = getCell(Math.round(x), Math.round(z));

			for (const m of ends.get(key) ?? []) {
				const [a, b] = [links[0], nodes[m].links[0]];

				if (isOnward(n, a.to, b.to)) {
					const [la, lb] = [a.length / scale, b.length / scale];

					bend([[a.to, 1 / la], [n, -1 / la], [m, -1 / lb], [b.to, 1 / lb]], (la + lb) / 2, 1);
				}
			}

			ends.set(key, [...ends.get(key) ?? [], n]);
		}
	});
	edges.forEach(({a, b, length}, e) => {
		if (kinds[e] > 0 && height[a] !== null && height[b] !== null) {
			const by = scale / length;

			limit([[a, by], [b, -by]], -steepest, steepest, stiff * by * 3);
		}
	});

	yield;

	// Which decks lie beside, above and below each other
	const cells = new Map<number, number[]>();
	const reachOf = (half: number): number => half + sideBySide * scale;

	edges.forEach(({a, b, half}, e) => {
		if (height[a] === null || height[b] === null) {
			return;
		}

		const [p, q] = [nodes[a], nodes[b]];
		const size = Cell * scale;

		for (let i = Math.floor((Math.min(p.x, q.x) - half) / size); i <= Math.floor((Math.max(p.x, q.x) + half) / size); i++) {
			for (let j = Math.floor((Math.min(p.z, q.z) - half) / size); j <= Math.floor((Math.max(p.z, q.z) + half) / size); j++) {
				const key = getCell(i, j);

				if (cells.has(key)) {
					cells.get(key).push(e);
				} else {
					cells.set(key, [e]);
				}
			}
		}
	});

	/** Where the foot of n lies on an edge: the share of the way along it, and how far away; null where it is past an end */
	const getFoot = (n: number, e: number): {t: number; away: number} | null => {
		const [{x, z}, a, b] = [nodes[n], nodes[edges[e].a], nodes[edges[e].b]];
		const [dx, dz] = [b.x - a.x, b.z - a.z];
		const t = ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz);

		return t < -0.05 || t > 1.05 ? null : {t: Math.min(1, Math.max(0, t)), away: Math.hypot(x - a.x - dx * t, z - a.z - dz * t)};
	};
	const isParallel = (e: number, f: number): boolean => {
		const [[a, b], [c, d]] = [edges[e], edges[f]].map(edge => [nodes[edge.a], nodes[edge.b]]);

		return Math.abs((b.x - a.x) * (d.x - c.x) + (b.z - a.z) * (d.z - c.z)) > Parallel * edges[e].length * edges[f].length;
	};
	/** The lesser deck of two: a ramp, the narrower one, the later one */
	const isLess = (e: number, f: number): boolean => (kinds[e] - kinds[f] || edges[e].half - edges[f].half || f - e) < 0;
	const weld = (n: number, own: number, e: number, t: number): void => {
		const {a, b} = edges[e];

		add([[n, 1], [a, t - 1], [b, -t]], kinds[e] > 0 ? isLess(own, e) ? -under : under : -under, firm * 100);
	};
	/** Per node the edges it lies on the surface of: there is nothing else to say about the two */
	const welded = new Map<number, Set<number>>();
	const note = (n: number, e: number): void => {
		welded.set(n, (welded.get(n) ?? new Set()).add(e));
	};
	/** From a fork on both arms while they touch */
	const walk = (fork: number, start: DeckNode['links'][0], other: DeckNode['links'][0]): void => {
		const follow = (from: number, link: DeckNode['links'][0]): DeckNode['links'][0] | undefined =>
			nodes[link.to].links.find(({to}) => to !== from && isOnward(link.to, from, to));
		let [from, link, besideFrom, beside] = [fork, start, fork, other];

		for (let i = 0; i < 200; i++) {
			const n = link.to;
			let foot = getFoot(n, beside.edge);

			while (!foot) {
				const next = follow(besideFrom, beside);

				if (!next || nodes[next.to] === nodes[fork]) {
					return;
				}

				[besideFrom, beside] = [beside.to, next];
				foot = getFoot(n, beside.edge);

				if (++i > 400) {
					return;
				}
			}

			if (foot.away - edges[link.edge].half - edges[beside.edge].half > Touching * scale || height[n] === null || height[beside.to] === null) {
				return;
			}

			if (kinds[link.edge] > 0) {
				weld(n, link.edge, beside.edge, foot.t);
			}

			note(n, beside.edge);

			const next = follow(from, link);

			if (!next) {
				return;
			}

			[from, link] = [n, next];
		}
	};

	nodes.forEach(({links}, n) => {
		if (isOver[n] && links.length > 2) {
			links.forEach((a, i) => links.forEach((b, j) => {
				if (i !== j && (kinds[a.edge] > 0 || kinds[b.edge] > 0) && !isOnward(n, a.to, b.to)) {
					walk(n, a, b);
				}
			}));
		}
	});

	yield;

	const seenBy = new Int32Array(edges.length).fill(-1);
	const besides: {n: number; e: number; t: number; share: number}[][] = [];

	for (const n of free) {
		const {x, z, links} = nodes[n];
		const own = links[0].edge;
		const wide = Math.max(...links.map(({edge}) => edges[edge].half));
		const size = Cell * scale;
		const far = reachOf(wide);
		const found: number[] = [];

		for (let i = Math.floor((x - far) / size); i <= Math.floor((x + far) / size); i++) {
			for (let j = Math.floor((z - far) / size); j <= Math.floor((z + far) / size); j++) {
				cells.get(getCell(i, j))?.forEach(e => {
					if (seenBy[e] !== n) {
						seenBy[e] = n;
						found.push(e);
					}
				});
			}
		}

		for (const e of found) {
			const {a, b, half, layer} = edges[e];

			if (a === n || b === n || welded.get(n)?.has(e)) {
				continue;
			}

			const foot = getFoot(n, e);
			const gap = foot ? (foot.away - wide - half) / scale : Infinity;

			if (!foot || gap > sideBySide) {
				continue;
			}

			const [layers, isBeside] = [links.map(({edge}) => edges[edge].layer), isParallel(own, e)];
			const mine = Math.max(...layers);

			if (isBeside && layers.includes(layer) && kinds[e] > 0) {
				if (gap < Touching) {
					weld(n, own, e, foot.t);
				} else if (kinds[own] === 2 && kinds[e] === 2) {
					// fading out, so that no deck jumps where another one comes near
					(besides[n] ??= []).push({n, e, t: foot.t, share: Math.min(1, (sideBySide - gap) / sideBySide * 2)});
				}
			} else if (gap < 0 && !layers.includes(layer)) {
				const [top, there] = [meters(n), meters(a) + (meters(b) - meters(a)) * foot.t];
				// a road that is not for this to move, and too low to go below, though the map says so: over it
				const isLow = follow && kinds[e] === 0 && there - grounds[n] / scale < clearance + perLayer - LessRoom;
				const isOn = mine > layer || isLow;
				// the map says which is above, and as high as they are wanted they need not be it yet. Too near to where it comes down it cannot get there
				const [upper, below] = isOn ? [n, there] : [foot.t < 0.5 ? a : b, top];
				const hasRoom = follow && (!isOn && kinds[e] === 0 ||
					below + perLayer - grounds[upper] / scale <= apart[upper] / scale * steepest * Steeper);
				const apartNow = hasRoom ? perLayer : isOn ? top - there : there - top;

				if (apartNow > 0) {
					const sign = isOn ? 1 : -1;

					limit([[n, sign], [a, -sign * (1 - foot.t)], [b, -sign * foot.t]], Math.min(perLayer, apartNow), Infinity, firm * 4);
				}
			}
		}
	}

	yield;

	const seen = new Set<number>();

	for (const start of free) {
		if (!besides[start] || seen.has(start)) {
			continue;
		}

		const run = [start];
		let length = 0;
		seen.add(start);

		for (let i = 0; i < run.length; i++) {
			for (const link of nodes[run[i]].links) {
				if (besides[link.to] && !seen.has(link.to)) {
					seen.add(link.to);
					run.push(link.to);
					length += link.length / scale;
				}
			}
		}

		const all = run.flatMap(n => besides[n]);
		const steps = all.map(({n, e, t}) => Math.abs(meters(n) - meters(edges[e].a) * (1 - t) - meters(edges[e].b) * t)).sort((p, q) => p - q);

		if (length >= ShortRun || steps[steps.length >> 1] <= NearlyLevel) {
			all.forEach(({n, e, t, share}) => add([[n, 1], [edges[e].a, t - 1], [edges[e].b, -t]], 0, firm * share));
		}
	}

	const all = limits.map(({term}) => term).concat(terms);
	// Over hills and valleys far more is broken on the way to the answer: held too early, a deck stays down where it once touched the ground
	const [rounds, settling] = follow ? [Rounds + LongerWay, Settling + LongerWay] : [Rounds, Settling];
	const solver = new Solver(free.length, all);
	let tops: Float64Array = null;

	yield;

	for (let round = 0; round < rounds; round++) {
		const now = terms.slice();

		for (const {term, side} of limits) {
			if (side) {
				now.push(term);
			}
		}

		tops = yield* solver.solve(now);

		let changes = 0;

		for (const one of limits) {
			const {at, by} = one.term;
			let sum = 0;

			for (let i = 0; i < at.length; i++) {
				sum += tops[at[i]] * by[i];
			}

			const side = sum < one.least - Slack ? -1 : sum > one.most + Slack ? 1 : 0;

			if (side !== one.side && (side || round < settling)) {
				changes++;
				one.side = side;
				one.term.wanted = side < 0 ? one.least : one.most;
			}
		}

		yield;

		if (!changes) {
			break;
		}
	}

	free.forEach((n, i) => {
		height[n] = tops[i] * scale;
	});
}
