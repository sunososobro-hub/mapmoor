// Walls, fences and hedges are open where a way goes through them (#156), made up and on real tiles, from the public function
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inside, load } from './built.ts';
import expect from './expect.ts';

const api = load(), Size = 40075016.68 / 65536, scale = 1.1, [Room, WallWidth] = [0.6, 0.8];
const ground = { materialNumbers: Object.fromEntries(api.getGroundMaterials().map((name: string, i: number) => [name, i])) };
type Point = [number, number];
type Line = { type: string, osmReference: { type: number, id: number }, descriptor: any, nodes: any[] };
type Piece = { positionBuffer: Float32Array, normalBuffer: Float32Array, textureIdBuffer: Uint8Array };

let id = 0;
const line = (descriptor: object, ...points: Point[]): Line =>
	({ type: 'polyline', osmReference: { type: 2, id: ++id }, descriptor, nodes: points.map(([x, y]) => ({ type: 'node', x, y, rotation: 0, osmReference: null, descriptor: null })) });
const fence = (...points: Point[]) => line({ type: 'fence', fenceMaterial: 'metal', height: 2 }, ...points);
const wall = (wallType: string, ...points: Point[]) => line({ type: 'wall', wallType, height: 3 }, ...points);
const road = (width: number, ...points: Point[]) => line({ type: 'path', pathType: 'roadway', roadClass: 'service', pathMaterial: 'asphalt', width, lanesForward: 1, lanesBackward: 1 }, ...points);
const walk = (pathType: string, width: number, ...points: Point[]) => line({ type: 'path', pathType, width }, ...points);

const build = (polylines: Line[], openBarriers: any = true, bridges?: Line[]): Piece[] =>
	api.createMapObjects({ map: { nodes: [], polylines, bridges }, scale, ground, openBarriers }).lines.getFeatures().filter((f: any) => f.type === 'hugging');
/** From where to where along x there is something, rounded to millimeters; the line lies at any z */
const spans = (pieces: Piece[], k = 0): Point[] => {
	const all = pieces.flatMap(({ positionBuffer: p }) => Array.from({ length: p.length / 9 }, (_, i): Point => {
		const at = [0, 3, 6].map(j => p[i * 9 + j + k]);
		return [Math.min(...at), Math.max(...at)];
	})).filter(([a, b]) => b - a > 1e-3).sort((a, b) => a[0] - b[0]);
	return all.reduce<Point[]>((sum, [a, b]) => {
		const last = sum[sum.length - 1];
		if (last && a <= last[1] + 0.01) last[1] = Math.max(last[1], b); else sum.push([a, b]);
		return sum;
	}, []).map(([a, b]) => [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000]);
};
const isNear = (got: Point[], want: Point[]): void => {
	expect(got.length).toBe(want.length);
	got.forEach((span, i) => span.forEach((at, k) => expect(Math.abs(at - want[i][k])).toBeLessThan(0.01)));
};
/** Half a gap in map units, for a way of so many meters that goes straight through */
const half = (width: number): number => (width / 2 + Room) * scale;
const Lot: Point[] = [[100, 300], [200, 300]];

test('a road straight through a fence: as wide as the road and some room on both sides', () => {
	for (const width of [3, 6, 9]) isNear(spans(build([fence(...Lot), road(width, [150, 250], [150, 350])])), [[100, 150 - half(width)], [150 + half(width), 200]]);
	// paths and cycleways too, with the width they have
	for (const kind of ['footway', 'cycleway']) isNear(spans(build([fence(...Lot), walk(kind, 2, [150, 250], [150, 350])])), [[100, 150 - half(2)], [150 + half(2), 200]]);
	isNear(spans(build([fence(...Lot), road(6, [150, 250], [150, 350])], { room: 2 })), [[100, 150 - 5 * scale], [150 + 5 * scale, 200]]);
});

test('at an angle the gap is longer, but not without end', () => {
	for (const degrees of [60, 45, 30]) {
		const a = degrees * Math.PI / 180, reach: Point = [60 * Math.cos(a), 60 * Math.sin(a)];
		const wide = half(4) / Math.sin(a);
		isNear(spans(build([fence(...Lot), road(4, [150 - reach[0], 300 - reach[1]], [150 + reach[0], 300 + reach[1]])])), [[100, 150 - wide], [150 + wide, 200]]);
	}
	const flattest = Math.sin(20 * Math.PI / 180);
	const flat = spans(build([fence([100, 300], [300, 300]), road(4, [100, 280], [300, 320])]));
	isNear(flat, [[100, 200 - half(4) / flattest], [200 + half(4) / flattest, 300]]);
	const same = [fence([100, 300], [300, 300]), road(4, [100, 280], [300, 320])], wide = half(4) / Math.sin(Math.atan2(40, 200));
	isNear(spans(build(same, { leastAngle: 5 })), [[100, 200 - wide], [200 + wide, 300]]);
	// 11 degrees: along it, for a game that says so
	isNear(spans(build(same, { leastCrossing: 15 })), [[100, 300]]);
});

