// The rules about roads on quays and about bare ground (#78). The older ones, and the made-up lands they are tried on: neighbours.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { NeighbourTile, Rule } from '../src/neighbours.ts';
import type { VectorArea, VectorFeatureCollection, VectorPolyline } from '../src/vector.js';
import { inside, load } from './built.ts';
// @ts-ignore plain JavaScript
import { materialNumbers, readMap } from './roadTile.mjs';

const api = load();
const { Colors } = inside("export {Colors} from '../test/buildings/tin/values.ts';");
const Size = 40075016.68 / 65536, Units = 4096, Edge = 64, Row = 28000;
const all: readonly Rule[] = api.getSurroundingRules();
const pick = (...names: string[]): Rule[] => all.filter(({ name }) => names.includes(name));
const own = pick('waterway', 'path', 'wharfRoad', 'wharf');
type Point = [number, number];
type World = { lines?: { id: number, descriptor: object, points: Point[] }[], areas?: { id: number, descriptor: object, points: Point[] }[] };

const M = Units / Size * Math.cosh(Math.PI * (1 - (Row + 0.5) / 32768));   // units a meter
const scale = M / Units * Size;
const node = (x: number, y: number) => ({ type: 'node' as const, x, y, rotation: 0, osmReference: null as any, descriptor: null as any });

/** Meters to the east and the south of the corner of tile 0/0, cut as map tiles are: with 64 units more all around */
function cutTile({ lines = [], areas = [] }: World, tx: number, ty: number): VectorFeatureCollection {
	const low = [tx * Units - Edge, ty * Units - Edge], high = [(tx + 1) * Units + Edge, (ty + 1) * Units + Edge];
	const toUnits = (points: Point[]): Point[] => points.map(([x, y]) => [Math.round(x * M), Math.round(y * M)]);
	const toNodes = (points: Point[]) => points.map(([x, y]) => node(Size - (y - ty * Units) / Units * Size, (x - tx * Units) / Units * Size));
	const clipLine = (points: Point[]): Point[][] => points.slice(1).flatMap((b, i) => {
		const a = points[i];
		let from = 0, to = 1;
		for (const k of [0, 1]) {
			const d = b[k] - a[k];
			if (d === 0) { if (a[k] < low[k] || a[k] > high[k]) from = 2; continue; }
			const [s, t] = [(low[k] - a[k]) / d, (high[k] - a[k]) / d].sort((p, q) => p - q);
			from = Math.max(from, s); to = Math.min(to, t);
		}
		const at = (t: number): Point => [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t)];
		return from < to ? [[at(from), at(to)]] : [];
	});
	const clipArea = (points: Point[]): Point[] => {
		for (const [k, limit, sign] of [[0, low[0], 1], [0, high[0], -1], [1, low[1], 1], [1, high[1], -1]]) {
			points = points.flatMap((b, i) => {
				const a = points[(i || points.length) - 1], [da, db] = [(a[k] - limit) * sign, (b[k] - limit) * sign], out: Point[] = [];
				if (da * db < 0) { const t = da / (da - db); out.push([Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t)]); }
				if (db >= 0) out.push(b);
				return out;
			});
		}
		return points;
	};
	return {
		nodes: [],
		polylines: lines.flatMap(({ id, descriptor, points }) => clipLine(toUnits(points)).map(part =>
			({ type: 'polyline', osmReference: { type: 2, id }, descriptor: { ...descriptor }, nodes: toNodes(part) }) as VectorPolyline)),
		areas: areas.flatMap(({ id, descriptor, points }) => {
			const part = clipArea(toUnits(points));
			return part.length < 3 ? [] : [{ type: 'area', osmReference: { type: 2, id }, descriptor: { ...descriptor }, rings: [{ type: 1, nodes: toNodes([...part, part[0]]) }] } as VectorArea];
		})
	};
}

