// Straight skeletons for the tests. The package the game uses holds GPL code, so it is not installed here: the tests read the
// answers it gave (fixtures/skeletons.*.json), and the comparisons in docs/ take it from the packages of a Tin checkout.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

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

/** The package itself, from the node_modules of a Tin checkout */
export async function loadSkeletonPackage(tin) {
	const file = createRequire(path.join(path.resolve(tin), 'package.json')).resolve('straight-skeleton'), made = { exports: {} };
	// It runs in a page or a worker, not in Node: this looks like a worker to it
	new Function('exports', 'module', 'process', 'self', 'importScripts', readFileSync(file, 'utf8'))(
		made.exports, made, undefined, { location: { href: 'https://map.test/' } }, () => {});
	await made.exports.SkeletonBuilder.init();
	return made.exports;
}
