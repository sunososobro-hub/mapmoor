// Finds the numbers that make a sum of squares least. Every term is weight * (sum of coefficient * number - wanted)^2 and names only a few of
// the numbers, neighbours on a deck: put in a good order, the matrix is a thin band, and solving it exactly costs little

export interface Term {
	/** Which numbers, and how much each counts */
	at: number[];
	by: number[];
	wanted: number;
	weight: number;
}

/** An order in which those that share a term stand near each other (Cuthill and McKee) */
function getOrder(count: number, terms: Term[]): Int32Array {
	const near: number[][] = Array.from({length: count}, () => []);

	for (const {at} of terms) {
		for (const a of at) {
			for (const b of at) {
				if (a !== b && !near[a].includes(b)) {
					near[a].push(b);
				}
			}
		}
	}

	const place = new Int32Array(count).fill(-1);
	const starts = Array.from({length: count}, (_, i) => i).sort((a, b) => near[a].length - near[b].length || a - b);
	let next = 0;

	for (const start of starts) {
		if (place[start] !== -1) {
			continue;
		}

		const queue = [start];
		place[start] = next++;

		for (let i = 0; i < queue.length; i++) {
			for (const to of near[queue[i]].sort((a, b) => near[a].length - near[b].length || a - b)) {
				if (place[to] === -1) {
					place[to] = next++;
					queue.push(to);
				}
			}
		}
	}

	return place;
}

/** Rows of the matrix done between two steps */
const Many = 1500;

/** For one set of numbers and all terms it may ever have: `solve` takes those that count this time, and may be asked again and again */
export default class Solver {
	private readonly place: Int32Array;
	/** Of every row: its first column, and where that lies in `cells` */
	private readonly first: Int32Array;
	private readonly start: Int32Array;
	private readonly cells: Float64Array;

	public constructor(private readonly count: number, terms: Term[]) {
		this.place = getOrder(count, terms);
		this.first = Int32Array.from({length: count}, (_, i) => i);
		this.start = new Int32Array(count + 1);

		for (const {at} of terms) {
			const least = at.reduce((all, n) => Math.min(all, this.place[n]), count);

			for (const n of at) {
				this.first[this.place[n]] = Math.min(this.first[this.place[n]], least);
			}
		}

		for (let i = 0; i < count; i++) {
			this.start[i + 1] = this.start[i] + i - this.first[i] + 1;
		}

		this.cells = new Float64Array(this.start[count]);
	}

	/** Every number has to be held by some term, or there is no answer */
	public *solve(terms: Term[]): Generator<void, Float64Array> {
		const {count, place, first, start, cells} = this;
		const right = new Float64Array(count);

		cells.fill(0);

		for (const {at, by, wanted, weight} of terms) {
			for (let i = 0; i < at.length; i++) {
				const row = place[at[i]];

				right[row] += weight * by[i] * wanted;

				for (let j = 0; j < at.length; j++) {
					const column = place[at[j]];

					if (column <= row) {
						cells[start[row] + column - first[row]] += weight * by[i] * by[j];
					}
				}
			}
		}

		// Cholesky, row by row, in the place of the matrix
		for (let i = 0; i < count; i++) {
			const [rowI, firstI] = [start[i], first[i]];

			for (let j = firstI; j <= i; j++) {
				const rowJ = start[j] - first[j];
				let sum = cells[rowI + j - firstI];

				for (let k = Math.max(firstI, first[j]); k < j; k++) {
					sum -= cells[rowI - firstI + k] * cells[rowJ + k];
				}

				cells[rowI + j - firstI] = j === i ? Math.sqrt(Math.max(sum, 1e-9)) : sum / cells[start[j + 1] - 1];
			}

			if (i % Many === Many - 1) {
				yield;
			}
		}

		for (let i = 0; i < count; i++) {
			for (let k = first[i]; k < i; k++) {
				right[i] -= cells[start[i] + k - first[i]] * right[k];
			}

			right[i] /= cells[start[i + 1] - 1];
		}

		for (let i = count - 1; i >= 0; i--) {
			right[i] /= cells[start[i + 1] - 1];

			for (let k = first[i]; k < i; k++) {
				right[k] -= cells[start[i] + k - first[i]] * right[i];
			}
		}

		return Float64Array.from({length: count}, (_, i) => right[place[i]]);
	}
}
