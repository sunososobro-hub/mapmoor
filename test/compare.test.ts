// The comparison of two cuts of the map (tools/map/compare.mjs) has to see what is wrong with a cut, and only that.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gunzipSync, gzipSync} from 'node:zlib';
import {createRequire} from 'node:module';
import {changesBeyondNumbers, changesByLayer, compareArchives, compareTiles, countLayer, differentBeyond, hasKey, hasLayer, holdingMore, readArchive} from '../tools/map/compare.mjs';
import {sizeIn} from '../tools/map/sizes.mjs';

type Pbf = {finish(): Uint8Array; writeVarint(value: number): void};
const require = createRequire(import.meta.url);
const Writer = require('pbf') as new () => Pbf;
const {Tile} = require('../src/vector/providers/pbf/vector_tile.cjs') as {Tile: {write(tile: unknown, pbf: Pbf): void}};

interface Road { id: number; tags: Record<string, object>; geometry: number[] }
const road = (id: number, more: Partial<Road> = {}): Road => ({id, tags: {type: {string_value: 'path'}, width: {double_value: 4}}, geometry: [9, 2, 2, 10, id, 20], ...more});

/** A packed vector tile with one layer */
function tile(roads: Road[], {name = 'highways', level = 9} = {}): Buffer {
	const keys: string[] = [], values: object[] = [];
	const features = roads.map(({id, tags, geometry}) => ({
		id, type: 2, geometry,
		tags: Object.entries(tags).flatMap(([key, value]) => [keys.push(key) - 1, values.push(value) - 1])
	}));
	const pbf = new Writer();
	Tile.write({layers: [{name, version: 2, extent: 4096, keys, values, features}]}, pbf);
	return gzipSync(pbf.finish(), {level});
}

/** A PMTiles file; `runs` are [tile id, how many tiles in a row, bytes]. With leaves: one directory in another */
function archive(runs: [number, number, Buffer][], {leaves = false} = {}): Buffer {
	const directory = (entries: {id: number; run: number; length: number; offset: number}[]): Buffer => {
		const pbf = new Writer();
		pbf.writeVarint(entries.length);
		entries.forEach(({id}, i) => pbf.writeVarint(i ? id - entries[i - 1].id : id));
		for (const {run} of entries) pbf.writeVarint(run);
		for (const {length} of entries) pbf.writeVarint(length);
		for (const {offset} of entries) pbf.writeVarint(offset + 1);
		return gzipSync(pbf.finish());
	};
	let offset = 0;
	const entries = runs.map(([id, run, bytes]) => ({id, run, length: bytes.length, offset: (offset += bytes.length) - bytes.length}));
	const own = directory(entries), leaf = leaves ? own : Buffer.alloc(0);
	const root = leaves ? directory([{id: runs[0][0], run: 0, length: own.length, offset: 0}]) : own;
	const about = gzipSync('{}'), header = Buffer.alloc(127);
	const at = [127, 127 + root.length, 127 + root.length + about.length, 127 + root.length + about.length + leaf.length];
	const count = runs.reduce((sum, [, run]) => sum + run, 0);
	header.write('PMTiles');
	header[7] = 3;
	[at[0], root.length, at[1], about.length, at[2], leaf.length, at[3], offset, count, runs.length, runs.length].forEach((value, i) => header.writeBigUInt64LE(BigInt(value), 8 + i * 8));
	header.set([1, 2, 2, 1, 9, 16], 96);
	return Buffer.concat([header, root, about, leaf, ...runs.map(([, , bytes]) => bytes)]);
}

test('the same things in another order or packed otherwise are the same', () => {
	const own = tile([road(1), road(2)]);
	assert.equal(compareTiles(own, tile([road(1), road(2)])), 'bytes');
	assert.equal(compareTiles(own, tile([road(1), road(2)], {level: 0})), 'packing');
	assert.equal(compareTiles(own, tile([road(2), road(1)])), 'order');
	assert.equal(compareTiles(own, tile([road(1, {tags: {width: {double_value: 4}, type: {string_value: 'path'}}}), road(2)])), 'order');
});

