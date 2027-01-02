// Town, village or neither (#162), on made-up maps and on the real tiles here. The built code, as a game runs it
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Surroundings } from '../src/neighbours.ts';
import type { Settlement, SettlementMap, SettlementOptions } from '../src/settlement.ts';
import type { StreetOptions, Thing } from '../src/roads.d.ts';
import type { VectorFeatureCollection } from '../src/vector.d.ts';
import { load } from './built.ts';
// @ts-ignore no types
import { materialNumbers } from './roadTile.mjs';

const api: typeof import('../src/mapmoor.ts') = load();
const Size = 40075016.68 / 65536, TileY = 28050, scale = Math.cosh(Math.PI * (1 - (TileY + 0.5) / 32768));
type P = [number, number];
const node = ([x, y]: P): any => ({ type: 'node', osmReference: null, descriptor: null, x, y, rotation: 0 });
const road = (id: number, points: P[], roadClass = 'residential'): any =>
	({ type: 'polyline', osmReference: { type: 2, id }, descriptor: { type: 'path', pathType: 'roadway', roadClass, pathMaterial: 'asphalt', isRoadwayMarked: true, width: 6, lanesForward: 1, lanesBackward: 1 }, nodes: points.map(node) });
const house = (id: number, x: number, z: number, wide = 10): any => ({
	type: 'area', osmReference: { type: 2, id }, descriptor: { type: 'building' },
	rings: [{ type: 1, nodes: ([[x, z], [x + wide, z], [x + wide, z + wide], [x, z + wide], [x, z]] as P[]).map(node) }]
});
/** Everything in the units of the tile; what lies beyond it is on the next one. `at`: how many tiles to the north and to the east */
const cut = (polylines: any[], areas: any[], [north, east]: P = [0, 0]): VectorFeatureCollection => {
	const move = (n: any): any => node([n.x - north * Size, n.y - east * Size]), isNear = (nodes: any[]): boolean => {
		const [xs, zs] = [nodes.map(n => n.x), nodes.map(n => n.y)];
		return Math.max(...xs) > -60 && Math.max(...zs) > -60 && Math.min(...xs) < Size + 60 && Math.min(...zs) < Size + 60;
	};
	return {
		nodes: [], polylines: polylines.map(l => ({ ...l, nodes: l.nodes.map(move) })).filter(l => isNear(l.nodes)),
		areas: areas.map(a => ({ ...a, rings: a.rings.map((r: any) => ({ ...r, nodes: r.nodes.map(move) })) })).filter(a => isNear(a.rings[0].nodes))
	} as VectorFeatureCollection;
};
const Around: P[] = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
/** As a game does it: only the tiles that are asked for */
function judge(polylines: any[], areas: any[], at: P = [0, 0], options: SettlementOptions = {}, all = false): { map: SettlementMap; asked: P[] } {
	const see = (place: P): Surroundings => api.getSurroundings(cut(polylines, areas, place));
	const own = see(at), tileY = TileY - at[0], asked = all ? Around : api.getSettlementTilesToAsk(own, tileY, options);
	return { asked, map: api.getSettlement({ own, tileY, ...options, around: asked.map(([dx, dy]) => ({ dx, dy, surroundings: see([at[0] - dy, at[1] + dx]) })) }) };
}

const streets = (from: P, to: P, apart = 60): any[] => [0, 1].flatMap(way => {
	const lines: any[] = [];
	for (let v = from[way]; v <= to[way]; v += apart) lines.push(road(1000 * (way + 1) + lines.length, way ? [[from[0], v], [to[0], v]] : [[v, from[1]], [v, to[1]]]));
	return lines;
});
const houses = (from: P, to: P, apart = 20, wide = 10): any[] => {
	const list: any[] = [];
	for (let x = from[0]; x < to[0]; x += apart) for (let z = from[1]; z < to[1]; z += apart) list.push(house(5000 + list.length, x + 5, z + 5, wide));
	return list;
};
/** One road to the east, and houses along it */
const main = road(1, [[300, -700], [300, 2000]], 'secondary'), row = (from: number, to: number): any[] =>
	Array.from({ length: Math.floor((to - from) / 15) }, (_, i) => house(100 + i, i % 2 ? 308 : 282, from + i * 15));
const along = (map: SettlementMap, from: number, to: number, x = 300): Settlement[] => {
	const seen: Settlement[] = [];
	for (let z = from; z <= to; z += 5) { const place = map.getAt(x, z); if (seen.at(-1) !== place) seen.push(place); }
	return seen;
};

