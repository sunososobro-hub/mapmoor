// Straight skeletons for the tests. They come from the game (docs/geometry.md): the tests read the answers it gave
// (fixtures/skeletons.*.json), and the comparisons in docs/ take its own `buildSkeleton` from a Tin checkout.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const fileOf = name => new URL(`fixtures/skeletons.${name}.json`, import.meta.url);
const keyOf = rings => JSON.stringify(rings);

/** What the game hands to `setSkeletonBuilder`, answering from a file. An outline that is not in it is an error */
export function readSkeletons(name) {
	const kept = new Map(JSON.parse(readFileSync(fileOf(name), 'utf8')).map(([rings, skeleton]) => [keyOf(rings), skeleton]));
	return rings => {
		const key = keyOf(rings);
		if (!kept.has(key)) throw new Error(`fixtures/skeletons.${name}.json has no skeleton for ${key.slice(0, 80)}`);
		return kept.get(key);
	};
}

/** Wraps a builder so that `write` can keep what it was asked and what it said */
export function recordSkeletons(build) {
	const kept = new Map();
	return {
		build: rings => {
			const skeleton = build(rings);
			kept.set(keyOf(rings), [rings, skeleton && { vertices: skeleton.vertices, polygons: skeleton.polygons }]);
			return skeleton;
		},
		write: name => writeFileSync(fileOf(name), `[\n${[...kept.values()].map(v => JSON.stringify(v)).join(',\n')}\n]\n`)
	};
}

/** `buildSkeleton` of a Tin checkout, bundled with the packages it has there */
export async function loadSkeletonBuilder(tin) {
	const { outputFiles } = await build({ entryPoints: [path.join(path.resolve(tin), 'src/lib/tile-processing/tile3d/builders/straightSkeleton.ts')], bundle: true, write: false, format: 'iife', globalName: 'Skeletons', target: 'es2020', logLevel: 'error' });
	return new Function(`${outputFiles[0].text}\nreturn Skeletons;`)().buildSkeleton;
}
