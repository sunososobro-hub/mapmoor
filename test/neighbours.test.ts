import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import type { NeighbourRule, NeighbourTile, Surroundings } from '../src/neighbours.ts';
import type { VectorArea, VectorFeatureCollection, VectorPolyline } from '../src/vector.js';
import { load } from './built.ts';

const api = load();
const Size = 40075016.68 / 65536, Units = 4096;
type Point = [number, number];
type World = { lines: { id: number, descriptor: object, points: Point[] }[], areas: { id: number, type: string, points: Point[] }[] };

// A made-up land, in units (x to the east, z to the south, as map tiles count), cut into tiles as the real ones are: with 64 units more all around
const Edge = 64;
const Row = 28000;
const node = (x: number, y: number) => ({ type: 'node' as const, x, y, rotation: 0, osmReference: null as any, descriptor: null as any });
const toNodes = (points: Point[], tx: number, ty: number) => points.map(([x, y]) => node(Size - (y - ty * Units) / Units * Size, (x - tx * Units) / Units * Size));

function clip(points: Point[], tx: number, ty: number): Point[][] {
	const low = [tx * Units - Edge, ty * Units - Edge], high = [(tx + 1) * Units + Edge, (ty + 1) * Units + Edge];
	const parts: Point[][] = [];
	for (let i = 1; i < points.length; i++) {
		const [a, b] = [points[i - 1], points[i]];
		let from = 0, to = 1;
		for (const k of [0, 1]) {
			const d = b[k] - a[k];
			if (d === 0) { if (a[k] < low[k] || a[k] > high[k]) from = 2; continue; }
			const [s, t] = [(low[k] - a[k]) / d, (high[k] - a[k]) / d].sort((p, q) => p - q);
			from = Math.max(from, s); to = Math.min(to, t);
		}
		if (from >= to) continue;
		const at = (t: number): Point => t === 0 ? a : t === 1 ? b : [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t)];
		const last = parts[parts.length - 1];
		if (last && from === 0 && last[last.length - 1] === a) last.push(at(to)); else parts.push([at(from), at(to)]);
	}
	return parts;
}

const cutTile = ({ lines, areas }: World, tx: number, ty: number): VectorFeatureCollection => ({
	nodes: [],
	polylines: lines.flatMap(({ id, descriptor, points }) => clip(points, tx, ty).map(part =>
		({ type: 'polyline', osmReference: { type: 2, id }, descriptor: { ...descriptor }, nodes: toNodes(part, tx, ty) }) as VectorPolyline)),
	// houses are small: a tile has all of one that touches it
	areas: areas.filter(({ points }) => [0, 1].every(k => {
		const values = points.map(p => p[k]), low = (k ? ty : tx) * Units;
		return Math.max(...values) >= low - Edge && Math.min(...values) <= low + Units + Edge;
	})).map(({ id, type, points }) => ({ type: 'area', osmReference: { type: 2, id }, descriptor: { type }, rings: [{ type: 1, nodes: toNodes([...points, points[0]], tx, ty) }] }) as VectorArea)
});

const Around = [-1, 0, 1].flatMap(dy => [-1, 0, 1].map(dx => [dx, dy])).filter(([dx, dy]) => dx || dy);
function judge(world: World, tx: number, ty: number, { all = false, rules }: { all?: boolean, rules?: NeighbourRule[] } = {}): VectorPolyline[] {
	const map = cutTile(world, tx, ty), own: Surroundings = api.getSurroundings(map);
	const asked: number[][] = all ? Around : api.getTilesToAsk(own, Row + ty, rules);
	const around: NeighbourTile[] = asked.map(([dx, dy]) => ({ dx, dy, surroundings: api.getSurroundings(cutTile(world, tx + dx, ty + dy)) }));
	return api.typeLines(map, Row + ty, all ? around.reverse() : around, { own, rules });
}

