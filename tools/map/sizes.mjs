// How much bigger a cut became, and which of the things that are new made it so (#155). Says so, never fails.
//   node tools/map/sizes.mjs old.pmtiles new.pmtiles --group name=layer/key,layer/key --group name=layer [--out report.md]
//   --group: what belongs together, tags of a layer or whole layers. Its size: every tile packed with it and without it
import {appendFileSync, readFileSync, statSync} from 'node:fs';
import {gunzipSync, gzipSync} from 'node:zlib';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {tileIdToZxy} from 'pmtiles';
import {readArchive} from './compare.mjs';

const require = createRequire(import.meta.url);
const Pbf = require('pbf');
const {Tile} = require('../../src/vector/providers/pbf/vector_tile.cjs');
const pack = layers => {
	const pbf = new Pbf();
	Tile.write({layers}, pbf);
	return gzipSync(pbf.finish()).length;
};

/** The layer without these tags, and without the values only they had */
function withoutKeys(layer, keys) {
	const gone = new Set(keys.map(key => layer.keys.indexOf(key)).filter(i => i >= 0));
	if (!gone.size) return layer;
	const numbers = [new Map(), new Map()];
	const features = layer.features.map(feature => {
		const tags = [];
		for (let i = 0; i < feature.tags.length; i += 2) {
			if (gone.has(feature.tags[i])) continue;
			for (const which of [0, 1]) {
				const old = feature.tags[i + which], known = numbers[which];
				if (!known.has(old)) known.set(old, known.size);
				tags.push(known.get(old));
			}
		}
		return {...feature, tags};
	});
	return {...layer, features, keys: [...numbers[0].keys()].map(i => layer.keys[i]), values: [...numbers[1].keys()].map(i => layer.values[i])};
}

/** {bytes, things} of what belongs to the group in this tile, with `parts` of [layer, key or undefined] */
export function sizeIn(tile, parts) {
	const {layers} = Tile.read(new Pbf(tile));
	const whole = parts.filter(([, key]) => !key).map(([name]) => name);
	const keysOf = name => parts.filter(([layer, key]) => key && layer === name).map(([, key]) => key);
	let things = 0;

	for (const {name, keys, features} of layers) {
		const own = new Set(keysOf(name).map(key => keys.indexOf(key)).filter(i => i >= 0));
		things += whole.includes(name) ? features.length : own.size ? features.filter(({tags}) => tags.some((tag, i) => i % 2 === 0 && own.has(tag))).length : 0;
	}

	if (!things) return {bytes: 0, things};
	return {bytes: pack(layers) - pack(layers.filter(({name}) => !whole.includes(name)).map(layer => withoutKeys(layer, keysOf(layer.name)))), things};
}

const mb = bytes => (bytes / 1e6).toFixed(2);
const largest = ({tiles}) => [...tiles].reduce((most, [id, tile]) => tile.length > most[1].length ? [id, tile] : most, [0, Buffer.alloc(0)]);

function main(args) {
	const paths = [], groups = [];
	let out = null;

	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--out') out = args[++i];
		else if (args[i] === '--group') {
			const [name, parts] = args[++i].split('=');
			groups.push({name, parts: parts.split(',').map(part => part.split('/')), bytes: 0, things: 0, tiles: 0});
		} else paths.push(args[i]);
	}

	const [old, fresh] = paths.map(path => readArchive(readFileSync(path)));
	const [before, after] = paths.map(path => statSync(path).size);
	const [atOld, atNew] = [largest(old), largest(fresh)];
	const sizeAt = (archive, id) => archive.tiles.get(id)?.length ?? 0;
	const known = new Map();

	for (const tile of fresh.tiles.values()) {
		if (!known.has(tile)) {
			const raw = gunzipSync(tile);
			known.set(tile, groups.map(({parts}) => parts.some(([layer, key]) => raw.includes(key ?? layer)) ? sizeIn(raw, parts) : {bytes: 0, things: 0}));
			known.get(tile).forEach(({bytes}, i) => groups[i].bytes += bytes);     // tiles that are the same are in the file once
		}
		known.get(tile).forEach(({things}, i) => {
			groups[i].things += things;
			groups[i].tiles += things ? 1 : 0;
		});
	}

	const share = bytes => `${(100 * bytes / before).toFixed(2)}%`;
	const text = [
		'### 大小', '',
		`整份檔 ${mb(before)} → ${mb(after)} MB（${after >= before ? '+' : ''}${share(after - before)}）。`,
		'', '| 最大的一格 | 舊 | 新 |', '|---|---|---|',
		...[...new Set([atOld[0], atNew[0]])].map(id => `| ${tileIdToZxy(id).join('/')} | ${sizeAt(old, id)} | ${sizeAt(fresh, id)} |`),
		'', '| 組 | 物件（跨格重複算） | 格 | MB | 佔舊檔 |', '|---|---|---|---|---|',
		...groups.map(({name, things, tiles, bytes}) => `| ${name} | ${things} | ${tiles} | ${mb(bytes)} | ${share(bytes)} |`), ''
	].join('\n');

	console.log(text);
	if (out) appendFileSync(out, text + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