interface Judged { map: VectorFeatureCollection; lines: VectorPolyline[]; ground: VectorArea[]; asked: number }
function judge(world: World, tx = 0, ty = 0, { rules = own, isAll = false, ...more }: { rules?: readonly Rule[], isAll?: boolean, choices?: object, isAllowed?: (rule: string, x: number, y: number) => boolean } = {}): Judged {
	const map = cutTile(world, tx, ty), surroundings = api.getSurroundings(map);
	const asked: number[][] = isAll ? [1, 0, -1].flatMap(dy => [-1, 0, 1].map(dx => [dx, dy])).filter(([dx, dy]) => dx || dy) : api.getTilesToAsk(surroundings, Row + ty, rules);
	const around: NeighbourTile[] = asked.map(([dx, dy]) => ({ dx, dy, surroundings: api.getSurroundings(cutTile(world, tx + dx, ty + dy)) }));
	return { map, lines: api.typeLines(map, Row + ty, around, { own: surroundings, rules, ...more }), ground: api.typeGround(map, Row + ty, around, { own: surroundings, rules, ...more }), asked: asked.length };
}

/** Whether a place, in meters as above, is in one of the areas of a tile */
const has = (areas: VectorArea[], x: number, y: number, tx = 0, ty = 0): boolean => {
	const [px, pz] = [Size - (y * M - ty * Units) / Units * Size, (x * M - tx * Units) / Units * Size];
	return areas.some(({ rings }) => rings.reduce((count, { nodes }) => count + nodes.slice(1).filter((b, i) => {
		const a = nodes[i];
		return (a.y > pz) !== (b.y > pz) && px < a.x + (b.x - a.x) * (pz - a.y) / (b.y - a.y);
	}).length, 0) % 2 === 1);
};
const box = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const area = (id: number, descriptor: object, points: Point[]) => ({ id, descriptor, points });
const road = (id: number, points: Point[], more: object = {}) => ({ id, descriptor: { type: 'path', pathType: 'roadway', roadClass: 'service', pathMaterial: 'asphalt', width: 6, ...more }, points });
const types = (lines: VectorPolyline[]) => lines.map(({ descriptor }) => descriptor.judged?.type ?? null);

// The land ends at y = 300. A mole 25 m wide runs out from it at x 200 to 225, the basin lies to the west of it and the open sea to the east
const sea = [area(1, { type: 'water' }, box(-300, 300, 200, 700)), area(2, { type: 'water' }, box(225, 300, 900, 700)), area(3, { type: 'water' }, box(200, 520, 225, 700))];
const basin = area(4, { type: 'harbour', harbourKind: 'basin' }, box(50, 300, 200, 520));
const mole: World = { lines: [road(10, [[212, 200], [212, 505]])], areas: [...sea, basin] };

test('a service road without a surface on a mole is a part of the quay, and still a road on the land behind', () => {
	const { map, lines } = judge(mole);
	assert.deepEqual(types(lines), [null, 'wharf']);
	const [street, wharf] = lines;
	assert.deepEqual(street.descriptor, map.polylines[0].descriptor, 'nothing is changed on the part that stays a road');
	const { rule, partOf, material, confidence } = wharf.descriptor.judged!;
	assert.deepEqual([rule, partOf, material], ['wharfRoad', 'quay', 'concrete']);
	assert.ok(confidence > 0.3);
	const turn = (Size - wharf.nodes[0].x) / Size * Units / M;
	assert.ok(turn > 260 && turn < 310, `turns at ${turn} m`);
});

test('the ground of the mole is one piece from the basin to the sea', () => {
	const { map, lines, ground } = judge(mole);
	assert.ok(ground.length === 1 && ground[0].descriptor.type === 'harbour' && ground[0].descriptor.judged!.type === 'wharf');
	assert.deepEqual([201, 212, 224].map(x => has(ground, x, 400)), [true, true, true]);
	assert.deepEqual([[120, 400], [260, 400], [212, 150], [400, 250]].map(([x, y]) => has(ground, x, y)), [false, false, false, false], 'neither water nor the land behind');
	const quays = (polylines: VectorPolyline[], areas: VectorArea[]): VectorArea[] => api.layQuays({ map: { areas, polylines }, scale }).filter((a: VectorArea) => a.descriptor.type === 'quay');
	assert.equal(has(quays(map.polylines, map.areas), 220, 400), false, 'before: only 10 m along the basin');
	const now = quays(lines, map.areas.concat(ground));
	assert.equal(now.length, 1);
	assert.deepEqual([[201, 400], [212, 400], [224, 400], [150, 295]].map(([x, y]) => has(now, x, y)), [true, true, true, true]);
});