const M = Units / Size * Math.cosh(Math.PI * (1 - (Row + 0.5) / 32768));   // units a meter
const m = (points: Point[]): Point[] => points.map(([x, y]) => [Math.round(1000 + x * M), Math.round(1000 + y * M)]);
const stream = (points: Point[], more: object = {}, id = 1) => ({ id, descriptor: { type: 'waterway', waterwayType: 'stream', width: 2, ...more }, points: m(points) });
const road = (points: Point[], id = 50) => ({ id, descriptor: { type: 'path', pathType: 'roadway', width: 6 }, points: m(points) });
const house = (x: number, y: number, id: number) => ({ id, type: 'building', points: m([[x, y], [x + 8, y], [x + 8, y + 8], [x, y + 8]]) });
/** Houses on both sides of a line that runs east */
const village = (from: number, to: number) => Array.from({ length: Math.ceil((to - from) / 12) }, (_, i) => [house(from + i * 12, 5, 100 + i * 2), house(from + i * 12, -13, 101 + i * 2)]).flat();
const types = (lines: VectorPolyline[]) => lines.map(({ descriptor }) => descriptor.judged?.type ?? null);
const getEast = ({ y }: { y: number }) => (y / Size * Units - 1000) / M;

test('a stream that comes down into a village is a ditch from there on', () => {
	const lines = judge({ lines: [stream([[0, 0], [300, 0]])], areas: village(200, 300) }, 0, 0);
	assert.deepEqual(types(lines), ['stream', 'ditch']);
	const [wild, ditch] = lines, at = getEast(wild.nodes[wild.nodes.length - 1]);
	assert.ok(at > 150 && at < 205, `turns at ${at} m`);
	assert.deepEqual([ditch.nodes[0].x, ditch.nodes[0].y], [wild.nodes[wild.nodes.length - 1].x, wild.nodes[wild.nodes.length - 1].y], 'without a gap');
	assert.deepEqual([wild.descriptor.width, ditch.descriptor.width, ditch.descriptor.judged!.waterDepth], [2, 1.2, 0.2]);
	assert.ok(ditch.descriptor.judged!.confidence > 0.5);
	assert.equal(ditch.osmReference.id, 1);
});

test('a stream in the hills stays one, also along a road, under it and past a single farm', () => {
	const wood = { id: 9, type: 'forest', points: m([[-200, -200], [500, -200], [500, 200], [-200, 200]]) };
	const world = (more: Partial<World>): World => ({ lines: [stream([[0, 0], [300, 0]]), ...more.lines ?? []], areas: more.areas ?? [] });
	assert.deepEqual(types(judge(world({}), 0, 0)), ['stream']);
	assert.deepEqual(types(judge(world({ areas: [wood] }), 0, 0)), ['stream']);
	assert.deepEqual(types(judge(world({ lines: [road([[0, 7], [300, 7]])] }), 0, 0)), ['stream', null]);
	assert.deepEqual(types(judge(world({ areas: [house(150, 25, 7)] }), 0, 0)), ['stream']);
	const cut = { lines: [stream([[0, 0], [140, 0]]), stream([[152, 0], [300, 0]], {}, 2), road([[146, -100], [146, 100]])], areas: [wood] };
	assert.deepEqual(types(judge(cut, 0, 0)), ['stream', 'stream', null]);
});

test('a pipe under a road takes the ditch across, a gap without a road does not', () => {
	// houses only before the road; after it the line goes on in the open
	const world = (roads: World['lines']): World => ({ lines: [stream([[0, 0], [140, 0]]), stream([[152, 0], [300, 0]], {}, 2), ...roads], areas: village(20, 134) });
	const after = (lines: VectorPolyline[]) => lines.filter(l => l.osmReference.id === 2).filter(l => l.descriptor.judged!.type === 'ditch')
		.reduce((sum, { nodes }) => sum + getEast(nodes[nodes.length - 1]) - getEast(nodes[0]), 0);
	const [piped, open] = [after(judge(world([road([[146, -100], [146, 100]])]), 0, 0)), after(judge(world([]), 0, 0))];
	assert.ok(piped > 15, `${piped} m after the pipe`);
	assert.ok(open < piped, `${open} m without`);
});