test('a grid of streets full of houses is a town', () => {
	const { map } = judge(streets([-600, -600], [1200, 1200]), houses([-600, -600], [1200, 1200]));
	assert.deepEqual(along(map, 0, 600), ['town']);
});

test('forty houses in a row along a road are a village, however close they stand', () => {
	const { map } = judge([main], row(0, 600));
	assert.deepEqual(along(map, 50, 550), ['village']);
});

test('a road through empty land, or past a single farm, is in no settlement', () => {
	assert.deepEqual(along(judge([main], []).map, 0, 600), ['none']);
	assert.deepEqual(along(judge([main], [house(1, 310, 300, 30), house(2, 310, 340)]).map, 0, 600), ['none']);
});

test('streets without houses and a few big halls without streets are no town', () => {
	assert.notEqual(judge(streets([-600, -600], [1200, 1200]), []).map.getAt(300, 300), 'town');
	assert.notEqual(judge([main], houses([200, 200], [400, 400], 100, 60)).map.getAt(300, 300), 'town');
});

test('one road from a village into a town changes once, and not where the next tile begins', () => {
	const lines = [main, ...streets([-300, 1050], [900, 2200])], areas = [...row(-200, 1040), ...houses([-300, 1050], [900, 2200])];
	const both = [0, 1].map(east => judge(lines, areas, [0, east]).map);
	assert.deepEqual(along(both[0]!, 0, Size), ['village']);
	assert.deepEqual(along(both[1]!, 0, Size), ['village', 'town']);
});

test('two tiles say the same of the edge between them, and need no more tiles than they ask for', () => {
	const lines = [main, road(2, [[-700, 250], [1300, 320]], 'tertiary'), ...streets([350, 400], [900, 900])], areas = [...row(-300, 400), ...houses([350, 400], [900, 900], 22)];
	const places: P[] = [[0, 0], [0, 1], [1, 0], [1, 1]], maps = new Map(places.map(p => [String(p), judge(lines, areas, p).map]));
	const all = new Map(places.map(p => [String(p), judge(lines, areas, p, {}, true).map]));
	const seen = new Set<Settlement>();
	for (const [line, [north, east]] of lines.flatMap(l => places.map((p): [any, P] => [l, p]))) for (let i = 1; i < line.nodes.length; i++) for (let t = 0; t <= 1; t += 0.002) {
		const [a, b] = [line.nodes[i - 1], line.nodes[i]], [x, z] = [a.x + (b.x - a.x) * t - north * Size, a.y + (b.y - a.y) * t - east * Size];
		if (x < 0 || z < 0 || x > Size || z > Size) continue;
		const one = maps.get(String([north, east]))!;
		seen.add(one.getAt(x, z));
		assert.equal(one.getAt(x, z), all.get(String([north, east]))!.getAt(x, z));
	}
	assert.equal(seen.size, 3, [...seen].join());
	for (let k = 0; k <= 50; k++) {
		const v = k / 50 * Size;
		assert.equal(all.get('0,0')!.getScore(v, Size), all.get('0,1')!.getScore(v, 0));
		assert.equal(all.get('0,0')!.getScore(Size, v), all.get('1,0')!.getScore(0, v));
	}
});

test('in the middle of a city no other tile is asked for, nor where no road is', () => {
	assert.deepEqual(judge(streets([-60, -60], [680, 680]), houses([-60, -60], [680, 680])).asked, []);
	assert.deepEqual(judge([], row(0, 600)).asked, []);
	assert.equal(judge([main], row(0, 600)).asked.length, 8);
});

test('the map\'s own word comes first: a sidewalk, then the use of the land, then what is counted', () => {
	const { map } = judge([main], row(0, 600)), at = (hint: any): Settlement => map.getAt(300, 300, hint);
	assert.equal(at(null), 'village');
	assert.equal(at({ sidewalk: true }), 'town');
	assert.equal(at({ landuse: 'commercial' }), 'town');
	assert.equal(at({ landuse: 'residential' }), 'village', 'villages are tagged so too');
	assert.equal(at({ sidewalk: false, landuse: 'commercial' }), 'village');
	const own = judge([main], row(0, 600), [0, 0], { rules: { sidewalk: { yes: null, no: null }, landuse: { residential: 'town' } } }).map;
	assert.equal(own.getAt(300, 300, { sidewalk: true }), 'village');
	assert.equal(own.getAt(300, 300, { landuse: 'residential' }), 'town');
});