test('a road that ends on the wall goes through, from either side and with the rounding of the map', () => {
	for (const end of [300, 299.8, 300.2]) for (const from of [250, 350]) {
		const got = spans(build([fence(...Lot), road(6, [150, from], [150, end])]));
		expect(got.length).toBe(2);
		expect(Math.abs(got[0][1] - (150 - half(6)))).toBeLessThan(0.02);
	}
	// where the fence ends at the gate as well
	isNear(spans(build([fence([100, 300], [150, 300]), road(6, [150, 250], [150, 350])])), [[100, 150 - half(6)]]);
	// a dead end beside it does not
	isNear(spans(build([fence(...Lot), road(6, [150, 250], [150, 296])])), [[100, 200]]);
});

test('a way along the wall opens nothing, nor does one that sways over it', () => {
	isNear(spans(build([fence(...Lot), road(6, [90, 300], [210, 300])])), [[100, 200]]);
	isNear(spans(build([fence(...Lot), road(6, [90, 302], [210, 302])])), [[100, 200]]);
	isNear(spans(build([fence(...Lot), walk('footway', 2, [90, 300.5], [130, 299.6], [170, 300.4], [210, 299.5])])), [[100, 200]]);
	// it comes through the gate and goes on along the inside: the gate alone is open
	isNear(spans(build([fence(...Lot), road(6, [150, 250], [150, 302], [210, 302])])), [[100, 150 - half(6)], [150 + half(6), 200]]);
});

test('bridges go over, unless the game has them on the ground; tunnels, rails and water open nothing', () => {
	const over = road(6, [150, 250], [150, 350]), lines = [fence(...Lot), over];
	const bridge: Line = { ...over, descriptor: { type: 'bridge', bridgeLayer: 1 } };
	isNear(spans(build(lines, true, [bridge])), [[100, 200]]);
	isNear(spans(build(lines, { isLowBridge: (way: Line) => way === over }, [bridge])), [[100, 150 - half(6)], [150 + half(6), 200]]);
	isNear(spans(build(lines, { isLowBridge: () => false }, [bridge])), [[100, 200]]);
	// a stream in its culvert
	for (const other of [{ type: 'waterway', width: 4 }, { type: 'path', pathType: 'railway', width: 3 }, { type: 'powerLine' }]) {
		isNear(spans(build([fence(...Lot), line(other, [150, 250], [150, 350])])), [[100, 200]]);
	}
	// The tiles are cut without tunnels (docs/d3.md), and what is read from OpenStreetMap itself leaves them out as well
	const { Osm } = inside(`export {default as Osm} from './vector/qualifiers/factories/osm/OSMPolylineQualifierFactory.ts';`);
	expect(new Osm().fromTags({ highway: 'service', tunnel: 'yes' })).toBeNull();
	expect(new Osm().fromTags({ highway: 'service' })[0].data.pathType).toBe('roadway');
});

test('several ways through one wall, and the short stub between two gates is left out', () => {
	const through = (x: number) => road(3, [x, 250], [x, 350]);
	isNear(spans(build([fence(...Lot), through(120), through(160), through(185)])), [
		[100, 120 - half(3)], [120 + half(3), 160 - half(3)], [160 + half(3), 185 - half(3)], [185 + half(3), 200]
	]);
	// 0.9 m between both
	const next = 120 + half(3) * 2 + 0.9 * scale;
	isNear(spans(build([fence(...Lot), through(120), through(next)])), [[100, 120 - half(3)], [next + half(3), 200]]);
	isNear(spans(build([fence(...Lot), through(120), through(next)], { leastPiece: 0.5 })), [[100, 120 - half(3)], [120 + half(3), next - half(3)], [next + half(3), 200]]);
	// a short one that nobody cuts stays
	isNear(spans(build([fence([100, 300], [100.5, 300]), through(160)])), [[100, 100.5]]);
});