test('what the map says already is left alone', () => {
	const areas = village(0, 300);
	for (const [waterwayType, width] of [['river', 10], ['canal', 8], ['ditch', 1], ['drain', 1]] as const) {
		const lines = judge({ lines: [stream([[0, 0], [300, 0]], { waterwayType, width })], areas }, 0, 0);
		assert.equal(lines.length, 1);
		assert.equal(lines[0].descriptor.judged, undefined, waterwayType);
		assert.equal(lines[0].descriptor.width, width);
	}
	assert.deepEqual(types(judge({ lines: [stream([[0, 0], [300, 0]], { width: 9, hasMappedWidth: true })], areas }, 0, 0)), [null], 'a wide one');
	const [ditch] = judge({ lines: [stream([[0, 0], [300, 0]], { width: 3, hasMappedWidth: true })], areas }, 0, 0);
	assert.deepEqual([ditch.descriptor.judged!.type, ditch.descriptor.width], ['ditch', 3]);
});

test('a path is paved in the village and bare earth outside; one with a surface is as the map says', () => {
	const path = (more: object = {}) => ({ id: 1, descriptor: { type: 'path', pathType: 'footway', pathClass: 'path', width: 2, ...more }, points: m([[0, 0], [300, 0]]) });
	const world = (line: World['lines'][number]) => ({ lines: [line], areas: village(200, 300) });
	const lines = judge(world(path()), 0, 0);
	assert.deepEqual(types(lines), ['trail', 'paved']);
	assert.deepEqual(lines.map(l => l.descriptor.material), ['soil', undefined]);
	assert.deepEqual(types(judge(world(path({ surface: 'concrete' })), 0, 0)), [null]);
	assert.deepEqual(types(judge(world(path({ pathClass: 'pedestrian' })), 0, 0)), [null]);
});

test('a rule of a game is one more row', () => {
	const rule: NeighbourRule = {
		name: 'towpath', kind: 'path', judged: ['path'], evidence: [{ near: 'waterway', full: 3, none: 12, weight: 1 }], window: 20, threshold: 0.5,
		first: { type: 'towpath', material: 'gravel' }, second: { type: 'other' }
	};
	const path = { id: 2, descriptor: { type: 'path', pathType: 'footway', pathClass: 'path', width: 2 }, points: m([[0, 3], [150, 3], [150, 150]]) };
	assert.deepEqual(types(judge({ lines: [stream([[0, 0], [300, 0]]), path], areas: [] }, 0, 0, { rules: [rule] })), [null, 'towpath', 'other']);
	assert.equal(api.getReach(rule), 32);
});

test('nothing to judge: the same list, and no tile is asked for', () => {
	const map = cutTile({ lines: [road([[0, 0], [900, 0]])], areas: village(0, 100) }, 0, 0);
	assert.equal(api.typeLines(map, Row), map.polylines);
	assert.deepEqual(api.getTilesToAsk(api.getSurroundings(map), Row), []);
});

/** Streams, paths, roads and houses thrown over 3 x 3 tiles */
function throwWorld(seed: number): World {
	const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
	const walk = (steps: number, step: number): Point[] => {
		let [x, y, way] = [random() * 3 * Units, random() * 3 * Units, random() * 7];
		return Array.from({ length: steps }, () => { way += random() - 0.5; x += Math.cos(way) * step; y += Math.sin(way) * step; return [Math.round(x), Math.round(y)]; });
	};
	const lines: World['lines'] = [], areas: World['areas'] = [];
	for (let i = 0; i < 9; i++) lines.push({ id: 200 + i, descriptor: { type: 'path', pathType: 'roadway', width: 6 }, points: walk(30, 300) });
	for (let i = 0; i < 10; i++) {
		const line = walk(40, 170), hole = 5 + Math.floor(random() * 25);
		lines.push({ id: 300 + i, descriptor: { type: 'waterway', waterwayType: 'stream', width: 2 }, points: line.slice(0, hole) });
		lines.push({ id: 400 + i, descriptor: { type: 'waterway', waterwayType: random() < 0.3 ? 'ditch' : 'stream', width: 2 }, points: line.slice(hole - (random() < 0.5 ? 1 : 0)) });
		lines.push({ id: 500 + i, descriptor: { type: 'path', pathType: 'footway', pathClass: 'path', width: 2 }, points: walk(30, 200) });
	}
	for (let i = 0; i < 25; i++) {
		const [cx, cy] = [random() * 3 * Units, random() * 3 * Units];
		for (let j = 0; j < 14; j++) {
			const [x, y] = [cx, cy].map(v => Math.round(v + (random() - 0.5) * 900));
			areas.push({ id: 1000 + i * 20 + j, type: 'building', points: [[x, y], [x + 55, y + 8], [x + 47, y + 63], [x - 8, y + 55]] });
		}
	}
	return { lines, areas };
}

