// The Clipper in dist/ has the browser's BigInt in the place of its own numbers (scripts/build.mjs): the same areas as the one from npm
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inside, load } from './built.ts';

type Point = [number, number];
const own = load().getPolygonTools(), npm = inside(`export * from './tile3d/taiwan/polygons.ts';`);

/** Stars and slivers with edges that are nearly parallel, so many meters from the corner of the tile */
const shapes = (far: number, seed: number): Point[][] => Array.from({ length: 6 }, (_, k) => Array.from({ length: 9 }, (_, i): Point => {
	const reach = 20 + 15 * Math.sin(seed * 7 + k * 3 + i * 5), turn = i * Math.PI * 2 / 9 + k;
	return [far + k * 8 + reach * Math.cos(turn), far * 1.5 + reach * Math.sin(turn)];
}));

test('areas are added, cut and grown as before, on the tile and beyond 47 km, where products need more than 53 bits', () => {
	for (const far of [0, 300, 60_000, 4_000_000]) for (let seed = 0; seed < 20; seed++) {
		const [a, b] = [shapes(far, seed), shapes(far + 9, seed + 50)], run = (tools: any) => {
			const [x, y] = [tools.getArea(a), tools.getArea(b)];
			return [x, tools.unite(x, y), tools.subtract(x, y), tools.intersect(x, y), tools.grow(x, 1.5), tools.getPieces(tools.unite(x, y))];
		};
		assert.deepEqual(JSON.parse(JSON.stringify(run(own))), JSON.parse(JSON.stringify(run(npm))));
	}
});

test('the library for such numbers is not in the build', () => assert.ok(!readFileSync(new URL('../dist/mapmoor.js', import.meta.url), 'utf8').includes('isProbablePrime')));
