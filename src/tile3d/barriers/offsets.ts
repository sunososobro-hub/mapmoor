import type {Interval} from '../barrierGaps.ts';

// How far aside a barrier goes at each place along it (#195): as little as the roads beside it ask for, and without a jump. Meters

export interface Sample {
	/** Along the barrier */
	at: number;
	/** A way goes through here: nothing stands, so nothing is asked */
	isFree: boolean;
	/** The roads ask for an offset between both. The first above the second: there is a road on either side, and not enough between them */
	wanted: Interval;
	/** No farther than this, for houses, water and rails: below and above 0 */
	limits: Interval;
}

/** A stretch of the barrier whose offset is settled, since the tile next door has to come to the same one */
export interface Pin {
	from: number;
	to: number;
	offset: number;
}

const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v));

/** The same value at each place, or more: as if everything held up a cloth that rises and falls by no more than `slope` */
function drape(values: number[], samples: Sample[], slope: number, loop: number | null): number[] {
	const out = values.slice();
	const last = out.length - 1;

	// A loop goes on where it began, so the second time round the first sees what the last one wants
	for (let round = 0; round < (loop === null ? 1 : 2); round++) {
		if (loop !== null) {
			out[0] = out[last] = Math.max(out[0], out[last]);
		}

		for (let i = 1; i <= last; i++) {
			out[i] = Math.max(out[i], out[i - 1] - slope * (samples[i].at - samples[i - 1].at));
		}

		if (loop !== null) {
			out[0] = out[last] = Math.max(out[0], out[last]);
		}

		for (let i = last - 1; i >= 0; i--) {
			out[i] = Math.max(out[i], out[i + 1] - slope * (samples[i + 1].at - samples[i].at));
		}
	}

	return out;
}

/** In a gate: on the line from one post to the other, so that both stand where the barrier beside them does */
function getBetween(samples: Sample[], offsets: number[], i: number): number {
	let [from, to] = [i, i];

	while (from >= 0 && samples[from].isFree) {
		from--;
	}

	while (to < samples.length && samples[to].isFree) {
		to++;
	}

	if (from < 0 || to === samples.length) {
		return offsets[from < 0 ? to : from] ?? 0;
	}

	const [a, b] = [samples[from].at, samples[to].at];

	return offsets[from] + (offsets[to] - offsets[from]) * (samples[i].at - a) / (b - a);
}

/**
 * The offset at each sample
 * @param bend meters aside for each meter along, where the barrier leaves its line
 * @param yieldBend the same where a house holds it back
 * @param loop the length of a barrier that goes round without a corner
 */
export default function getOffsets(
	samples: Sample[], {most, bend, yieldBend}: {most: number; bend: number; yieldBend: number}, pins: Pin[] = [], loop: number | null = null
): number[] {
	const wanted = samples.map(({isFree, wanted: [low, high], limits: [back, forth]}): Interval => {
		if (isFree) {
			return [-Infinity, Infinity];
		}

		const middle = (low + high) / 2;
		const [from, to] = low > high ? [middle, middle] : [low, high];

		return [Math.min(from, Math.max(0, forth), most), Math.max(to, Math.min(0, back), -most)];
	});
	const up = drape(wanted.map(([low]) => Math.max(0, low)), samples, bend, loop);
	const down = drape(wanted.map(([, high]) => Math.max(0, -high)), samples, bend, loop);
	const forth = drape(samples.map(({isFree, limits}) => isFree ? -most : -Math.min(most, limits[1])), samples, yieldBend, loop);
	const back = drape(samples.map(({isFree, limits}) => isFree ? -most : Math.max(-most, limits[0])), samples, yieldBend, loop);

	const asked = samples.map((_, i) => clamp(clamp(up[i] - down[i], ...wanted[i]), back[i], -forth[i]));

	return samples.map(({at, isFree}, i) => {
		const offset = isFree ? getBetween(samples, asked, i) : asked[i];

		return pins.reduce((v, {from, to, offset: pinned}) => {
			const turns = loop === null ? [0] : [-loop, 0, loop];
			const away = yieldBend * Math.min(...turns.map(turn => Math.max(0, from - at - turn, at + turn - to)));

			return clamp(v, pinned - away, pinned + away);
		}, offset);
	});
}