test('the tiles asked for are enough: with all eight, in another order, the answer is the same to the last digit', () => {
	let judged = 0, asked = 0;
	for (let seed = 1; seed <= 12; seed++) {
		const world = throwWorld(seed);
		const some = judge(world, 1, 1), all = judge(world, 1, 1, { all: true });
		assert.deepEqual(some, all, `seed ${seed}`);
		judged += some.filter(l => l.descriptor.judged).length;
		asked += api.getTilesToAsk(api.getSurroundings(cutTile(world, 1, 1)), Row + 1).length;
	}
	assert.ok(judged > 100 && asked < 96, `${judged} judged, ${asked} asked`);
});

/** What a list of lines says about a place of an object */
function typeAt(lines: VectorPolyline[], id: number, x: number, y: number): string | undefined {
	let best = 0.6, type;
	for (const { osmReference, descriptor, nodes } of lines) {
		if (osmReference.id !== id || !descriptor.judged) continue;
		for (let i = 1; i < nodes.length; i++) {
			const [a, b] = [nodes[i - 1], nodes[i]], dx = b.x - a.x, dy = b.y - a.y;
			const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
			const far = Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
			if (far < best) [best, type] = [far, descriptor.judged.type];
		}
	}
	return type;
}

test('where the map is cut makes no difference: a tile shifted by half its size says the same', () => {
	let same = 0, other = 0;
	for (let seed = 1; seed <= 8; seed++) {
		const world = throwWorld(seed), half = Units / 2;
		const move = (points: Point[]): Point[] => points.map(([x, y]) => [x + half, y]);
		const shifted: World = { lines: world.lines.map(l => ({ ...l, points: move(l.points) })), areas: world.areas.map(a => ({ ...a, points: move(a.points) })) };
		const here = judge(world, 1, 1), [left, right] = [judge(shifted, 1, 1), judge(shifted, 2, 1)];
		for (const { nodes, osmReference: { id }, descriptor } of here) {
			if (!descriptor.judged) continue;
			for (let i = 1; i < nodes.length; i++) {
				const [x, y] = [(nodes[i - 1].x + nodes[i].x) / 2, (nodes[i - 1].y + nodes[i].y) / 2];
				if (x < 0 || x > Size || y < 0 || y > Size) continue;
				const type = y < Size / 2 ? typeAt(left, id, x, y + Size / 2) : typeAt(right, id, x, y - Size / 2);
				type === descriptor.judged.type ? same++ : other++;
			}
		}
	}
	assert.ok(same > 400, `${same} places`);
	// the new edge can turn a corner by a unit, which may move a borderline stretch: no more than that
	assert.ok(other <= same * 0.01, `${other} of ${same + other} differ`);
});

