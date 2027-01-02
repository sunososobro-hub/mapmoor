import {getRoadUV, MotorwaySeed} from '../../src/tile3d/utils.ts';

// projected.frag reads the lanes back from the whole number of U
test('road U carries the lanes and keeps the picture', () => {
	for (const seed of [0, 5, 123456789]) {
		for (const [forward, backward] of [[1, 1], [2, 0], [8, 8], [3, 2]]) {
			const {minX, maxX} = getRoadUV(forward, backward, seed);
			const code = Math.floor(minX / 3);
			const start = code * 3 + 1;

			expect(Math.floor(maxX / 3)).toBe(code);
			expect(code % 81 % 9).toBe(forward);
			expect(Math.floor(code % 81 / 9)).toBe(backward);
			expect(minX - start).toBeCloseTo(0.5 - forward / 8 + 0.00625);
			expect(maxX - start).toBeCloseTo(0.5 + backward / 8 - 0.00625);
		}
	}
});

test('a street without a line in the middle says so', () => {
	expect(Math.floor(getRoadUV(1, 1, 7).minX / 3)).toBeLessThan(81 * 8);
	expect(Math.floor(getRoadUV(1, 1, 0, false).minX / 3)).toBeGreaterThanOrEqual(81 * 8);
});

test('a motorway says so, with its lanes, below 0 as no other road, and in a small number: a big one leaves a float no places for the edges of lines', () => {
	for (const [forward, backward] of [[1, 0], [3, 0], [5, 0], [1, 1]]) {
		const {minX, maxX} = getRoadUV(forward, backward, 123456789, true, true);
		const [code, plain] = [Math.floor(minX / 3), getRoadUV(forward, backward, 0)];

		expect(Math.floor(code / 81)).toBe(MotorwaySeed);
		expect(Math.floor(maxX / 3)).toBe(code);
		expect(code + 81).toBe(Math.floor(plain.minX / 3) % 81);
		expect(maxX - minX).toBeCloseTo(plain.maxX - plain.minX);
		expect(maxX).toBeLessThan(0);
		expect(minX).toBeGreaterThan(-256);
	}

	expect(Math.floor(Math.floor(getRoadUV(1, 1, 0, false, true).minX / 3) / 81)).toBe(MotorwaySeed - 1);
	expect(getRoadUV(1, 0).minX).toBeGreaterThan(0);
});