test('the map and the game come first: a surface tag, a class that is a street, and the table of single objects', () => {
	const only = (more: object, options = {}) => types(judge({ ...mole, lines: [road(10, [[212, 320], [212, 505]], more)] }, 0, 0, options).lines);
	assert.deepEqual(only({}), ['wharf']);
	assert.deepEqual(only({ surface: 'asphalt' }), [null]);
	assert.deepEqual(only({ roadClass: 'residential' }), [null]);
	assert.deepEqual(only({}, { choices: { 'way/10': 'asphalt' } }), [null]);
	assert.deepEqual(only({}, { choices: { 'way/11': 'asphalt' } }), ['wharf']);
});

test('service roads away from harbours are left alone, by a pond and in a car park too', () => {
	const houses = Array.from({ length: 12 }, (_, i) => area(100 + i, { type: 'building' }, box(100 + i * 12, 110, 108 + i * 12, 118)));
	const town: World = { lines: [road(10, [[90, 100], [300, 100]])], areas: [...houses, area(5, { type: 'water' }, box(100, 60, 200, 90))] };
	const { map, lines, ground } = judge(town);
	assert.equal(lines, map.polylines, 'the very same list');
	assert.deepEqual(ground, []);
	const park = area(6, { type: 'asphalt' }, box(0, 250, 400, 297));
	assert.deepEqual(types(judge({ lines: [road(10, [[60, 280], [190, 280]])], areas: [...sea, basin, park] }).lines), [null]);
});

test('a quay does not go across a street', () => {
	const street = road(11, [[207, 200], [207, 520]], { roadClass: 'residential' });
	const { ground } = judge({ lines: [street], areas: [...sea, basin] });
	assert.equal(has(ground, 202, 400), true);
	assert.equal(has(ground, 218, 400), false);
});

test('a road is concrete beside or on a breakwater, and not 15 m from it', () => {
	const at = (x: number) => types(judge({ lines: [road(10, [[x, 50], [x, 250]])], areas: [area(7, { type: 'harbour', harbourKind: 'land', harbourType: 'breakwater' }, box(100, 40, 120, 260))] }).lines)[0];
	assert.deepEqual([110, 123, 136].map(at), ['wharf', 'wharf', null]);
});

test('shingle lies between a road and the water, where the game allows it', () => {
	const [rule] = pick('shore'), water = area(1, { type: 'water' }, box(-50, 400, 700, 700));
	const lay = (world: World, isAllowed?: (rule: string, x: number, y: number) => boolean) => judge({ ...world, areas: [water, ...world.areas ?? []] }, 0, 0, { rules: [rule], isAllowed }).ground;
	const laid = lay({ lines: [road(1, [[-50, 360], [700, 360]])] });
	assert.ok(laid.length > 0 && laid.every(({ descriptor }) => descriptor.type === 'ground' && descriptor.material === 'gravel'));
	const at = (ground: VectorArea[], ...ys: number[]) => ys.map(y => has(ground, 300, y));
	assert.deepEqual(at(laid, 390, 382, 376, 410), [true, true, false, false], '20 m, and not in the water');
	assert.deepEqual(at(lay({ lines: [road(1, [[-50, 392], [700, 392]])] }), 398, 384), [true, false], 'not across the road');
	assert.deepEqual(at(lay({ lines: [road(1, [[-50, 360], [700, 360]])], areas: [area(2, { type: 'grass' }, box(200, 300, 350, 400))] }), 390), [false], 'not on what the map draws');
	const wall = area(2, { type: 'harbour', harbourKind: 'land', harbourType: 'breakwater' }, box(200, 386, 400, 392));
	assert.deepEqual(at(lay({ lines: [road(1, [[-50, 360], [700, 360]])], areas: [wall] }), 396, 389, 383), [true, false, true], 'on both sides of a breakwater, not on it');
	assert.deepEqual(at(lay({ lines: [road(1, [[-50, 360], [700, 360]])], areas: [area(2, { type: 'harbour', harbourKind: 'basin' }, box(200, 400, 400, 500))] }), 384), [false], 'not by a basin');
	assert.deepEqual(lay({ lines: [] }), [], 'no road');
	assert.deepEqual(lay({ lines: [road(1, [[-50, 250], [700, 250]])] }), [], 'a road too far off');
	assert.deepEqual(lay({ lines: [road(1, [[-50, 360], [700, 360]], { pathType: 'footway' })] }), [], 'a walk is no road');
	assert.deepEqual(lay({ lines: [road(1, [[-50, 360], [700, 360]])] }, () => false), []);
});