// Real tiles, made by docs/n1/fixtures.mjs. © OpenStreetMap contributors, ODbL
const read = async (x: number, y: number, types?: string[]) => {
	const file = new URL(`fixtures/neighbours/${x}_${y}.pbf`, import.meta.url);
	if (!existsSync(file)) return null;
	const reader = api.createVectorTileReader(async () => new Uint8Array(readFileSync(file)).buffer);
	const map: VectorFeatureCollection = await (types ? reader.getFeaturesOfTypes(x, y, 16, types) : reader.getCollection({ x, y, zoom: 16 }));
	for (const n of [...map.polylines.flatMap(l => l.nodes), ...map.areas.flatMap(a => a.rings.flatMap(r => r.nodes))]) [n.x, n.y] = [Size - n.y, n.x];
	return map;
};
async function judgeReal(x: number, y: number): Promise<VectorPolyline[]> {
	const map = (await read(x, y))!, around: NeighbourTile[] = [];
	for (const [dx, dy] of api.getTilesToAsk(api.getSurroundings(map), y)) {
		const next = await read(x + dx, y + dy, api.getNeighbourTileTypes());
		if (next) around.push({ dx, dy, surroundings: api.getSurroundings(next) });
	}
	return api.typeLines(map, y, around);
}
const of = (lines: VectorPolyline[], id: number) => lines.filter(l => l.osmReference.id === id).map(l => l.descriptor.judged?.type ?? l.descriptor.waterwayType);

test('Green Island: the stream comes down from the hills, is a ditch between the houses, and still one past the road', async () => {
	const [hill, town] = [await judgeReal(54882, 28531), await judgeReal(54881, 28531)];
	assert.deepEqual(of(town, 494700756), ['ditch'], 'the way beside the houses');
	assert.deepEqual(of(town, 1271736895), ['ditch', 'stream'], 'across the culvert 1271736896, then open land down to the sea');
	assert.deepEqual(of(hill, 494700756), ['stream', 'ditch']);
});

test('a stream in the hills of Wulai and a canal in Fengyuan stay what they are', async () => {
	const hills = (await judgeReal(54894, 28100)).filter(l => l.descriptor.type === 'waterway');
	assert.ok(hills.length > 2 && hills.every(l => l.descriptor.judged!.type === 'stream' && l.descriptor.width === 2));
	const canal = (await judgeReal(54744, 28214)).filter(l => l.descriptor.waterwayType === 'canal');
	assert.ok(canal.length > 0 && canal.every(l => !l.descriptor.judged && l.descriptor.width === 8));
});

test('a tile asked for as a neighbour has all that counts of the whole tile', async () => {
	for (const name of ['54821_28082', '54894_28055', '58029_25847']) {
		const [x, y] = name.split('_').map(Number), data = readFileSync(new URL(`fixtures/${name}.pbf`, import.meta.url));
		const reader = api.createVectorTileReader(async () => new Uint8Array(data).buffer);
		const strip = ({ shapes }: any) => JSON.stringify({ lines: shapes.lines.map(({ index, ...line }: any) => line), areas: shapes.areas });
		assert.equal(strip(api.getSurroundings(await reader.getFeaturesOfTypes(x, y, 16, api.getNeighbourTileTypes()))), strip(api.getSurroundings(await reader.getCollection({ x, y, zoom: 16 }))), name);
	}
});

// Drains that no house tells (#171): `roadDrain` and `mappedDrain`, which a game has to ask for
const drains: NeighbourRule[] = api.getSurroundingRules().filter(({ name }: NeighbourRule) => ['roadDrain', 'mappedDrain'].includes(name));
/** The height of a place, in units from the corner of tile 0/0 */
type Land = (x: number, y: number) => number;
async function judgeOn(world: World, land: Land | null, tx = 0, ty = 0, { all = false, rules = drains }: { all?: boolean, rules?: NeighbourRule[] } = {}): Promise<VectorPolyline[]> {
	const map = cutTile(world, tx, ty), own: Surroundings = api.getSurroundings(map);
	const around: NeighbourTile[] = (all ? Around : api.getTilesToAsk(own, Row + ty, rules)).map(([dx, dy]: number[]) => ({ dx, dy, surroundings: api.getSurroundings(cutTile(world, tx + dx, ty + dy)) }));
	const measured = land && await api.measureLand(own, Row + ty, rules, async (at: Float64Array) =>
		Float64Array.from({ length: at.length / 2 }, (_, i) => land((at[i * 2 + 1] / Size + tx) * Units, (1 - at[i * 2] / Size + ty) * Units)));
	return api.typeLines(map, Row + ty, around, { own, rules, land: measured });
}
const mainRoad = (points: Point[], more: object = {}, id = 50) => ({ id, descriptor: { type: 'path', pathType: 'roadway', roadClass: 'primary', width: 10, ...more }, points: m(points) });
const flat: Land = () => 7, hill: Land = x => 40 + x / M * 0.2;
const typesOn = async (lines: World['lines'], land: Land | null = flat, areas: World['areas'] = []) => types((await judgeOn({ lines, areas }, land)).filter(l => l.descriptor.type === 'waterway'));