test('a closed wall with its gate where its line begins, in a corner or beside one', () => {
	const ring = (...points: Point[]) => fence(...points, points[0]);
	const around: Point[] = [[150, 300], [200, 300], [200, 400], [100, 400], [100, 300]];
	const gate = [ring(...around), road(6, [150, 250], [150, 350])];
	const got = build(gate);
	expect(got.length).toBe(1);
	isNear(spans(got.map(piece => keep(piece, 300))), [[100, 150 - half(6)], [150 + half(6), 200]]);
	isNear(spans(got, 2), [[300, 400]]);
	// one meter beyond the first point: the gap goes round it
	const beside = [ring([149, 300], ...around.slice(1)), road(6, [150, 250], [150, 350])];
	isNear(spans(build(beside).map(piece => keep(piece, 300))), [[100, 150 - half(6)], [150 + half(6), 200]]);
	// elsewhere, so that the point is in the middle of what is left: one piece
	const behind = [ring(...around), road(6, [150, 350], [150, 450])];
	expect(build(behind).length).toBe(1);
	isNear(spans(build(behind).map(piece => keep(piece, 300))), [[100, 200]]);
});
/** The triangles of a piece that stand on the line z */
function keep(piece: Piece, z: number): Piece {
	const p = Array.from(piece.positionBuffer), on = p.flatMap((_, i) => i % 9 === 0 && [2, 5, 8].every(k => Math.abs(p[i + k] - z) < 0.01) ? p.slice(i, i + 9) : []);
	return { ...piece, positionBuffer: new Float32Array(on) };
}

test('a wall and a hedge are closed at both sides of the gap', () => {
	for (const kind of ['concrete', 'stone', 'hedge']) {
		const pieces = build([wall(kind, ...Lot), road(6, [150, 250], [150, 350])]), thick = WallWidth * scale, high = 3 * scale;
		isNear(spans(pieces), [[100, 150 - half(6)], [150 + half(6), 200]]);
		for (const x of [100, 150 - half(6), 150 + half(6), 200]) {
			let face = 0;
			for (const { positionBuffer: p } of pieces) for (let i = 0; i < p.length; i += 9) {
				if ([0, 3, 6].every(k => Math.abs(p[i + k] - x) < 0.01)) {
					const [u, v] = [[p[i + 3] - p[i], p[i + 4] - p[i + 1], p[i + 5] - p[i + 2]], [p[i + 6] - p[i], p[i + 7] - p[i + 1], p[i + 8] - p[i + 2]]];
					face += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
				}
			}
			expect(Math.abs(face - thick * high)).toBeLessThan(0.01);
		}
	}
});

test('a sidewalk on one side of the road makes the gap longer there only', () => {
	const points: Point[] = [[150, 250], [150, 350]];
	for (const side of ['left', 'right']) {
		const beside = line({ type: 'path', pathType: 'footway', width: 10, side }, ...points), made = api.createMapObjects({ map: { nodes: [], polylines: [beside] }, scale, ground }).lines.getFeatures()[0];
		const [[from, to]] = spans([made]), got = spans(build([fence(...Lot), road(6, ...points), beside]));
		expect(Math.abs(to - from - 5 * scale)).toBeLessThan(0.01);
		isNear(got, [[100, Math.min(150 - half(6), from - Room * scale)], [Math.max(150 + half(6), to + Room * scale), 200]]);
	}
});

test('two tiles open the same gap over the edge between them', () => {
	const Buffer = Size * 64 / 4096;
	// the same land from two tiles, each with what lies up to its buffer
	const clip = (points: Point[], dx: number): Point[] => {
		const [[ax, az], [bx, bz]] = points, at = (x: number): Point => [x - dx, ax === bx ? az : az + (bz - az) * (x - ax) / (bx - ax)], low = dx - Buffer, high = dx + Size + Buffer;
		return ax === bx ? [[ax - dx, az], [bx - dx, bz]] : [at(Math.min(high, Math.max(low, ax))), at(Math.min(high, Math.max(low, bx)))];
	};
	for (const x of [Size - 6, Size - 2, Size, Size + 1, Size + 5]) for (const lean of [0, 20]) {
		const [own, next] = [0, Size].map(dx => spans(build([fence(...clip([[Size - 90, 300], [Size + 90, 300]], dx)), road(6, ...clip([[x - lean, 260], [x + lean, 340]], dx))])).map(([a, b]): Point => [a + dx, b + dx]));
		const wide = half(6) / Math.sin(Math.atan2(80, lean * 2));
		const both = [...own, ...next].filter(([a, b]) => b - a > 0.01);
		const want: Point[] = [[Size - 90, Math.min(Size, x - wide)], [Math.min(Size, x + wide), Size], [Size, Math.max(Size, x - wide)], [Math.max(Size, x + wide), Size + 90]];
		isNear(both, want.filter(([a, b]) => b - a > 0.01));
	}
});