test('concrete between houses that stand close, and the floor of a wood along its edge', () => {
	const house = (i: number, x: number, y: number) => area(100 + i, { type: 'building' }, box(x, y, x + 9, y + 9));
	const village = Array.from({ length: 12 }, (_, i) => house(i, 100 + i % 4 * 13, 100 + Math.floor(i / 4) * 13));
	const { ground } = judge({ areas: [...village, house(50, 300, 300)] }, 0, 0, { rules: pick('yard') });
	assert.deepEqual([has(ground, 111, 104), has(ground, 124, 118), has(ground, 85, 104), has(ground, 312, 304)], [true, true, false, false]);
	assert.equal(ground[0].descriptor.material, 'concrete');
	const wood = judge({ areas: [area(1, { type: 'forest' }, box(100, 100, 300, 300)), house(50, 306, 200)] }, 0, 0, { rules: pick('woodside') }).ground;
	assert.deepEqual([has(wood, 303, 120), has(wood, 320, 120), has(wood, 200, 200), has(wood, 303, 204)], [true, false, false, false]);
	assert.equal(wood[0].descriptor.material, 'forest_floor');
});

test('ground that is bare can be drawn: under all the map draws, and nothing for a material nobody knows', () => {
	const numbers = materialNumbers(api), [found] = judge({ lines: [road(1, [[-50, 360], [700, 360]])], areas: [area(1, { type: 'water' }, box(-50, 400, 700, 700))] }, 0, 0, { rules: pick('shore') }).ground;
	const draw = (material: string) => api.createAreas({
		map: { nodes: [], polylines: [], areas: [] }, drawnAreas: [{ ...found, descriptor: { type: 'ground', material } }], scale, ground: { materialNumbers: numbers },
		buildings: { materialNumbers: {}, colors: Colors, houseWidth: 4.5, signShape: {} }
	}).getFeatures();
	const [piece] = draw('gravel');
	assert.ok(piece.positionBuffer.length > 0 && piece.zIndex < 1);
	assert.ok(piece.textureIdBuffer.includes(numbers.gravel));
	assert.deepEqual(draw('lava'), []);
});

test('a game sets its own numbers by name; a name there is not is an error', () => {
	const [changed] = api.adjustRules(pick('wharf'), { wharf: { threshold: 0.9, within: 20, evidence: { mole: { full: 10 } } } });
	assert.deepEqual([changed.threshold, changed.beside.within, changed.evidence[0].full, changed.evidence[0].none], [0.9, 20, 10, 55]);
	assert.equal((pick('wharf')[0] as any).threshold, 0.5, 'the rule itself is not touched');
	assert.equal(api.adjustRules(pick('waterway'), { waterway: { width: 2, evidence: { buildingCount: { full: 3 } } } })[0].first.width, 2);
	assert.deepEqual(judge(mole, 0, 0, { rules: api.adjustRules(own, { wharfRoad: { threshold: 2 }, wharf: { threshold: 2 } }) }).ground, []);
	for (const changes of [{ quay: {} }, { wharf: { evidence: { moat: {} } } }, { wharf: { evidence: { mole: { ful: 1 } } } }, { wharf: { threshold: '1' } }, { wharf: { treshold: 1 } }])
		assert.throws(() => api.adjustRules(own, changes), JSON.stringify(changes));
});