test('anything else is a difference', () => {
	const own = tile([road(1), road(2)]);
	const others = {
		'one is gone': tile([road(1)]),
		'one is there twice': tile([road(1), road(1)]),
		'moved by one': tile([road(1, {geometry: [9, 2, 2, 10, 3, 20]}), road(2)]),
		'another number': tile([road(3, {geometry: road(1).geometry}), road(2)]),
		'another width': tile([road(1, {tags: {type: {string_value: 'path'}, width: {double_value: 5}}}), road(2)]),
		'the width is no decimal any more': tile([road(1, {tags: {type: {string_value: 'path'}, width: {sint_value: 4}}}), road(2)]),
		'no width': tile([road(1, {tags: {type: {string_value: 'path'}}}), road(2)]),
		'another layer': tile([road(1), road(2)], {name: 'water'})
	};

	for (const [what, other] of Object.entries(others)) assert.equal(compareTiles(own, other), 'different', what);
	assert.equal(compareTiles(own, tile([road(2), road(1)]), {isVector: false}), 'different', 'heights have no order');
});

test('every tile of a file is looked at, also those in a row and in leaves', () => {
	const [a, b] = [tile([road(1)]), tile([road(2)])];
	const old = readArchive(archive([[100, 3, a], [200, 1, b]]));
	assert.deepEqual([...old.tiles.keys()], [100, 101, 102, 200]);

	const same = compareArchives(old, readArchive(archive([[100, 3, a], [200, 1, b]], {leaves: true})));
	assert.deepEqual(same, {bytes: 4, packing: 0, order: 0, different: [], missing: [], added: []});

	const bad = compareArchives(old, readArchive(archive([[100, 2, a], [200, 1, a], [201, 1, b]])));
	assert.deepEqual(bad, {bytes: 2, packing: 0, order: 0, different: [200], missing: [102], added: [201]});
});

test('a layer is counted per zoom, and one that is not there shows', () => {
	const own = readArchive(archive([[100, 3, tile([road(1), road(2)], {name: 'bridge'})], [200, 1, tile([road(1)])], [400, 1, tile([road(1)], {name: 'bridge'})]]));
	assert.deepEqual([...countLayer(own, 'bridge')], [[4, {tiles: 3, things: 6}], [5, {tiles: 1, things: 1}]]);
	assert.equal(countLayer(own, 'water').size, 0);
});

test('a layer that may differ hides nothing of the others', () => {
	const pair = (roads: Road[], water: Road[]): Buffer => gzipSync(Buffer.concat([gunzipSync(tile(roads)), gunzipSync(tile(water, {name: 'water'}))]));
	const old = readArchive(archive([[1, 1, pair([road(1)], [road(5)])], [2, 1, pair([road(1)], [road(5)])], [3, 1, pair([road(1)], [road(5)])]]));
	const fresh = readArchive(archive([[1, 1, pair([road(1)], [road(6)])], [2, 1, pair([road(2)], [road(6)])], [3, 1, tile([road(1)])]]));
	const {different} = compareArchives(old, fresh);
	assert.deepEqual(different, [1, 2, 3]);
	assert.deepEqual(differentBeyond(old, fresh, different, 'water'), [2]);
	assert.deepEqual(differentBeyond(old, fresh, different, 'highways'), [1, 2, 3]);
});

