/** Map units: of a square of the table */
const Cell = 6;
/** x, z of four corners and the height */
const Size = 9;

/** Tells how high one stands on the stairs of a tile (`stands` of `createStairs`) at a place in it; null beside them */
export default function createStairFinder(stands: Float32Array): (x: number, z: number) => number | null {
	const table = new Map<number, number[]>();
	const toKey = (x: number, z: number): number => x * 4096 + z;

	for (let i = 0; i < stands.length; i += Size) {
		const [xs, zs] = [0, 1].map(k => [0, 2, 4, 6].map(corner => stands[i + corner + k]));

		for (let x = Math.floor(Math.min(...xs) / Cell); x <= Math.floor(Math.max(...xs) / Cell); x++) {
			for (let z = Math.floor(Math.min(...zs) / Cell); z <= Math.floor(Math.max(...zs) / Cell); z++) {
				const key = toKey(x, z);

				table.has(key) ? table.get(key).push(i) : table.set(key, [i]);
			}
		}
	}

	return (x, z) => {
		let found: number | null = null;

		for (const i of table.get(toKey(Math.floor(x / Cell), Math.floor(z / Cell))) ?? []) {
			const height = stands[i + 8];
			let [isLeft, isRight] = [false, false];

			for (let k = 0; k < 4 && (found === null || height > found); k++) {
				const [a, b] = [i + k * 2, i + (k + 1) % 4 * 2];
				const side = (stands[b] - stands[a]) * (z - stands[a + 1]) - (stands[b + 1] - stands[a + 1]) * (x - stands[a]);

				isLeft ||= side > 0;
				isRight ||= side < 0;
			}

			if ((found === null || height > found) && !(isLeft && isRight)) {
				found = height;
			}
		}

		return found;
	};
}