// Blocks (#87). A basin to the west of x 200, a street along x 300, and a service road between them that ends at the street
const harbour = pick('harbourRoad', 'harbour', 'harbourSide', 'wharf', 'apron');
const front = [area(1, { type: 'water' }, box(0, 60, 200, 400)), area(4, { type: 'harbour', harbourKind: 'basin' }, box(0, 60, 200, 400))];
const street = (id: number, points: Point[]) => road(id, points, { roadClass: 'tertiary' });
const block: World = { areas: front, lines: [street(11, [[200, 60], [300, 60], [300, 400], [200, 400]]), road(10, [[250, 60], [250, 300]])] };

test('the land between a basin and the street behind it is one piece of concrete, and so is the service road on it', () => {
	const { lines, ground, map } = judge(block, 0, 0, { rules: harbour });
	assert.deepEqual([ground[0].descriptor.type, ground[0].descriptor.judged!.rule], ['harbour', 'harbour']);
	assert.deepEqual([[202, 70], [240, 200], [290, 390], [190, 200], [310, 200], [250, 50]].map(([x, y]) => has(ground.slice(0, 1), x, y)), [true, true, true, false, false, false]);
	assert.deepEqual(types(lines.filter(l => l.osmReference.id === 10)), ['wharf']);
	assert.deepEqual(types(lines.filter(l => l.osmReference.id === 11)).filter(Boolean), [], 'a street stays one');
	const laid: VectorArea[] = api.layQuays({ map: { areas: map.areas.concat(ground), polylines: lines }, scale });
	const [piece, ...others] = laid.filter(a => a.descriptor.type === 'quay' && has([a], 240, 200));
	assert.ok(others.length === 0 && has([piece], 202, 70) && has([piece], 290, 390));
	assert.ok(piece.rings[0].nodes.length < 40, `its edges are those of the map, not of squares: ${piece.rings[0].nodes.length}`);
});

test('what the map or a tag says of the ground stays, and a block of wood or fields is no quay', () => {
	const at = (more: World['areas'], x = 280, y = 200) => has(judge({ ...block, areas: [...front, ...more!] }, 0, 0, { rules: harbour }).ground, x, y);
	assert.equal(at([]), true);
	assert.equal(at([area(5, { type: 'grass' }, box(270, 190, 290, 210))]), false, 'a lawn on it');
	assert.equal(at([area(5, { type: 'harbour', harbourKind: 'land', harbourType: 'port', surface: 'gravel' }, box(270, 190, 290, 210))]), false, 'a port with a surface of its own');
	assert.equal(at([area(5, { type: 'harbour', harbourKind: 'land', harbourType: 'port' }, box(270, 190, 290, 210))]), true);
	const wood = area(5, { type: 'forest' }, box(212, 70, 290, 390));
	assert.equal(has(judge({ ...block, areas: [...front, wood] }, 0, 0, { rules: pick('harbour') }).ground, 250, 200), false);
});

test('a wall cuts: what lies behind it and touches no basin is left alone', () => {
	const wall = { id: 12, descriptor: { type: 'wall', wallType: 'concrete' }, points: [[235, 60], [235, 400]] as Point[] };
	const { ground } = judge({ areas: front, lines: [block.lines![0], wall] }, 0, 0, { rules: pick('harbour', 'harbourSide') });
	assert.deepEqual([has(ground, 215, 200), has(ground, 234, 200), has(ground, 237, 200), has(ground, 270, 200)], [true, true, false, false]);
});

test('land that runs on along the coast is concrete up to the street or the houses, and no further than that', () => {
	const coast = (width: number): World => ({ areas: [area(1, { type: 'water' }, box(-300, -400, 200, 1500)), area(4, { type: 'harbour', harbourKind: 'basin' }, box(0, -400, 200, 1500))], lines: [street(11, [[200 + width, -400], [200 + width, 1500]])] });
	const at = (width: number, x: number) => has(judge(coast(width), 0, 0, { rules: harbour }).ground, x, 300);
	assert.deepEqual([at(50, 240), at(50, 260), at(200, 240)], [true, false, false]);
});