test('the kind of district moves the threshold and never decides alone', () => {
	// Just about a town
	const small: [any[], any[]] = [streets([120, 120], [480, 480]), houses([120, 120], [480, 480], 21)], score = judge(...small).map.getScore(300, 300);
	const at = (kind: string | null, lines = small): Settlement => judge(...lines, [0, 0], { rules: { town: score - 0.02 }, getRegion: () => kind }).map.getAt(300, 300);
	assert.equal(at(null), 'town');
	assert.equal(at('district'), 'town');
	assert.equal(at('township'), 'village');
	assert.equal(at('what the rules do not know'), 'town');
	assert.equal(at('district', [[main], row(0, 600)]), 'village');
	assert.equal(at('township', [streets([-600, -600], [1200, 1200]), houses([-600, -600], [1200, 1200])]), 'town');
});

test('the defaults cannot be changed from outside', () => {
	(api.getSettlementDefaults().region as Record<string, number>).district = 9;
	assert.equal(api.getSettlementDefaults().region.district, -0.05);
});

test('the real tiles here: two towns, and a harbour that is a village', async () => {
	const read = async (folder: string): Promise<Map<string, Surroundings>> => {
		const names = readdirSync(new URL(`fixtures/${folder}`, import.meta.url)).map(f => /^(?:.*?_)?(\d{5})_(\d{5})\.pbf$/.exec(f)).filter(Boolean);
		return new Map(await Promise.all(names.map(async m => {
			const data = new Uint8Array(readFileSync(new URL(`fixtures/${folder}/${m![0]}`, import.meta.url)));
			const map = await api.createVectorTileReader(async () => data.slice().buffer).getCollection({ x: +m![1]!, y: +m![2]!, zoom: 16 });
			for (const n of new Set([...map.polylines.flatMap(l => l.nodes), ...map.areas.flatMap(a => a.rings.flatMap(r => r.nodes))])) [n.x, n.y] = [Size - n.y, n.x];
			return [`${m![1]}/${m![2]}`, api.getSurroundings(map)] as [string, Surroundings];
		})));
	};
	const towns = await read('.'), island = await read('neighbours');
	// Yangmei, and Luzhou with the streets beside it: nothing around them is known here
	for (const at of ['54821/28082', '54882/28049']) {
		const own = towns.get(at)!, tileY = +at.split('/')[1]!, map = api.getSettlement({ own, tileY });
		assert.equal(map.getAt(Size / 2, Size / 2), 'town', at);
	}
	// Nanliao on Green Island: a harbour, and houses along the road around the island
	const own = island.get('54881/28531')!, asked = api.getSettlementTilesToAsk(own, 28531);
	const nanliao = api.getSettlement({ own, tileY: 28531, around: asked.map(([dx, dy]) => ({ dx, dy, surroundings: island.get(`${54881 + dx}/${28531 + dy}`)! })) });
	const seen = new Set<Settlement>();
	for (const { kind, points } of (own.shapes as any).lines) for (let i = 0; kind === 'roadway' && i < points.length; i += 2) {
		const [x, z] = [points[i] / 4096 * Size, points[i + 1] / 4096 * Size];
		if (x >= 0 && z >= 0 && x < Size && z < Size) seen.add(nanliao.getAt(x, z));
	}
	assert.ok(seen.has('village') && !seen.has('town'), [...seen].join());
});

// What stands along the roads goes by it
const ground = { materialNumbers: materialNumbers(api) };
function build(polylines: any[], areas: any[], more: Partial<StreetOptions>): { things: Thing[]; has: (name: string, near?: (x: number, z: number) => boolean) => number } {
	const map = { nodes: [], polylines, areas } as unknown as VectorFeatureCollection, options = { map, x: 54821, y: TileY, scale, ground, scooterColors: 6, houseWidth: 4.5 };
	const roadSurface = api.createRoadSurface({ map, scale, materialNumbers: ground.materialNumbers });
	const street = api.createStreet({ ...options, roadSurface, ...more }), request = street.getRequestedHeightPositions();
	request?.callback(new Float64Array(request.positions.length / 2));
	const features = [...street.getFeatures(), ...roadSurface.getFeatures()], things = features.filter((f): f is Thing => f.type === 'instance');
	const has = (name: string, isNear = (_x: number, _z: number): boolean => true): number => features.reduce((sum, f) => {
		if (f.type !== (name === 'kerb' ? 'hugging' : 'projected')) return sum;
		const { positionBuffer: p, textureIdBuffer: ids } = f as any;
		for (let i = 0; i < ids.length; i += 3) if (ids[i] === (ground.materialNumbers as any)[name === 'kerb' ? 'concrete' : name] && isNear((p[i * 3] + p[i * 3 + 3] + p[i * 3 + 6]) / 3, (p[i * 3 + 2] + p[i * 3 + 5] + p[i * 3 + 8]) / 3)) sum++;
		return sum;
	}, 0);
	return { things, has };
}
const always = (place: Settlement): SettlementMap => ({ getAt: (_x, _z, hint) => hint?.sidewalk ? 'town' : place, getScore: () => 0 });
const street = road(1, [[300, -50], [300, 660]], 'primary'), homes = row(40, 560);