test('a stream along a main road, straight and on flat land, is a ditch though no house is near', async () => {
	const water = stream([[0, 0], [180, 0]]), primary = mainRoad([[-60, 14], [240, 14]]);
	assert.deepEqual(await typesOn([water, primary]), ['ditch']);
	const [line] = await judgeOn({ lines: [water, primary], areas: [] }, flat);
	assert.equal(line.descriptor.width, 1.2);
	assert.equal(line.descriptor.judged!.rule, 'roadDrain');
	assert.deepEqual(types(judge({ lines: [water, primary], areas: [] }, 0, 0)).slice(0, 1), ['stream'], 'the rule there was says so still');
	assert.deepEqual(await typesOn([water, primary], hill), ['stream'], 'in the hills roads run along streams');
	assert.deepEqual(await typesOn([water, primary], null), ['stream'], 'nobody says that the land is flat');
	assert.deepEqual(await typesOn([water, primary], () => NaN), ['stream']);
	assert.deepEqual(await typesOn([water, mainRoad([[-60, 14], [240, 14]], { roadClass: 'track' })]), ['stream'], 'a track through the fields');
	assert.deepEqual(await typesOn([water, mainRoad([[-60, 80], [240, 80]])]), ['stream'], 'too far');
	assert.deepEqual(await typesOn([water, mainRoad([[90, -100], [90, 100]])]), ['stream'], 'one that only crosses');
	const winding = Array.from({ length: 19 }, (_, i): Point => [i * 10, Math.sin(i * 1.3) * 16]);
	assert.deepEqual(await typesOn([stream(winding), primary]), ['stream']);
});

test('under a viaduct as well, and what is joined to a drain', async () => {
	const water = stream([[0, 0], [180, 0]]);
	const viaduct = { id: 51, descriptor: { type: 'bridge', width: 12 }, points: m([[-60, 5], [240, 5]]) };
	assert.deepEqual(await typesOn([water, viaduct]), ['ditch']);
	assert.deepEqual(await typesOn([water, { ...viaduct, points: m([[90, -60], [90, 60]]) }]), ['stream'], 'a bridge over it');
	const joined = await typesOn([stream([[0, 0], [300, 0]]), stream([[300, 0], [600, 0]], { waterwayType: 'drain', width: 1 }, 2), mainRoad([[310, 8], [600, 8]], { roadClass: 'residential' })]);
	assert.deepEqual(joined, ['stream', 'ditch', 'ditch'], 'the last of it goes with the drain');
});

test('each of the tags: a ditch and a drain are of concrete near roads and houses, of earth in the fields; a canal is left alone', async () => {
	for (const waterwayType of ['ditch', 'drain']) {
		const line = stream([[0, 0], [200, 0]], { waterwayType, width: 1 });
		assert.deepEqual(await typesOn([line]), ['earthDitch'], waterwayType);
		assert.deepEqual(await typesOn([line, mainRoad([[-60, 9], [260, 9]], { roadClass: 'track', width: 4 })]), ['ditch'], waterwayType);
		assert.deepEqual(await typesOn([line, mainRoad([[-60, 9], [260, 9]])], hill), ['ditch'], 'the map says it is no stream');
		assert.deepEqual(await typesOn([{ ...line, descriptor: { ...line.descriptor, width: 6, hasMappedWidth: true } }]), [null], 'too wide');
		const [mapped] = await judgeOn({ lines: [{ ...line, descriptor: { ...line.descriptor, width: 3, hasMappedWidth: true } }, mainRoad([[-60, 9], [260, 9]])], areas: [] }, flat);
		assert.equal(mapped.descriptor.width, 3, 'the width of the map stays');
	}
	assert.deepEqual(await typesOn([stream([[0, 0], [200, 0]], { waterwayType: 'canal', width: 8 }), mainRoad([[-60, 9], [260, 9]])]), [null]);
});