test('the top of a breakwater can be the concrete of the quay; left out it is rock as before', () => {
	const areas = [...sea, basin, area(7, { type: 'harbour', harbourKind: 'land', harbourType: 'breakwater' }, box(214, 300, 225, 520))], { map, lines, ground } = judge({ ...mole, areas }, 0, 0, { rules: harbour });
	const lay = (breakwater?: string, surface?: string): string[] => api.layQuays({ map: { areas: map.areas.map(a => a.descriptor.harbourType ? { ...a, descriptor: { ...a.descriptor, ...(surface && { surface }) } } : a).concat(ground), polylines: lines }, scale, breakwater })
		.filter((a: VectorArea) => a.descriptor.type !== 'water').map((a: VectorArea) => a.descriptor.type).sort();
	assert.deepEqual([lay(), lay('quay'), lay('quay', 'rock')], [['quay', 'rock'], ['quay'], ['quay', 'rock']]);
});

test('the edge of natural ground wanders when it is told to, the same on both tiles at a seam, and stays by the water', () => {
	const world: World = { lines: [road(1, [[-50, 250], [1300, 250]])], areas: [area(1, { type: 'water' }, box(-50, 300, 1300, 700))] };
	const [shore] = pick('shore'), rules = api.adjustRules([shore], { shore: { rough: 12 } }), side = Units / M;
	const edge = (ground: VectorArea[], x: number, tx = 0) => { let y = 299; while (y > 250 && has(ground, x, y, tx)) y -= 0.25; return 300 - y; };
	const [plain, west, east] = [judge(world, 0, 0, { rules: [shore] }), judge(world, 0, 0, { rules }), judge(world, 1, 0, { rules })].map(({ ground }) => ground);
	const widths = Array.from({ length: 50 }, (_, i) => edge(west, 20 + i * 10)), spread = Math.max(...widths) - Math.min(...widths);
	assert.ok(spread > 8 && Math.min(...widths) > 6 && Math.max(...widths) < 27, `${Math.min(...widths)} to ${Math.max(...widths)} m`);
	assert.deepEqual([plain[0].descriptor.fringe, west[0].descriptor.fringe], [undefined, 6], 'and breaks up over more');
	assert.ok(Math.abs(edge(plain, 100) - edge(plain, 300)) < 0.5, 'straight when it is not');
	assert.ok(Math.abs(edge(west, side - 0.05) - edge(east, side + 0.05, 1)) < 0.5);
});

/** Basins, moles, roads and breakwaters thrown over 3 x 3 tiles */
function throwWorld(seed: number): World {
	const random = () => (seed = seed * 16807 % 2147483647) / 2147483647, side = Units / M;
	const at = (): Point => [(0.6 + random() * 1.8) * side, (0.6 + random() * 1.8) * side];
	const turned = (w: number, h: number): Point[] => { const [x, y] = at(), a = random() * 7; return box(-w, -h, w, h).map(([u, v]) => [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)]); };
	const walk = (): Point[] => { let [x, y] = at(), way = random() * 7; return Array.from({ length: 12 }, () => { way += random() - 0.5; x += Math.cos(way) * 40; y += Math.sin(way) * 40; return [x, y]; }); };
	const areas: World['areas'] = [];
	for (let i = 0; i < 6; i++) {
		const points = turned(60 + random() * 60, 30 + random() * 40);
		areas.push(area(20 + i, { type: 'water' }, points), area(40 + i, { type: 'harbour', harbourKind: 'basin' }, points), area(60 + i, { type: 'water' }, turned(100, 40)), area(80 + i, { type: 'harbour', harbourKind: 'land', harbourType: 'breakwater' }, turned(70, 8)));
	}
	return { areas, lines: Array.from({ length: 24 }, (_, i) => road(100 + i, walk(), i % 4 ? {} : { roadClass: 'residential' })) };
}

test('the tiles asked for are enough, and two tiles draw the same edge up to the seam between them', () => {
	let wharves = 0, grounds = 0, asked = 0, same = 0, other = 0;
	for (let seed = 1; seed <= 12; seed++) {
		const world = throwWorld(seed), rules = pick('wharfRoad', 'wharf', 'shore');
		const some = judge(world, 1, 1, { rules }), whole = judge(world, 1, 1, { rules, isAll: true });
		assert.deepEqual(some.lines, whole.lines, `lines of seed ${seed}`);
		assert.deepEqual(some.ground, whole.ground, `ground of seed ${seed}`);
		wharves += types(some.lines).filter(Boolean).length; grounds += some.ground.length; asked += some.asked;
		const east = judge(world, 2, 1, { rules }), x = 2 * Units / M;
		for (let y = Units / M; y < 2 * Units / M; y += 1.7) has(some.ground, x - 0.05, y, 1, 1) === has(east.ground, x + 0.05, y, 2, 1) ? same++ : other++;
	}
	assert.ok(wharves > 30 && grounds > 30, `${wharves} roads, ${grounds} pieces of ground`);
	assert.ok(other <= same * 0.005, `${other} of ${same + other} places differ across the seam`);
	assert.ok(asked <= 96);
});

