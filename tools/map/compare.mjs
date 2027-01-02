// Compares two cuts tile by tile, all of them (docs/e1-plan.md, step 1). For PMTiles files of the map and of the heights.
//   node tools/map/compare.mjs old.pmtiles new.pmtiles [--again old-again.pmtiles] [--title text] [--layer name] [--may-differ layer:tiles] [--new-key layer/key,...] [--new-layer name,...] [--changed-layer name,...] [--added-from number] [--out report.md]
//   --again: a second cut of the old tool. Shows which tiles differ from one run to the next without any change
//   --layer: a layer the new cut must hold. Fails when no tile has anything in it
//   --may-differ: a layer that may be another in so many of the tiles both have, for cuts that were not made of the same outlines of the coast
//   --new-key: a tag the things of this layer have from now on. Only while the old file does not know it, and only the tag itself: any other change of the same things fails
//   --new-layer: a layer there is from now on, the same way: only while the old file does not know it, and everything outside of it has to be the same
//   --changed-layer: a layer whose rules were changed for this cut (new.sh). It may differ in any way, and how much it does is said. With such a
//     list, water of the coast that only has other running numbers (same shape, same tags) is no difference either. Everything else as without it
//   --added-from: for cuts of other days. Buildings from this way on (FIRST_WAY in footprints.py) and the water of the coast only have running
//     numbers: one less, and all after it are numbered anew. Says how many tiles differ in more than that, and in which layers
// Fails when a tile is missing, added or different. Things in another order inside a tile are counted, not failed.
import {appendFileSync, readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {bytesToHeader, tileIdToZxy, TileType} from 'pmtiles';

const Pbf = createRequire(import.meta.url)('pbf');
const HeaderBytes = 127, Gzip = 2, Shown = 100;
const unpack = (bytes, compression) => compression === Gzip ? gunzipSync(bytes) : bytes;

function readDirectory(bytes) {
	const pbf = new Pbf(bytes);
	const entries = Array.from({length: pbf.readVarint()}, () => ({}));
	let id = 0;

	for (const entry of entries) entry.id = id += pbf.readVarint();
	for (const entry of entries) entry.run = pbf.readVarint();
	for (const entry of entries) entry.length = pbf.readVarint();
	entries.forEach((entry, i) => {
		const offset = pbf.readVarint();
		entry.offset = offset === 0 && i ? entries[i - 1].offset + entries[i - 1].length : offset - 1;
	});
	return entries;
}

/** {header, metadata, tiles: Map of tile id to its packed bytes}. Tiles with the same bytes share one Buffer */
export function readArchive(file) {
	const header = bytesToHeader(file.buffer.slice(file.byteOffset, file.byteOffset + HeaderBytes));
	const piece = (offset, length) => file.subarray(offset, offset + length);
	const packed = header.internalCompression;
	const tiles = new Map(), shared = new Map();

	const walk = bytes => {
		for (const {id, run, offset, length} of readDirectory(unpack(bytes, packed))) {
			if (run === 0) {
				walk(piece(header.leafDirectoryOffset + offset, length));
				continue;
			}

			if (!shared.has(offset)) shared.set(offset, piece(header.tileDataOffset + offset, length));
			for (let i = 0; i < run; i++) tiles.set(id + i, shared.get(offset));
		}
	};

	walk(piece(header.rootDirectoryOffset, header.rootDirectoryLength));

	if (tiles.size !== header.numAddressedTiles) {
		throw new Error(`The directory holds ${tiles.size} tiles, the header says ${header.numAddressedTiles}`);
	}

	const metadata = JSON.parse(unpack(piece(header.jsonMetadataOffset, header.jsonMetadataLength), packed).toString() || '{}');
	return {header, metadata, tiles};
}

/** What is in a vector tile, whatever the order of layers, features and tags: a sorted list of [layer, feature] as text.
 * Values stay the bytes they are in the file: a whole number and a decimal of the same size are not the same to the game */
export function contentOf(tile) {
	const content = [];

	new Pbf(tile).readFields((tag, _, pbf) => {
		if (tag !== 3) throw new Error(`unknown field ${tag} in a tile`);
		const layer = {name: '', version: 1, extent: 4096, keys: [], values: [], features: []};

		pbf.readMessage((field, into, own) => {
			if (field === 1) into.name = own.readString();
			else if (field === 2) into.features.push(own.readMessage(readFeature, {id: null, tags: [], type: 0, geometry: []}));
			else if (field === 3) into.keys.push(own.readString());
			else if (field === 4) into.values.push(Buffer.from(own.readBytes()).toString('hex'));
			else if (field === 5) into.extent = own.readVarint();
			else if (field === 15) into.version = own.readVarint();
			else throw new Error(`unknown field ${field} in a layer`);
		}, layer);
		content.push(JSON.stringify([layer.name, layer.version, layer.extent]));

		for (const {id, tags, type, geometry} of layer.features) {
			const named = [];

			for (let i = 0; i < tags.length; i += 2) named.push([layer.keys[tags[i]], layer.values[tags[i + 1]]]);
			named.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
			content.push(JSON.stringify([layer.name, id, type, named, geometry]));
		}
	}, null);
	return content.sort();
}

function readFeature(field, into, pbf) {
	if (field === 1) into.id = pbf.readVarint();
	else if (field === 2) pbf.readPackedVarint(into.tags);
	else if (field === 3) into.type = pbf.readVarint();
	else if (field === 4) pbf.readPackedVarint(into.geometry);
	else throw new Error(`unknown field ${field} in a feature`);
}

/** 'bytes': the same file bytes; 'packing': the same once unpacked; 'order': the same things in another order; 'different' */
export function compareTiles(a, b, {compression = Gzip, isVector = true} = {}) {
	if (a.equals(b)) return 'bytes';
	const [x, y] = [unpack(a, compression), unpack(b, compression)];
	if (x.equals(y)) return 'packing';
	if (!isVector) return 'different';
	const [one, other] = [contentOf(x), contentOf(y)];
	return one.length === other.length && one.every((text, i) => text === other[i]) ? 'order' : 'different';
}

/** {bytes, packing, order: how many tiles; different, missing, added: ids of tiles} */
export function compareArchives(a, b) {
	const result = {bytes: 0, packing: 0, order: 0, different: [], missing: [], added: []};
	const isVector = a.header.tileType === TileType.Mvt;
	const settings = {compression: a.header.tileCompression, isVector};

	if (a.header.tileCompression !== b.header.tileCompression || a.header.tileType !== b.header.tileType) {
		throw new Error('Not the same kind of tiles');
	}

	for (const [id, tile] of a.tiles) {
		const other = b.tiles.get(id);
		const kind = other ? compareTiles(tile, other, settings) : 'missing';

		if (Array.isArray(result[kind])) result[kind].push(id);
		else result[kind]++;
	}

	for (const id of b.tiles.keys()) if (!a.tiles.has(id)) result.added.push(id);
	return result;
}

/** Zoom -> how many tiles have something in this layer, and how many things (one that crosses a tile edge counts in each) */
export function countLayer({header, tiles}, name) {
	const zooms = new Map(), known = new Map();

	for (const [id, tile] of tiles) {
		if (!known.has(tile)) known.set(tile, thingsIn(unpack(tile, header.tileCompression), name));
		const things = known.get(tile);
		if (!things) continue;
		const [zoom] = tileIdToZxy(id);
		const count = zooms.get(zoom) ?? {tiles: 0, things: 0};
		count.tiles++;
		count.things += things;
		zooms.set(zoom, count);
	}
	return zooms;
}

function thingsIn(tile, name) {
	return new Pbf(tile).readFields((tag, sum, pbf) => {
		if (tag !== 3) return;
		const layer = pbf.readMessage((field, into, own) => {
			if (field === 1) into.name = own.readString();
			else if (field === 2) into.things++;
		}, {name: '', things: 0});
		if (layer.name === name) sum.things += layer.things;
	}, {things: 0}).things;
}

const nameOf = id => tileIdToZxy(id).join('/');
const some = ids => ids.slice(0, Shown).map(nameOf).join(', ') + (ids.length > Shown ? ` … (${ids.length})` : '');
const isSame = ({different, missing, added}) => !different.length && !missing.length && !added.length;

/** Header and metadata, without where things are in the file */
function aboutOf({header, metadata}) {
	const {specVersion, tileType, tileCompression, minZoom, maxZoom, minLon, minLat, maxLon, maxLat, centerZoom, centerLon, centerLat} = header;
	const about = {specVersion, tileType, tileCompression, minZoom, maxZoom, minLon, minLat, maxLon, maxLat, centerZoom, centerLon, centerLat};
	for (const [key, value] of Object.entries(metadata)) about[`metadata ${key}`] = JSON.stringify(value);
	return about;
}

function differencesOf(a, b) {
	const [x, y] = [aboutOf(a), aboutOf(b)];
	return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter(key => x[key] !== y[key]).map(key => `${key}: ${x[key]} → ${y[key]}`);
}

/** How many things of each layer only one of the two has, over all the tiles that differ */
function layersOf(a, b, ids) {
	const counts = {};

	for (const id of ids) {
		const [x, y] = [a, b].map(archive => contentOf(unpack(archive.tiles.get(id), archive.header.tileCompression)));
		const [inX, inY] = [new Set(x), new Set(y)];
		for (const text of [...x.filter(one => !inY.has(one)), ...y.filter(one => !inX.has(one))]) {
			const [layer] = JSON.parse(text);
			counts[layer] = (counts[layer] ?? 0) + 1;
		}
	}
	return Object.entries(counts).map(([layer, count]) => `${layer} ${count}`).join('、');
}

/** Whether the things of this layer have such a tag, by what the file says of itself */
export const hasKey = ({metadata}, layer, key) => (metadata.vector_layers ?? []).some(({id, fields}) => id === layer && key in (fields ?? {}));

/** Whether there is such a layer, by what the file says of itself */
export const hasLayer = ({metadata}, layer) => (metadata.vector_layers ?? []).some(({id}) => id === layer);

/** Those of the tiles `ids` that hold anything but these layers */
export const holdingMore = ({header, tiles}, ids, layers) =>
	ids.filter(id => contentOf(unpack(tiles.get(id), header.tileCompression)).some(text => !layers.includes(JSON.parse(text)[0])));

/** The water of the coast without its running numbers, and all the other things as they are */
function withoutSeaNumbers(content) {
	const isWater = text => JSON.parse(text)[0] === 'water';
	return [...content.filter(text => !isWater(text)), ...withoutNumbers(content.filter(isWater), Infinity)].sort();
}

/** What only one of two lists has, each thing as often as it has it more: [those of `x`, those of `y`] */
function onlyIn(x, y) {
	const counts = new Map();
	for (const text of x) counts.set(text, (counts.get(text) ?? 0) + 1);
	const come = [];
	for (const text of y) {
		if (counts.get(text)) counts.set(text, counts.get(text) - 1);
		else come.push(text);
	}
	return [[...counts].flatMap(([text, count]) => Array(count).fill(text)), come];
}

/** What is in a tile of each of the two, as far as it counts: without the layers `names`, without the tags `added` and the layers `layers`
 * that only `b` has, and with `unnumbered` without the numbers of the water of the coast. A tile that one of them does not have is empty */
function counted(a, b, id, {names = [], added = null, layers = [], unnumbered = false}) {
	const keys = new Map();
	for (const [layer, key] of !added ? [] : Array.isArray(added[0]) ? added : [added]) keys.set(layer, [...keys.get(layer) ?? [], key]);
	const plain = text => {
		const [layer, id, type, named, ...rest] = JSON.parse(text), own = keys.get(layer);
		return own && Array.isArray(named) ? JSON.stringify([layer, id, type, named.filter(([key]) => !own.includes(key)), ...rest]) : text;
	};

	const [x, y] = [a, b].map(({header, tiles}) => !tiles.has(id) ? [] :
		contentOf(unpack(tiles.get(id), header.tileCompression)).filter(text => !names.includes(JSON.parse(text)[0])));
	const rest = y.filter(text => !layers.includes(JSON.parse(text)[0]));
	const known = keys.size ? rest.map(plain).sort() : rest;
	return unnumbered ? [x, known].map(withoutSeaNumbers) : [x, known];
}

/** Those of the tiles `ids` that are not the same without the layer `name` (or several of them), and without the tags `added` ([layer, key],
 * or several of them) and the layers `layers` that only `b` has. `unnumbered`: other running numbers of the water of the coast do not count */
export function differentBeyond(a, b, ids, name, added = null, layers = [], unnumbered = false) {
	const settings = {names: [name].flat(), added, layers, unnumbered};

	return ids.filter(id => {
		const [x, y] = counted(a, b, id, settings);
		return x.length !== y.length || x.some((text, i) => text !== y[i]);
	});
}

/** Over the tiles `ids`: layer -> {tiles, gone, come} of the things that count and are only in one of the two. `settings` as in counted() */
export function changesByLayer(a, b, ids, settings = {}) {
	const layers = {};

	for (const id of ids) {
		const seen = new Set();
		onlyIn(...counted(a, b, id, settings)).forEach((only, side) => {
			for (const text of only) {
				const [name, , , named] = JSON.parse(text);
				const layer = layers[name] ??= {tiles: 0, gone: 0, come: 0};
				if (!seen.has(name)) layer.tiles++;
				seen.add(name);
				if (Array.isArray(named)) layer[side ? 'come' : 'gone']++;        // not the line that says the layer is there
			}
		});
	}
	return layers;
}

/** The things of a tile without the numbers that only count them: those of the buildings we add (ways from `first` on), of the water of the coast and of the woods we add */
export function withoutNumbers(content, first) {
	return content.map(text => {
		const [layer, id, type, named, ...rest] = JSON.parse(text);
		if (!Array.isArray(named)) return text;
		// planetiler makes the id of a way: its number, then one digit for the kind
		const isAdded = layer === 'buildings' && id >= first * 10;
		const isCoast = layer === 'water' && !named.some(([key]) => key === 'osmId');
		return isAdded || isCoast || layer === 'woodFill' ? JSON.stringify([layer, 0, type, named.filter(([key]) => key !== 'osmId'), ...rest]) : text;
	}).sort();
}

/** Of the tiles `ids`: how many differ in more than such numbers, and layer -> {tiles, gone, come} of what does */
export function changesBeyondNumbers(a, b, ids, first) {
	const layers = {};
	let tiles = 0;

	for (const id of ids) {
		const [x, y] = [a, b].map(({header, tiles}) => withoutNumbers(contentOf(unpack(tiles.get(id), header.tileCompression)), first));
		const counts = new Map();
		for (const text of x) counts.set(text, (counts.get(text) ?? 0) - 1);
		for (const text of y) counts.set(text, (counts.get(text) ?? 0) + 1);
		const seen = new Set();
		for (const [text, count] of counts) {
			if (!count) continue;
			const [name] = JSON.parse(text), layer = layers[name] ??= {tiles: 0, gone: 0, come: 0};
			if (!seen.has(name)) layer.tiles++;
			seen.add(name);
			layer[count < 0 ? 'gone' : 'come'] += Math.abs(count);
		}
		if (seen.size) tiles++;
	}
	return {tiles, layers};
}

/** Those of the tiles `ids`, which both have, whose water differs only in the running numbers of the coast */
function renumberedOnly(a, b, ids) {
	return ids.filter(id => {
		const [x, y] = [a, b].map(({header, tiles}) => contentOf(unpack(tiles.get(id), header.tileCompression)).filter(text => JSON.parse(text)[0] === 'water'));
		const same = (one, other) => one.length === other.length && one.every((text, i) => text === other[i]);
		return !same(x, y) && same(withoutNumbers(x, Infinity), withoutNumbers(y, Infinity));
	});
}

/** The first things that only one of two different tiles has */
function detail(a, b, id, settings) {
	const [x, y] = counted(a, b, id, settings).map(content => new Set(content));
	const only = (one, other) => [...one].filter(text => !other.has(text)).slice(0, 2).map(text => text.slice(0, 400));
	return [`${nameOf(id)}:`, ...only(x, y).map(text => `  - ${text}`), ...only(y, x).map(text => `  + ${text}`)].join('\n');
}

function main(args) {
	const options = {}, paths = [];

	for (let i = 0; i < args.length; i++) {
		if (args[i].startsWith('--')) options[args[i].slice(2)] = args[++i];
		else paths.push(args[i]);
	}

	const [old, fresh, again] = [...paths, options.again].filter(Boolean).map(path => readArchive(readFileSync(path)));
	const rows = [['舊 → 新', compareArchives(old, fresh)], ...again ? [['舊 → 舊再切一次', compareArchives(old, again)]] : []];
	const [, result] = rows[0];
	const unstable = again ? rows[1][1] : null;
	const about = differencesOf(old, fresh);
	const isVector = old.header.tileType === TileType.Mvt;
	const layer = options.layer ? countLayer(fresh, options.layer) : null;
	const [allowed, most] = options['may-differ']?.split(':') ?? [];
	const listOf = name => isVector ? options[name]?.split(',') ?? [] : [];
	const keys = listOf('new-key').map(text => text.split('/')).filter(pair => !hasKey(old, ...pair));
	const layers = listOf('new-layer').filter(name => !hasLayer(old, name));
	const changed = listOf('changed-layer').filter(Boolean), unnumbered = changed.length > 0;
	const isNew = keys.length + layers.length > 0;
	// what is left to explain once the new tags and layers, the layers with changed rules and the numbers of the sea are
	const rest = isNew || unnumbered ? differentBeyond(old, fresh, result.different, changed, keys, layers, unnumbered) : result.different;
	const beyond = allowed && isVector ? differentBeyond(old, fresh, rest, [allowed, ...changed], keys, layers) : rest;
	const more = layers.length || changed.length ? holdingMore(fresh, result.added, [...layers, ...changed]) : result.added;
	const gone = changed.length ? holdingMore(old, result.missing, changed) : result.missing;
	const news = [...keys.map(([layer, key]) => `\`${layer}\` 層新增的 \`${key}\``), ...layers.map(name => `新圖層 \`${name}\``)];
	const isGood = isSame({different: beyond, added: more, missing: gone}) && !(rest.length > most) && (!unstable || isSame(unstable));
	const touched = [...result.different, ...result.added, ...result.missing];
	const ofChanged = changed.length ? changesByLayer(old, fresh, touched) : {};
	const renumbered = unnumbered ? renumberedOnly(old, fresh, result.different) : [];
	const listed = changed.filter(name => ofChanged[name]).map(name => `登記改過的 \`${name}\` 層`);
	const expected = [rest.length ? `\`${allowed}\` 層` : '', result.different.length > rest.length || result.added.length > more.length ? news.join('、') : '',
		...listed, renumbered.length ? '海面的流水編號' : ''].filter(Boolean);
	const verdict = !isGood ? '有差異' : expected.length ? `只差 ${expected.join('、')}` : '零差異';
	const lines = [
		`### ${options.title ?? paths.join(' → ')}：${verdict}`,
		'',
		`舊 ${old.tiles.size} 格，新 ${fresh.tiles.size} 格。`,
		'',
		'| 比對 | 位元組相同 | 只有壓縮不同 | 只有順序不同 | 內容不同 | 少了 | 多了 |',
		'|---|---|---|---|---|---|---|',
		...rows.map(([name, r]) => `| ${name} | ${r.bytes} | ${r.packing} | ${r.order} | ${r.different.length} | ${r.missing.length} | ${r.added.length} |`),
		'',
		about.length ? `檔頭與說明的差別：\n\n${about.map(line => `- ${line}`).join('\n')}` : '檔頭與說明相同。'
	];

	for (const [name, r] of rows) {
		for (const [what, ids] of [['內容不同', r.different], ['少了', r.missing], ['多了', r.added]]) {
			if (ids.length) lines.push('', `${name}，${what}：${some(ids)}`);
		}
	}

	if (isNew || unnumbered) {
		const known = unnumbered ? `只差登記的（${[...news, ...changed.map(name => `改過的 \`${name}\``), '海面的流水編號'].join('、')}）` : `只多了${news.join('、')}（舊的還沒有）`;
		lines.push('', `${result.different.length - rest.length} 格${known}；其他內容不同的還有 ${rest.length} 格${rest.length ? `（${some(rest)}）` : ''}。`);
		if (result.added.length) lines.push('', `多出來的 ${result.added.length} 格，有別的東西的 ${more.length} 格。`);
		if (unnumbered && result.missing.length) lines.push('', `少了的 ${result.missing.length} 格，有別的東西的 ${gone.length} 格。`);
	}

	const without = unnumbered ? `\`${allowed}\` 層和登記改過的 ${changed.map(name => `\`${name}\``).join('、')}` : `\`${allowed}\` 層`;
	if (allowed) lines.push('', `不算 ${without}，內容不同的格子：${beyond.length}${beyond.length ? `（${some(beyond)}）` : ''}。${unnumbered ? `\`${allowed}\` 層` : '這一層'}最多容許 ${most} 格不同。`);

	if (unnumbered) {
		lines.push('', '這次規則改過、不擋的圖層（`tools/map/new.sh`，線上換成新地圖後要清空）：', '', '| 圖層 | 格 | 消失 | 新增 |', '|---|---|---|---|',
			...changed.map(name => {
				const {tiles, gone, come} = ofChanged[name] ?? {tiles: 0, gone: 0, come: 0};
				return `| \`${name}\` | ${tiles} | ${gone} | ${come} |`;
			}));
		const moved = changesByLayer(old, fresh, result.different, {unnumbered}).water?.tiles ?? 0;
		lines.push('', `海面只差流水編號（不算）：${renumbered.length} 格。海面形狀或標籤真的變了：${moved} 格。`);
		const blocked = [...new Set([...beyond, ...more, ...gone])];
		if (blocked.length) {
			const byLayer = changesByLayer(old, fresh, blocked, {names: [allowed, ...changed], added: keys, layers, unnumbered});
			lines.push('', `**登記以外還不同的圖層**：${Object.entries(byLayer).map(([name, {tiles, gone, come}]) => `\`${name}\` ${tiles} 格（消失 ${gone}、新增 ${come}）`).join('、')}`);
		}
	}

	if (unstable) {
		const own = new Set(unstable.different);
		lines.push('', `舊工具自己兩次就不同的格子：${own.size}；新的不同而舊的兩次相同：${result.different.filter(id => !own.has(id)).length}。`);
	}

	if (isVector && result.different.length && options['added-from']) {
		const {tiles, layers} = changesBeyondNumbers(old, fresh, result.different, Number(options['added-from']));
		lines.push('', `其中 ${result.different.length - tiles} 格只有流水編號不同（補的房子、海面），**內容真的變了的有 ${tiles} 格**：`, '', '| 圖層 | 格 | 消失 | 新增 |', '|---|---|---|---|',
			...Object.entries(layers).map(([name, {tiles, gone, come}]) => `| \`${name}\` | ${tiles} | ${gone} | ${come} |`));
	}

	if (isVector && result.different.length) {
		lines.push('', `差在哪些圖層（兩邊不一樣的物件數）：${layersOf(old, fresh, result.different)}`);
		// with a list, what stops the cut is to be read, not what may differ
		const [shown, settings] = unnumbered && beyond.length ? [beyond, {names: [allowed, ...changed], added: keys, layers, unnumbered}] : [result.different, {}];
		lines.push('', '```', ...shown.slice(0, 5).map(id => detail(old, fresh, id, settings)), '```');
	}

	if (layer) {
		const found = [...layer].sort(([a], [b]) => a - b).map(([zoom, {tiles, things}]) => `第 ${zoom} 級 ${tiles} 格、${things} 個物件`);
		lines.push('', `新圖磚的 \`${options.layer}\` 層：${found.join('；') || '**沒有**'}。`);
	}

	const text = lines.join('\n') + '\n';
	console.log(text);
	if (options.out) appendFileSync(options.out, text + '\n');
	if (!isGood || layer?.size === 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