test('in a village no paving stones, red lines or drains; concrete before the houses stays', () => {
	const before = build([street], homes, {}), village = build([street], homes, { settlement: always('village') });
	for (const name of ['paving_stones', 'red_paint', 'drain_grate', 'kerb']) {
		assert.ok(before.has(name) > 0, name);
		assert.equal(village.has(name), 0, name);
	}
	assert.ok(village.has('concrete') > 0);
	assert.equal(village.things.filter(({ instanceType }) => /transformerBox|mailboxPair/.test(instanceType)).length, 0);
});

test('a town is what it was, to the last corner', () => {
	const json = (value: unknown): string => JSON.stringify(value, (_, v) => ArrayBuffer.isView(v) ? [...v as Float32Array] : v);
	assert.equal(json(build([street], homes, { settlement: always('town') }).things), json(build([street], homes, {}).things));
	assert.equal(build([street], homes, { settlement: always('town') }).has('paving_stones'), build([street], homes, {}).has('paving_stones'));
});

test('a road the map gives a sidewalk keeps it in a village', () => {
	const walk = { ...street, descriptor: { ...street.descriptor, pathType: 'footway', side: 'both', width: 10 } };
	assert.ok(build([street, walk], homes, { settlement: always('village') }).has('paving_stones') > 0);
});

test('poles of a village are plain, a few with a transformer, and not all the same way apart', () => {
	const long = [60, 180, 300, 420, 540].map((x, i) => road(10 + i, [[x, -50], [x, 660]], 'secondary'));
	const areas = long.flatMap((_, i) => Array.from({ length: 30 }, (_u, k) => house(900 + i * 40 + k, 60 + i * 120 + 12, 20 + k * 19)));
	const { things } = build(long, areas, { settlement: always('village') }), poles = things.filter(({ instanceType }) => /Pole/.test(instanceType));
	assert.ok(poles.length > 40, String(poles.length));
	assert.ok(poles.every(({ instanceType }) => instanceType.startsWith('plainPole')));
	const share = poles.filter(({ instanceType }) => instanceType === 'plainPoleTransformer').length / poles.length;
	assert.ok(share > 0 && share < 0.35, String(share));
	const gaps = poles.slice(1).map((pole, i) => Math.round(Math.abs(pole.z - poles[i]!.z) / scale)).filter(gap => gap < 45);
	assert.ok(new Set(gaps).size > 5 && Math.min(...gaps) >= 26, gaps.join());
	assert.ok(new Set(poles.map(pole => pole.scale!.toFixed(3))).size > 5);
	// Wires end where the pole has them, also on a higher one
	const wires = things.filter(({ instanceType }) => instanceType === 'wire');
	assert.ok(wires.length > 40);
	assert.ok(wires.every(({ y }) => Math.abs(y / scale / 9.01 - 1) < 0.045));
	assert.deepEqual(build(long, areas, { settlement: always('village') }).things, things, 'the same every time');
});

test('along one road from a village into a town each stretch has its own', () => {
	const map: SettlementMap = { getAt: (_x, z) => z < 300 ? 'village' : 'town', getScore: () => 0 }, { has, things } = build([street], homes, { settlement: map });
	assert.equal(has('paving_stones', (_, z) => z < 295), 0);
	assert.ok(has('paving_stones', (_, z) => z > 310) > 0);
	assert.ok(things.every(({ instanceType, z }) => instanceType !== 'utilityPole' || z > 299));
});

test('a change that is over again after a few meters is none', () => {
	const flicker: SettlementMap = { getAt: (_x, z) => z > 300 && z < 340 ? 'town' : 'village', getScore: () => 0 };
	assert.equal(build([street], homes, { settlement: flicker }).has('paving_stones'), 0);
	assert.ok(build([street], homes, { settlement: flicker, village: { steady: 20 } }).has('paving_stones') > 0);
});

test('poles of the map stay where they are, and are plain ones in a village', () => {
	const map = { nodes: [{ ...node([310, 300]), descriptor: { type: 'utilityPole' } }], polylines: [], areas: [] } as any;
	const get = (settlement?: SettlementMap): Thing => {
		const part = api.createPowerlines({ map, scale, settlement }), request = part.getRequestedHeightPositions()!;
		request.callback(new Float64Array(request.positions.length / 2));
		return part.getFeatures()[0]!;
	};
	assert.equal(get().instanceType, 'utilityPole');
	assert.equal(get(always('town')).instanceType, 'utilityPole');
	assert.ok(get(always('village')).instanceType.startsWith('plainPole'));
	assert.deepEqual([get(always('village')).x, get(always('village')).z], [310, 300]);
});

