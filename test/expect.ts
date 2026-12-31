// The few matchers the tests moved from tin-apocalypse use, so that they stay as they were written there (Jest)
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

export default function expect(got: any) {
	const compare = (isRight: boolean, what: string, want: unknown): void => assert.ok(isRight, `${got} should be ${what} ${want}`);
	return {
		toBe: (want: unknown) => assert.ok(Object.is(got, want), `${got} should be ${want}`),
		toEqual: (want: unknown) => assert.deepEqual(got, want),
		toBeNull: () => assert.equal(got, null),
		toBeUndefined: () => assert.equal(got, undefined),
		toContain: (want: unknown) => assert.ok(got.includes(want), `${want} should be in there`),
		toMatchObject: (want: object) => assert.partialDeepStrictEqual(got, want),
		toHaveLength: (want: number) => assert.equal(got.length, want),
		not: {
			toContain: (want: unknown) => assert.ok(!got.includes(want), `${want} should not be in there`),
			toBe: (want: unknown) => assert.ok(!Object.is(got, want), `${got} should not be ${want}`),
			toContainEqual: (want: unknown) => assert.ok(!got.some((one: unknown) => isDeepStrictEqual(one, want)), 'should not be in there')
		},
		toBeLessThanOrEqual: (want: number) => compare(got <= want, 'at most', want),
		toBeGreaterThanOrEqual: (want: number) => compare(got >= want, 'at least', want),
		toBeLessThan: (want: number) => compare(got < want, 'less than', want),
		toBeGreaterThan: (want: number) => compare(got > want, 'greater than', want),
		toBeCloseTo: (want: number, digits = 2) => compare(Math.abs(got - want) < 10 ** -digits / 2, 'close to', want)
	};
}