test('a canal and a wide drain are channels, but where the map draws their water', async () => {
	const channels = api.getSurroundingRules().filter(({ name }: NeighbourRule) => ['roadDrain', 'mappedDrain', 'channel'].includes(name));
	const ask = async (more: object, areas: World['areas'] = []) => (await judgeOn({ lines: [stream([[0, 0], [200, 0]], more)], areas }, flat, 0, 0, { rules: channels })).map(({ descriptor: d }) => [d.judged?.type ?? null, d.width]);
	assert.deepEqual(await ask({ waterwayType: 'canal', width: 8 }), [['channel', 4]]);
	assert.deepEqual(await ask({ waterwayType: 'canal', width: 6, hasMappedWidth: true }), [['channel', 6]]);
	assert.deepEqual(await ask({ waterwayType: 'drain', width: 7, hasMappedWidth: true }), [['channel', 7]]);
	assert.deepEqual(await ask({ waterwayType: 'drain', width: 1 }), [['earthDitch', 1]]);
	assert.deepEqual(await ask({ waterwayType: 'canal', width: 30, hasMappedWidth: true }), [[null, 30]]);
	assert.deepEqual(await ask({ waterwayType: 'canal', width: 8 }, [{ id: 9, type: 'water', points: m([[-50, -6], [250, -6], [250, 6], [-50, 6]]) }]), [[null, 8]]);
});

test('a short rest beside a ditch goes with it, a long one does not', async () => {
	const ask = async (to: number, stub: number) => types(await judgeOn({
		lines: [stream([[0, 0], [to, 0]], { waterwayType: 'drain', width: 1 }), mainRoad([[-60, 8], [140, 8]], { roadClass: 'residential' })], areas: []
	}, flat, 0, 0, { rules: api.adjustRules(drains, { mappedDrain: { stub } }) })).slice(0, -1);
	assert.deepEqual([await ask(200, 0), await ask(200, 60), await ask(300, 60)], [['ditch', 'earthDitch'], ['ditch'], ['ditch', 'earthDitch']]);
});

test('the clues of several that come together have numbers of their own', () => {
	const [rule] = api.adjustRules(drains, { roadDrain: { stub: 10, evidence: { 'viaduct.flat': { full: 1 }, viaduct: { weight: 0.5 } } } });
	const [viaduct] = rule.evidence.filter(({ name }: any) => name === 'viaduct'), [main] = rule.evidence.filter(({ name }: any) => name === 'mainRoad');
	assert.deepEqual([rule.stub, viaduct.weight, viaduct.all.find((one: any) => one.flat).full, main.all.find((one: any) => one.flat).full], [10, 0.5, 1, 4]);
	assert.throws(() => api.adjustRules(drains, { roadDrain: { evidence: { 'viaduct.near': { full: 1 } } } }), /no evidence viaduct.near/);
});