test('a tag that is new hides nothing but itself', () => {
	const bridge = (id: number, tags: Record<string, object> = {}, more: Partial<Road> = {}): Road => road(id, {tags: {...road(id).tags, ...tags}, ...more});
	const hung = {'bridge:structure': {string_value: 'suspension'}};
	const [name, added] = [{name: 'bridge'}, ['bridge', 'bridge:structure'] as [string, string]];
	const own = tile([bridge(1), bridge(2)], name);
	const cuts: [string, Buffer, boolean][] = [
		['only the tag', tile([bridge(1, hung), bridge(2)], name), true],
		['and in another order', tile([bridge(2, hung), bridge(1, hung)], name), true],
		['and another width', tile([bridge(1, {...hung, width: {double_value: 5}}), bridge(2)], name), false],
		['and moved', tile([bridge(1, hung, {geometry: [9, 2, 2, 10, 3, 20]}), bridge(2)], name), false],
		['and one is gone', tile([bridge(1, hung)], name), false],
		['another tag', tile([bridge(1, {material: {string_value: 'steel'}}), bridge(2)], name), false],
		['the tag in another layer', tile([road(1, {tags: {...road(1).tags, ...hung}}), road(2)]), false]
	];

	for (const [what, other, isFine] of cuts) {
		const [old, fresh] = [own, other].map(bytes => readArchive(archive([[1, 1, bytes]])));
		assert.deepEqual(differentBeyond(old, fresh, [1], null, added), isFine ? [] : [1], what);
		assert.deepEqual(differentBeyond(old, fresh, [1], null), [1], what);
	}
});

test('once the file itself says that it has the tag, it is not new any more', () => {
	const about = (fields: object): any => ({header: {}, tiles: new Map(), metadata: {vector_layers: [{id: 'water', fields: {'bridge:structure': 'String'}}, {id: 'bridge', fields}]}});
	assert.equal(hasKey(about({width: 'Number'}), 'bridge', 'bridge:structure'), false);
	assert.equal(hasKey(about({width: 'Number', 'bridge:structure': 'String'}), 'bridge', 'bridge:structure'), true);
	assert.equal(hasKey({header: {}, tiles: new Map(), metadata: {}}, 'bridge', 'bridge:structure'), false);
});

test('buildings and water that are only numbered anew are no change; all the rest is', () => {
	const First = 4_000_000_000;
	const house = (way: number, geometry = road(1).geometry): Road => road(way * 10 + 2, {tags: {osmId: {sint_value: way}}, geometry});
	const changes = (name: string, before: Road[], after: Road[]): object => {
		const [a, b] = [before, after].map(things => readArchive(archive([[5, 1, tile(things, {name})]])));
		return changesBeyondNumbers(a, b, compareArchives(a, b).different, First);
	};
	const change = (name: string, gone: number, come: number): object => ({tiles: 1, layers: {[name]: {tiles: 1, gone, come}}});
	const moved = road(2).geometry, sea = {tags: {type: {string_value: 'water'}}, geometry: road(1).geometry};

	assert.deepEqual(changes('buildings', [house(First + 7)], [house(First + 6)]), {tiles: 0, layers: {}});
	assert.deepEqual(changes('water', [road(180, sea)], [road(120, sea)]), {tiles: 0, layers: {}});
	assert.deepEqual(changes('buildings', [house(First + 7)], [house(First + 6), house(First + 8, moved)]), change('buildings', 0, 1));
	assert.deepEqual(changes('buildings', [house(First + 7)], [house(First + 7, moved)]), change('buildings', 1, 1));
	assert.deepEqual(changes('buildings', [house(123)], [house(124)]), change('buildings', 1, 1), 'of OpenStreetMap');
	assert.deepEqual(changes('water', [house(123)], [house(124)]), change('water', 1, 1), 'a pond of OpenStreetMap');
	assert.deepEqual(changes('highways', [road(180, sea)], [road(120, sea)]), change('highways', 1, 1));
});