// Walls where a hill is beside the road: the land rises to larger x
const hill = (steep: number) => async (positions: Float64Array): Promise<Float64Array> =>
	Float64Array.from({ length: positions.length / 2 }, (_, i) => 20 + Math.max(0, positions[i * 2]! / scale - 300 / scale - 6) * steep);
const wall = (areas: any[], steep: number, more: object = {}, lines: any[] = [street]): ReturnType<typeof api.createRoadWalls> =>
	api.createRoadWalls({ map: { polylines: lines, areas }, settlement: always('village'), scale, materialNumbers: ground.materialNumbers, getHeights: hill(steep), ...more });
const spans = (walls: Awaited<ReturnType<typeof wall>>): number[][] => walls ? Array.from({ length: walls.faces.length / 6 }, (_, i) => Array.from(walls.faces.subarray(i * 6, i * 6 + 6))) : [];

test('a hill beside the road of a village gets a wall, on that side only', async () => {
	const walls = (await wall([], 0.8))!, faces = spans(walls).filter(([ax, , bx]) => Math.abs(ax! - bx!) < 0.01);
	assert.ok(faces.length > 200);
	for (const [x, az, , bz, ha, hb] of faces) {
		assert.ok(Math.abs(x! - 300 - (3 + 0.95) * scale) < 0.01, String(x));
		assert.ok(Math.min(az!, bz!) > -0.01 && Math.max(az!, bz!) < Size + 0.01);
		assert.ok(Math.min(ha!, hb!) > 0.8 * scale && Math.max(ha!, hb!) < 3.2 * scale);
	}
	// The ledge ends on the ground of the hill
	const heights = await hill(0.8)(Float64Array.from({ length: walls.ledges.length / 3 * 2 }, (_, i) => walls.ledges[Math.floor(i / 2) * 3 + (i % 2) * 2]!));
	heights.forEach((height, i) => assert.ok(walls.ledges[i * 3 + 1]! / scale > height - 0.4, `${walls.ledges[i * 3 + 1]! / scale} ${height}`));
	assert.ok(walls.plants.length > 50);
});

test('none where it is flat, in a town, or where the game has none', async () => {
	assert.equal(await wall([], 0), null);
	assert.equal(await wall([], 0.1), null);
	assert.equal(await wall([], 0.8, { settlement: always('town') }), null);
	assert.equal(await wall([], 0.8, { settlement: always('none') }), null);
});

test('a wall leaves out side roads, paths and steps, the way to a door, and what stands there', async () => {
	const x = 300 + 4 * scale, covers = (walls: Awaited<ReturnType<typeof wall>>, z: number): boolean => spans(walls).some(([ax, az, bx, bz]) =>
		Math.abs(ax! - x) < 1 && Math.abs(bx! - x) < 1 && Math.min(az!, bz!) < z && Math.max(az!, bz!) > z);
	const side = road(2, [[300, 200], [400, 200]]), steps = { ...road(3, [[303, 400], [360, 400]]), descriptor: { type: 'path', pathType: 'footway', pathClass: 'steps', width: 2 } };
	const walls = await wall([house(1, 300 + 14 * scale, 300)], 0.8, { things: [{ x: x + 0.1, z: 500 }] }, [street, side, steps]);
	for (const z of [200, 400, 305, 500]) assert.equal(covers(walls, z), false, String(z));
	for (const z of [100, 250, 350, 450, 550]) assert.equal(covers(walls, z), true, String(z));
});

test('two tiles build one wall over the edge between them', async () => {
	const second = { ...street, nodes: [[300, -50 - Size], [300, 50]].map(p => node(p as P)) }, first = { ...street, nodes: [[300, Size - 50], [300, Size + 50]].map(p => node(p as P)) };
	const ends = [spans(await wall([], 0.8, {}, [first])), spans(await wall([], 0.8, {}, [second]))]
		.map((faces, k) => Math[k ? 'min' : 'max'](...faces.flatMap(([, az, , bz]) => [az!, bz!])));
	assert.ok(Math.abs(ends[0]! - Size) < 0.01, String(ends[0]));
	assert.ok(spans(await wall([], 0.8, {}, [second])).some(([, az, , bz]) => Math.max(az!, bz!) > 49));
});