test('the new rules: the tiles asked for are enough, and two tiles agree about a line over their edge', async () => {
	let same = 0, other = 0, ditches = 0;
	for (let seed = 1; seed <= 12; seed++) {
		const world = throwWorld(seed), half = Units / 2;
		const classes = ['primary', 'tertiary', 'service'], names = ['stream', 'ditch', 'drain'];
		world.lines.forEach((l, i) => {
			if (l.id >= 300 && l.id < 500) l.descriptor = { ...l.descriptor, waterwayType: names[i % 3] };
			else if (l.id < 300) l.descriptor = { ...l.descriptor, roadClass: classes[i % 3] };
		});
		// Plains with hills in them
		const land: Land = (x, y) => Math.max(0, Math.sin(x / 1900 + seed) * Math.cos(y / 2300)) * 30;
		assert.deepEqual(await judgeOn(world, land, 1, 1), await judgeOn(world, land, 1, 1, { all: true }), `seed ${seed}`);
		const move = (points: Point[]): Point[] => points.map(([x, y]) => [x + half, y]), moved: Land = (x, y) => land(x - half, y);
		const shifted: World = { lines: world.lines.map(l => ({ ...l, points: move(l.points) })), areas: world.areas.map(a => ({ ...a, points: move(a.points) })) };
		const here = await judgeOn(world, land, 1, 1), [left, right] = [await judgeOn(shifted, moved, 1, 1), await judgeOn(shifted, moved, 2, 1)];
		for (const { nodes, osmReference: { id }, descriptor } of here) {
			if (!descriptor.judged) continue;
			ditches += descriptor.judged.type === 'ditch' ? 1 : 0;
			for (let i = 1; i < nodes.length; i++) {
				const [x, y] = [(nodes[i - 1].x + nodes[i].x) / 2, (nodes[i - 1].y + nodes[i].y) / 2];
				if (x < 0 || x > Size || y < 0 || y > Size) continue;
				(y < Size / 2 ? typeAt(left, id, x, y + Size / 2) : typeAt(right, id, x, y - Size / 2)) === descriptor.judged.type ? same++ : other++;
			}
		}
	}
	assert.ok(same > 400 && ditches > 25, `${same} places, ${ditches} ditches`);
	assert.ok(other <= same * 0.01, `${other} of ${same + other} differ`);
});

// The heights are from the 20 m DTM of the Ministry of the Interior, at the corners of a grid (docs/n1/fixtures.mjs)
const Heights: Record<string, number[]> = JSON.parse(readFileSync(new URL('fixtures/neighbours/heights.json', import.meta.url), 'utf8'));
async function judgeDrains(x: number, y: number): Promise<VectorPolyline[]> {
	const map = (await read(x, y))!, own = api.getSurroundings(map), around: NeighbourTile[] = [];
	for (const [dx, dy] of api.getTilesToAsk(own, y, drains)) {
		const next = await read(x + dx, y + dy, api.getNeighbourTileTypes());
		if (next) around.push({ dx, dy, surroundings: api.getSurroundings(next) });
	}
	const list = Heights[`${x}_${y}`], row = Math.sqrt(list.length), out = (row - 17) / 2;
	const land = await api.measureLand(own, y, drains, async (at: Float64Array) => Array.from({ length: at.length / 2 }, (_, i) => {
		const [m, n] = [at[i * 2], at[i * 2 + 1]].map(v => Math.round(v / Size * 16) + out);
		return m < 0 || n < 0 || m >= row || n >= row ? NaN : list[m * row + n] / 10;
	}));
	return api.typeLines(map, y, around, { own, rules: drains, land });
}

test('Zhunan: the stream along the main road is a ditch, 75 m from the nearest house', async () => {
	const plain = await judgeDrains(54771, 28131), before = await judgeReal(54771, 28131);
	assert.deepEqual([of(before, 978662004), of(plain, 978662004)], [['stream'], ['ditch']]);
	assert.deepEqual(of(before, 978662000), ['ditch'], 'the tag, nothing judged');
	assert.equal(plain.find(l => l.osmReference.id === 978662000)!.descriptor.judged!.type, 'earthDitch', 'in the fields');
	const ditches = [...plain, ...await judgeDrains(54771, 28130)].filter(l => l.osmReference.id === 978661996);
	assert.ok(ditches.length > 0 && ditches.every(l => l.descriptor.judged!.type === 'ditch'), 'beside the road');
});

test('the new rules leave the streams in the hills of Wulai and Wuling, and what Green Island had', async () => {
	for (const [x, y] of [[54894, 28100], [54849, 28189]]) {
		const hills = (await judgeDrains(x, y)).filter(l => l.descriptor.waterwayType === 'stream');
		assert.ok(hills.length > 0 && hills.every(l => l.descriptor.judged!.type === 'stream'), `${x}/${y}`);
	}
	const [hill, town] = [await judgeDrains(54882, 28531), await judgeDrains(54881, 28531)];
	assert.deepEqual([of(town, 494700756), of(town, 1271736895), of(hill, 494700756)], [['ditch'], ['ditch', 'stream'], ['stream', 'ditch']]);
});
