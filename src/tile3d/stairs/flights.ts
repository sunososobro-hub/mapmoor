import type {StairRules} from './rules.ts';

// Where the steps of a flight of stairs go, seen from the side: along the way and up. No map, no places. Meters

/** The land along the way: the highest under the whole width of the stairs at each place */
export interface Profile {
	/** Rising, from 0 */
	along: number[];
	height: number[];
}

/** Flat ground to stand on, one after the other up the way: where one ends is the edge of the next */
export interface Tread {
	from: number;
	to: number;
	height: number;
}

/** Stairs without a break: the lowest tread is one step above the land where they begin, the highest level with it where they end */
export interface Flight {
	/** Going along the way, they lead down */
	isDown: boolean;
	treads: Tread[];
	/** Of one step */
	rise: number;
}

/** Looked at together to tell a slope from level ground */
const SlopeWindow = 4;
const Close = 1e-6;

function getHeight({along, height}: Profile, at: number): number {
	let [low, high] = [0, along.length - 1];

	if (at <= along[low] || at >= along[high]) {
		return height[at <= along[low] ? low : high];
	}

	while (high - low > 1) {
		const middle = low + high >> 1;

		[low, high] = along[middle] <= at ? [middle, high] : [low, middle];
	}

	return height[low] + (height[high] - height[low]) * (at - along[low]) / (along[high] - along[low]);
}

/** Walked the other way. Along it all counts below 0 then */
const turn = ({along, height}: Profile): Profile => ({along: along.map(at => -at).reverse(), height: [...height].reverse()});

/** The profile between two places, which become its ends */
function getPart(profile: Profile, from: number, to: number): Profile {
	const inside = profile.along.map((value, i) => [value, profile.height[i]]).filter(([value]) => value > from + Close && value < to - Close);
	const all = [[from, getHeight(profile, from)], ...inside, [to, getHeight(profile, to)]];

	return {along: all.map(([value]) => value), height: all.map(([, value]) => value)};
}

/** The places where a way that goes up and down turns round, with both its ends. Ups and downs of less than `dip` do not count */
function getTurns({along, height}: Profile, dip: number): number[] {
	const turns = [0];
	let [low, high] = [0, 0];
	let direction = 0;

	for (let i = 1; i < along.length; i++) {
		low = height[i] < height[low] ? i : low;
		high = height[i] > height[high] ? i : high;

		if (direction !== -1 && height[high] - height[i] > dip) {
			turns.push(high);
			[low, direction] = [i, -1];
			high = i;
		} else if (direction !== 1 && height[i] - height[low] > dip) {
			turns.push(low);
			[high, direction] = [i, 1];
			low = i;
		}
	}

	turns.push(along.length - 1);

	return turns.filter((turn, i) => i === 0 || turn > turns[i - 1]);
}

/** The parts of the way that climb enough for stairs. What is level for long is left out */
function getClimbs(profile: Profile, {leastSlope, flatLength}: StairRules): [number, number][] {
	const {along} = profile;
	const [start, end] = [along[0], along[along.length - 1]];
	const reach = Math.min(SlopeWindow, end - start) / 2;

	if (reach <= 0) {
		return [];
	}

	const isFlat = (at: number): boolean => {
		const middle = Math.min(end - reach, Math.max(start + reach, at));

		return Math.abs(getHeight(profile, middle + reach) - getHeight(profile, middle - reach)) / (2 * reach) < leastSlope;
	};
	const flats: [number, number][] = [];
	const count = Math.max(1, Math.round((end - start) / 0.5));
	let from: number = null;

	for (let i = 0; i <= count; i++) {
		const at = start + (end - start) * i / count;

		if (isFlat(at)) {
			from ??= at;
		}

		if (from !== null && (i === count || !isFlat(at))) {
			if (at - from >= flatLength || at - from >= end - start - Close) {
				flats.push([from, at]);
			}

			from = null;
		}
	}

	const edges = [start, ...flats.flat(), end];

	return Array.from({length: edges.length / 2}, (_, i): [number, number] => [edges[i * 2], edges[i * 2 + 1]]).filter(([a, b]) => b - a > Close);
}

/** Where each of `count` steps goes at the latest: there the land comes up to the tread before it */
function getLatest({along, height}: Profile, count: number, rise: number): number[] {
	const latest: number[] = [];
	let i = 0;

	for (let k = 0; k < count; k++) {
		const level = height[0] + k * rise + Close;

		while (i < along.length - 1 && height[i + 1] <= level) {
			i++;
		}

		const t = i === along.length - 1 ? 0 : Math.max(0, (level - height[i]) / (height[i + 1] - height[i] || 1));

		latest.push(along[i] + (i === along.length - 1 ? 0 : (along[i + 1] - along[i]) * t));
	}

	return latest;
}

/** What counts as level with the lowest place */
const Level = 0.03;