test('layers that are new hide nothing but themselves, also beside several new tags', () => {
	const pair = (roads: Road[], gates: Road[], name = 'gate'): Buffer => gzipSync(Buffer.concat([gunzipSync(tile(roads)), gunzipSync(tile(gates, {name}))]));
	const named = (id: number, tags: Record<string, object>): Road => road(id, {tags: {...road(id).tags, ...tags}});
	const ref = {string_value: '9'}, keys = [['highways', 'ref'], ['highways', 'name']] as [string, string][];
	const old = readArchive(archive([[1, 1, tile([road(1)])]]));
	const cuts: [string, Buffer, boolean][] = [
		['the layer', pair([road(1)], [road(7)]), true],
		['and the tags', pair([named(1, {ref, name: ref})], [road(7)]), true],
		['and another tag', pair([named(1, {ref, lanes: ref})], [road(7)]), false],
		['and a road is gone', pair([road(2)], [road(7)]), false],
		['another layer', pair([road(1)], [road(7)], 'park'), false]
	];

	for (const [what, bytes, isFine] of cuts) {
		const fresh = readArchive(archive([[1, 1, bytes]]));
		assert.deepEqual(differentBeyond(old, fresh, [1], null, keys, ['gate']), isFine ? [] : [1], what);
	}

	const fresh = readArchive(archive([[1, 1, tile([road(1)], {name: 'gate'})], [2, 1, pair([road(1)], [road(7)])]]));
	assert.deepEqual(holdingMore(fresh, [1, 2], ['gate']), [2], 'a tile that is there for the new layer alone');
	const about = (id: string): any => ({header: {}, tiles: new Map(), metadata: {vector_layers: [{id, fields: {}}]}});
	assert.deepEqual([hasLayer(about('gate'), 'gate'), hasLayer(about('water'), 'gate')], [true, false]);
});

test('what a tag and a layer weigh in a tile', () => {
	const long = {string_value: '中華民國一一六年一月二日'};
	const raw = (roads: Road[], name?: string): Buffer => gunzipSync(tile(roads, {name}));
	const own = raw([road(1, {tags: {...road(1).tags, name: long}}), road(2)]);
	const tag = sizeIn(own, [['highways', 'name']]), layer = sizeIn(Buffer.concat([raw([road(1)]), raw([road(3)], 'gate')]), [['gate']]);
	assert.equal(tag.things, 1);
	assert.ok(tag.bytes > 20 && tag.bytes < 80, String(tag.bytes));
	assert.equal(layer.things, 1);
	assert.ok(layer.bytes > 10, String(layer.bytes));
	assert.deepEqual(sizeIn(raw([road(1)]), [['highways', 'name'], ['gate']]), {bytes: 0, things: 0});
});

/** The check of map.yml itself, as it is run: passes or not, and what it says */
function gate(before: [number, Buffer][], after: [number, Buffer][], ...options: string[]): {passes: boolean; report: string} {
	const folder = mkdtempSync(join(tmpdir(), 'compare-'));
	try {
		const files = [before, after].map((tiles, i) => {
			const file = join(folder, `${i}.pmtiles`);
			writeFileSync(file, archive(tiles.map(([id, bytes]) => [id, 1, bytes])));
			return file;
		});
		const run = spawnSync(process.execPath, [fileURLToPath(new URL('../tools/map/compare.mjs', import.meta.url)), ...files, ...options], {encoding: 'utf8'});
		assert.equal(run.stderr, '');
		return {passes: run.status === 0, report: run.stdout};
	} finally {
		rmSync(folder, {recursive: true, force: true});
	}
}

/** One tile with several layers */
const layered = (layers: Record<string, Road[]>): Buffer => gzipSync(Buffer.concat(Object.entries(layers).map(([name, things]) => gunzipSync(tile(things, {name})))));
const listed = ['--may-differ', 'water:1', '--changed-layer', 'woodType'];
const wood = (id: number): Road => road(id, {tags: {type: {string_value: 'forest'}}});
const sea = (id: number, more: Partial<Road> = {}): Road => road(id, {tags: {type: {string_value: 'water'}}, geometry: [9, 2, 2, 10, 4, 20], ...more});