test('blocks: the tiles asked for are enough, and the ground goes on over the seam', () => {
	let pieces = 0, same = 0, other = 0, differ = 0;
	for (let seed = 1; seed <= 16; seed++) {
		const world = throwWorld(seed), rules = harbour.concat(api.adjustRules(pick('shore'), { shore: { rough: 7 } }));
		world.lines!.push({ id: 200, descriptor: { type: 'wall', wallType: 'concrete' }, points: world.lines![3].points.map(([x, y]): Point => [x + 30, y]) });
		const some = judge(world, 1, 1, { rules }), whole = judge(world, 1, 1, { rules, isAll: true });
		assert.deepEqual(some.ground, whole.ground, `ground of seed ${seed}`);
		if (JSON.stringify(some.lines) !== JSON.stringify(whole.lines)) differ++;
		pieces += some.ground.filter(a => /^harbour/.test(a.descriptor.judged!.rule)).length;
		for (const [tx, ty] of [[2, 1], [1, 2]]) {
			const next = judge(world, tx, ty, { rules }), at = 2 * Units / M;
			for (let v = Units / M; v < 2 * Units / M; v += 1.7) {
				const [a, b] = tx === 2 ? [[at - 0.05, v], [at + 0.05, v]] : [[v, at - 0.05], [v, at + 0.05]];
				has(some.ground, a[0], a[1], 1, 1) === has(next.ground, b[0], b[1], tx, ty) ? same++ : other++;
			}
		}
	}
	assert.ok(pieces > 10, `${pieces} blocks`);
	assert.equal(differ, 0, 'lines');
	assert.ok(other <= same * 0.005, `${other} of ${same + other} places differ across the seam`);
});

// Real tiles, made by docs/n1/fixtures.mjs. © OpenStreetMap contributors, ODbL
const readReal = (x: number, y: number): Promise<VectorFeatureCollection | null> => readMap(api, `neighbours/${x}`, y).catch(() => null);
async function judgeReal(x: number, y: number, rules = own) {
	const map = (await readReal(x, y))!, surroundings = api.getSurroundings(map), around: NeighbourTile[] = [];
	for (const [dx, dy] of api.getTilesToAsk(surroundings, y, rules)) {
		const next = await readReal(x + dx, y + dy);
		if (next) around.push({ dx, dy, surroundings: api.getSurroundings(next) });
	}
	return { map, lines: api.typeLines(map, y, around, { own: surroundings, rules }) as VectorPolyline[], ground: api.typeGround(map, y, around, { own: surroundings, rules }) as VectorArea[] };
}