test('without a way through it, or without the option, every byte is as before', () => {
	const digest = (pieces: Piece[]) => JSON.stringify(pieces.map(p => [p.positionBuffer, p.normalBuffer, p.textureIdBuffer].map(b => Array.from(b))));
	const quiet = [wall('stone', [100, 300], [200, 300], [200, 300], [220, 340]), fence([100, 400], [200, 420]), road(6, [90, 350], [210, 350])];
	expect(digest(build(quiet))).toBe(digest(build(quiet, false)));
	const crossed = [wall('stone', ...Lot), road(6, [150, 250], [150, 350])];
	expect(digest(build(crossed, undefined))).toBe(digest(build(crossed)));
	expect(digest(build(crossed, false)) === digest(build(crossed))).toBe(false);
	isNear(spans(build(crossed, false)), [[100, 200]]);
	// the others of the same map too
	const other = wall('hedge', [300, 300], [400, 320]);
	expect(digest(build([...crossed, other]).slice(-1))).toBe(digest(build([other], false)));
	// walls against the sea have gaps of their own (#119)
	const sea = line({ type: 'wall', wallType: 'concrete', height: 1, isSeaWall: true }, ...Lot);
	expect(digest(build([sea, crossed[1]]))).toBe(digest(build([sea], false)));
});

// The guard: on every real tile here, nobody who keeps to the middle of a road or path runs into a wall
const Folders = ['fixtures', 'fixtures/neighbours', 'fixtures/shore'];
/** How often the middle of a way meets a fence or wall as built. Less than 10 degrees is along it */
function count(map: any, pieces: Piece[]): number {
	const bridges = new Set((map.bridges ?? []).map((b: Line) => b.osmReference?.id)), met = new Set<string>();
	const ways: Line[] = map.polylines.filter((l: Line) => ['roadway', 'footway', 'cycleway'].includes(l.descriptor.pathType) && !l.descriptor.side && !bridges.has(l.osmReference?.id));
	for (const { positionBuffer: p } of pieces) for (let i = 0; i < p.length; i += 9) {
		if (p[i] !== p[i + 6] || p[i + 2] !== p[i + 8] || p[i + 7] - p[i + 1] < 0.1) continue;
		const [ax, az, bx, bz] = [p[i], p[i + 2], p[i + 3], p[i + 5]];
		for (const { nodes, osmReference } of ways) for (let j = 1; j < nodes.length; j++) {
			const [c, d] = [nodes[j - 1], nodes[j]], [dx, dz, wx, wz] = [bx - ax, bz - az, d.x - c.x, d.y - c.y], cross = dx * wz - dz * wx;
			if (Math.abs(cross) < Math.sin(Math.PI / 18) * Math.hypot(dx, dz) * Math.hypot(wx, wz)) continue;
			const [s, t] = [((c.x - ax) * wz - (c.y - az) * wx) / cross, ((c.x - ax) * dz - (c.y - az) * dx) / cross];
			// both faces of a wall, and its two triangles, are one place
			if (s >= 0 && s <= 1 && t >= 0 && t <= 1) met.add(`${osmReference.id}/${Math.round((ax + dx * s) / 4)}/${Math.round((az + dz * s) / 4)}`);
		}
	}
	return met.size;
}

test('no wall stands across a road or path on the real tiles', async () => {
	let [before, after] = [0, 0];
	for (const folder of Folders) for (const file of readdirSync(new URL(folder, import.meta.url)).filter(name => name.endsWith('.pbf'))) {
		const [x, y] = file.split(/[_.]/).map(Number), data = new Uint8Array(readFileSync(new URL(`${folder}/${file}`, import.meta.url)));
		const map = await api.createVectorTileReader(async () => data.slice().buffer).getCollection({ x, y, zoom: 16 });
		for (const node of map.polylines.flatMap((l: Line) => l.nodes)) [node.x, node.y] = [Size - node.y, node.x];
		const get = (openBarriers: boolean) => api.createMapObjects({ map, scale, ground, hasSeaWalls: true, openBarriers }).lines.getFeatures().filter((f: any) => f.type === 'hugging');
		before += count(map, get(false));
		after += count(map, get(true));
	}
	expect(before).toBeGreaterThan(1);
	expect(after).toBe(0);
	console.log(`walls across ways on the real tiles here: ${before} before, ${after} now`);
});