/** From the lowest place to the highest, and what lies level before it: what is left at either end goes the other way, by less than a `dip` */
function getRise(profile: Profile): Profile {
	const {along, height} = profile;
	const last = height.indexOf(Math.max(...height));
	let first = height.lastIndexOf(Math.min(...height.slice(0, last + 1)), last);
	const limit = height[first] + Level;

	while (first > 0 && height[first - 1] <= limit) {
		first--;
	}

	return last === first ? profile : {along: along.slice(first, last + 1), height: height.slice(first, last + 1)};
}

/** Up one climb with so many steps. Null where it is too steep for them. `over`: how far they stand above the land at the most */
function climb(land: Profile, rules: StairRules, count: number): {treads: Tread[]; rise: number; over: number} | null {
	const {along} = land;
	// A dip on the way is walked over
	let top = -Infinity;
	const profile = {along, height: land.height.map(value => top = Math.max(top, value))};
	const [start, end] = [along[0], along[along.length - 1]];
	const rise = (top - profile.height[0]) / count;
	const latest = getLatest(profile, count, rise);
	/** How far the next step stands over the land where it would begin */
	const getOver = (k: number, at: number): number => profile.height[0] + (k + 1) * rise - getHeight(profile, at);
	/** Steps are `tread` apart, closer where they would begin so far before a steep place that they stand high over the land */
	const fit = (tread: number): number[] => {
		const edges = [...latest];

		for (let k = count - 2; k >= 0; k--) {
			const next = edges[k + 1];
			const least = [rules.steepTread, rules.leastTread].reduce((own, shorter, i) => (
				next - own < latest[k] && getOver(k, next - own) > rules.leastOver * (i + 1) ? Math.min(own, shorter) : own
			), tread);

			edges[k] = Math.min(edges[k], next - least);
		}

		return edges;
	};
	let {tread} = rules;
	let edges = fit(tread);

	// No room before it either: shorter treads, as far as it takes
	while (edges[0] < start && tread > rules.leastTread) {
		tread = Math.max(rules.leastTread, tread - 0.02);
		edges = fit(tread);
	}

	// A wall and no slope
	if (edges[0] < start) {
		return null;
	}

	const over = Math.max(...edges.map((at, k) => getOver(k, at)));

	for (let k = 0; k < count - 1; k++) {
		if (edges[k + 1] - edges[k] > rules.longTread) {
			const last = Math.min(count - 1, k + rules.group - 1);

			for (let j = k + 1; j <= last; j++) {
				edges[j] = Math.min(edges[j], edges[k] + (j - k) * rules.tread);
			}

			// The next group begins behind the landing
			k = last;
		}
	}

	return {rise, over, treads: edges.map((from, k) => ({from, to: edges[k + 1] ?? end, height: profile.height[0] + (k + 1) * rise}))};
}

/**
 * The stairs along a way. Everywhere else it stays as it is
 * @param stops places along it where others join: the steps come to the land there
 * @param stepCount of the whole way, where the map says it
 */
export default function getFlights(profile: Profile, rules: StairRules, stops: number[] = [], stepCount: number = null): Flight[] {
	const end = profile.along[profile.along.length - 1];
	const climbs: {land: Profile; isDown: boolean; height: number}[] = [];
	const places = [0, ...stops.filter(stop => stop > rules.tread && stop < end - rules.tread).sort((a, b) => a - b), end];

	for (let i = 1; i < places.length; i++) {
		const between = getPart(profile, places[i - 1], places[i]);
		const turns = getTurns(between, rules.dip);

		for (let k = 1; k < turns.length; k++) {
			const slope = getPart(between, between.along[turns[k - 1]], between.along[turns[k]]);

			for (const [from, to] of getClimbs(slope, rules)) {
				const piece = getPart(slope, from, to);
				const isDown = piece.height[piece.height.length - 1] < piece.height[0];
				// Looked at from below
				const land = getRise(isDown ? turn(piece) : piece);
				const height = land.height[land.height.length - 1] - land.height[0];

				if (height >= rules.leastClimb && height / (land.along[land.along.length - 1] - land.along[0]) >= rules.leastSlope) {
					climbs.push({land, isDown, height});
				}
			}
		}
	}

	const total = climbs.reduce((sum, {height}) => sum + height, 0);
	// The map counts them: as long as they are steps one can climb
	const counted = stepCount > 0 ? total / stepCount : 0;
	const rise = counted > rules.rise * 0.6 && counted < rules.rise * 1.5 ? counted : rules.rise;

	return climbs.flatMap(({land, isDown, height}): Flight[] => {
		const build = (one: number): ReturnType<typeof climb> => climb(land, rules, Math.max(1, Math.round(height / one)));
		const usual = build(rise);
		// Where the land is as steep as a ladder, higher steps lie nearer to it
		const steep = !usual || usual.over > rules.leastOver * 2 ? build(Math.max(rise, rules.steepRise)) : null;
		const best = steep && (!usual || steep.over < usual.over) ? steep : usual;

		if (!best) {
			return [];
		}

		const {treads, rise: own} = best;

		return [{isDown, rise: own, treads: isDown ? treads.map(tread => ({from: -tread.to, to: -tread.from, height: tread.height})).reverse() : treads}];
	});
}