test('Green Island: the road on the mole (way/407487523) is concrete, with nothing of a road on it or beside it', async () => {
	const [x, y, way] = [54881, 28531, 407487523], tileScale = Math.cosh(Math.PI * (1 - (y + 0.5) / 32768));
	// On the tile to the north only the edge of it is seen: what this one says counts there too
	assert.deepEqual(types((await judgeReal(x, y - 1)).lines.filter(l => l.osmReference.id === way)), ['wharf']);
	const { map, lines, ground } = await judgeReal(x, y), numbers = materialNumbers(api);
	const parts = lines.filter(l => l.osmReference.id === way), getLength = ({ nodes }: VectorPolyline) => nodes.slice(1).reduce((sum, b, i) => sum + Math.hypot(b.x - nodes[i].x, b.y - nodes[i].y), 0) / tileScale;
	assert.deepEqual(types(parts), [null, 'wharf'], 'the way begins on land, at the street');
	assert.ok(getLength(parts[0]) < 50 && getLength(parts[1]) > 450, parts.map(getLength).join(' m, '));
	const draw = (polylines: VectorPolyline[], areas: VectorArea[]) => {
		const laid = { nodes: [], polylines, areas: api.layQuays({ map: { areas, polylines }, scale: tileScale }) as VectorArea[] };
		const roadSurface = api.createRoadSurface({ map: laid, scale: tileScale, materialNumbers: numbers });
		const street = api.createStreet({ map: laid, x, y, scale: tileScale, ground: { materialNumbers: numbers }, scooterColors: 8, houseWidth: 4.5, roadSurface, shore: api.getShoreOnTile(map) });
		const ask = street.getRequestedHeightPositions();
		ask?.callback(new Float64Array(ask.positions.length / 2));
		const line = parts[1];
		// But for the first meters from the land, where weeds stand on the earth beside it
		const isNear = (px: number, pz: number): boolean => Math.hypot(px - line.nodes[0].x, pz - line.nodes[0].y) > 12 * tileScale && line.nodes.slice(1).some((b, i) => {
			const a = line.nodes[i], [dx, dz] = [b.x - a.x, b.y - a.y], t = Math.min(1, Math.max(0, ((px - a.x) * dx + (pz - a.y) * dz) / (dx * dx + dz * dz || 1)));
			return Math.hypot(a.x + dx * t - px, a.y + dz * t - pz) < 7 * tileScale;
		});
		const features: any[] = street.getFeatures().concat(roadSurface.getFeatures());
		const things = features.filter(f => f.type === 'instance' && isNear(f.x, f.z)).length;
		const paint = features.filter(f => f.type === 'projected' && f.textureIdBuffer[0] === numbers.road_paint && isNear(f.positionBuffer[0], f.positionBuffer[2])).length;
		const own = api.createMapObjects({ map: { nodes: [], polylines: polylines.filter(l => l.osmReference.id === way).slice(-1) }, scale: tileScale, ground: { materialNumbers: numbers }, hasRoadSurface: true }).lines.getFeatures();
		return { laid, things, paint, materials: [...new Set(own.filter((f: any) => f.textureIdBuffer).flatMap((f: any) => [...f.textureIdBuffer]))] };
	};
	const before = draw(map.polylines, map.areas), after = draw(lines, map.areas.concat(ground));
	assert.ok(before.things > 0 && before.paint > 0, `before: ${before.things} things, ${before.paint} lines of paint`);
	assert.deepEqual([after.things, after.paint], [0, 0]);
	assert.deepEqual([before.materials, after.materials], [[numbers.asphalt_unmarked_road], [numbers.concrete]]);
	// both sides of the road where it runs along the basin and the shed: one quay
	const quay = after.laid.areas.filter(a => a.descriptor.type === 'quay');
	assert.ok(quay.some(({ rings: [{ nodes }] }) => nodes.length > 20));
});

test('towns and hills are what they were: no road and no ground of theirs changes', async () => {
	for (const name of ['54821_28082', '54894_28055', '54735_28238', '54882_28049']) {
		const [x, y] = name.split('_').map(Number), map: VectorFeatureCollection = await readMap(api, x, y), surroundings = api.getSurroundings(map);
		const before = JSON.stringify(api.typeLines(map, y, [], { own: surroundings }));
		assert.equal(JSON.stringify(api.typeLines(map, y, [], { own: surroundings, rules: own })), before, name);
		assert.deepEqual(api.typeGround(map, y, [], { own: surroundings, rules: own }), [], name);
		assert.deepEqual(api.typeGround(map, y, [], { own: surroundings, rules: harbour }), [], name);
		assert.equal(JSON.stringify(api.typeLines(map, y, [], { own: surroundings, rules: pick('waterway', 'path').concat(harbour) })), before, name);
		assert.ok(map.polylines.some(l => l.descriptor.roadClass === 'service' && !l.descriptor.surface), `${name} has service roads to get wrong`);
	}
	const Known = readFileSync(new URL('../src/neighbours.ts', import.meta.url), 'utf8');
	assert.match(Known, /neighbourRules: readonly NeighbourRule\[\] = Object\.freeze\(\[waterwayRule, pathRule\]\)/, 'what typeLines does when it is not told');
});