test('a layer in the list of changed rules may differ, and how much is said', () => {
	const before: [number, Buffer][] = [[1, layered({highways: [road(1)], woodType: [wood(5)]})], [2, layered({woodType: [wood(5)]})], [3, layered({highways: [road(1)]})]];
	// other wood in one tile, a tile that was there for the wood alone is gone, and another is there for it alone
	const after: [number, Buffer][] = [[1, layered({highways: [road(1)], woodType: [wood(6), wood(7)]})], [3, layered({highways: [road(1)]})], [4, layered({woodType: [wood(8)]})]];
	const {passes, report} = gate(before, after, ...listed);
	assert.ok(passes, report);
	assert.match(report, /\| `woodType` \| 3 \| 2 \| 3 \|/);
	assert.match(report, /內容不同的格子：0。/);
	assert.equal(gate(before, after, '--may-differ', 'water:1').passes, false, 'without the list');
	assert.equal(gate(before, after, '--may-differ', 'water:1', '--changed-layer', '').passes, false, 'an empty list is none');
});

test('one thing outside of the list stops the cut, and the layer is named', () => {
	const before: [number, Buffer][] = [[1, layered({highways: [road(1), road(2)], woodType: [wood(5)]})]];
	const after: [number, Buffer][] = [[1, layered({highways: [road(1), road(3)], woodType: [wood(6)]})]];
	const {passes, report} = gate(before, after, ...listed);
	assert.equal(passes, false);
	assert.match(report, /\*\*登記以外還不同的圖層\*\*：`highways` 1 格（消失 1、新增 1）/);

	// added buildings and woods that only have other numbers are a difference here, as ever
	for (const name of ['buildings', 'woodFill']) {
		const house = (way: number): Road => road(way * 10 + 2, {tags: {osmId: {sint_value: way}}, geometry: road(1).geometry});
		assert.equal(gate([[1, layered({[name]: [house(4_000_000_007)]})]], [[1, layered({[name]: [house(4_000_000_006)]})]], ...listed).passes, false, name);
	}

	const own: [number, Buffer] = [1, layered({highways: [road(1)]})];
	assert.equal(gate([own, [2, layered({highways: [road(1)], woodType: [wood(5)]})]], [own], ...listed).passes, false, 'a tile with more than that is gone');
	assert.equal(gate([own], [own, [2, layered({highways: [road(1)], woodType: [wood(5)]})]], ...listed).passes, false, 'a tile with more than that is new');
});

test('water of the coast with other numbers only is no difference with the list; another shape counts up to the limit', () => {
	const pairs = (things: Road[]): [number, Buffer][] => [1, 2, 3].map(id => [id, layered({highways: [road(1)], water: [things[id - 1]]})]);
	const before = pairs([sea(180), sea(182), sea(184)]);

	const numbers = gate(before, pairs([sea(120), sea(122), sea(124)]), '--may-differ', 'water:0', '--changed-layer', 'woodType');
	assert.ok(numbers.passes, numbers.report);
	assert.match(numbers.report, /海面只差流水編號（不算）：3 格。海面形狀或標籤真的變了：0 格。/);
	assert.equal(gate(before, pairs([sea(120), sea(122), sea(124)]), '--may-differ', 'water:0').passes, false, 'without the list they count as before');

	const moved = {geometry: [9, 2, 2, 10, 5, 20]};
	const one = gate(before, pairs([sea(120, moved), sea(122), sea(124)]), ...listed);
	assert.ok(one.passes, one.report);
	assert.match(one.report, /海面形狀或標籤真的變了：1 格。/);
	assert.equal(gate(before, pairs([sea(120, moved), sea(122, moved), sea(124)]), ...listed).passes, false, 'two tiles, at most one');
	assert.equal(gate(before, pairs([sea(120, {tags: {type: {string_value: 'pond'}}}), sea(122, moved), sea(124)]), ...listed).passes, false, 'another tag counts too');
	// a pond of OpenStreetMap has a number of its own: another one is a difference
	const pond = (id: number): Road => road(id, {tags: {type: {string_value: 'water'}, osmId: {sint_value: 9}}});
	assert.equal(gate(pairs([pond(1), pond(2), pond(3)]), pairs([pond(4), pond(5), pond(6)]), ...listed).passes, false);

	const old = readArchive(archive([[1, 1, layered({water: [sea(180)]})]]));
	assert.deepEqual(changesByLayer(old, readArchive(archive([[1, 1, layered({water: [sea(120)]})]])), [1], {unnumbered: true}), {});
});
