// Walls, fences and hedges keep off the roads beside them (#195), made up and on real tiles, from the public function
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { load } from './built.ts';
import expect from './expect.ts';

const api = load(), Size = 611.4962158203125, scale = 1.1, [Room, WallWidth, View] = [1, 0.8, 8.8 * 1.1];
const ground = { materialNumbers: Object.fromEntries(api.getGroundMaterials().map((name: string, i: number) => [name, i])) };
type Point = [number, number];
type Line = { type: string, osmReference: { type: number, id: number }, descriptor: any, nodes: any[] };
type Face = { a: Point, b: Point, top: number };

let id = 0;
// made up in meters
const toNodes = (points: Point[]) => points.map(([x, y]) => ({ type: 'node', x: x * scale, y: y * scale, rotation: 0, osmReference: null, descriptor: null }));
const line = (descriptor: object, ...points: Point[]): Line => ({ type: 'polyline', osmReference: { type: 2, id: ++id }, descriptor, nodes: toNodes(points) });
const wall = (...points: Point[]) => line({ type: 'wall', wallType: 'concrete', height: 3 }, ...points);
const fence = (...points: Point[]) => line({ type: 'fence', fenceMaterial: 'metal', height: 2 }, ...points);
const road = (width: number, ...points: Point[]) => line({ type: 'path', pathType: 'roadway', roadClass: 'residential', pathMaterial: 'asphalt', width, lanesForward: 1, lanesBackward: 1 }, ...points);
const area = (type: string, ...points: Point[]) => ({ type: 'area', osmReference: { type: 2, id: ++id }, descriptor: { type }, rings: [{ type: 0, nodes: toNodes([...points, points[0]]) }] });

const build = (polylines: Line[], clearBarriers: any = true, more: any = {}) => {
	const made = api.createMapObjects({ map: { nodes: [], polylines, areas: more.areas ?? [], bridges: more.bridges }, scale, ground, openBarriers: true, clearBarriers });
	return { ...made, pieces: made.lines.getFeatures() };
};
/** What stands, as seen from above: the lower edge of every upright face, in meters */
const getFaces = (pieces: any[], by = scale): Face[] => pieces.filter(f => f.type === 'hugging').flatMap(({ positionBuffer: p }) => {
	const faces: Face[] = [];
	for (let i = 0; i < p.length; i += 9) for (const [j, k, l] of [[0, 3, 6], [3, 6, 0], [6, 0, 3]]) {
		const [dx, dz] = [p[i + k] - p[i + j], p[i + k + 2] - p[i + j + 2]];
		if (Math.abs(p[i + j + 1]) < 1e-3 && Math.abs(p[i + k + 1]) < 1e-3 && p[i + l + 1] > 0.5 && Math.hypot(dx, dz) > 1e-3) faces.push({ a: [p[i + j] / by, p[i + j + 2] / by], b: [p[i + k] / by, p[i + k + 2] / by], top: p[i + l + 1] / by });
	}
	return faces;
});
const getDistance = ([x, z]: Point, [ax, az]: Point, [bx, bz]: Point) => {
	const [dx, dz] = [bx - ax, bz - az], t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
	return Math.hypot(ax + dx * t - x, az + dz * t - z);
};
const walk = ({ a, b }: Face, step = 0.25): Point[] => {
	const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
	return Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
};
/** From the edge of the asphalt to the nearest face */
const getGap = (faces: Face[], ...roads: Line[]) => Math.min(...faces.flatMap(f => walk(f)).flatMap(p => roads.flatMap(({ nodes, descriptor }) => nodes.slice(1).map((b, i) =>
	getDistance(p, [nodes[i].x / scale, nodes[i].y / scale], [b.x / scale, b.y / scale]) - descriptor.width / 2))));
const near = (value: number, wanted: number, by = 0.03) => { if (!(Math.abs(value - wanted) <= by)) throw new Error(`${value} is not ${wanted}`); };
const isInside = ([x, z]: Point, ring: Point[]) => ring.reduce((is, [bx, bz], i) => {
	const [ax, az] = ring.at(i - 1)!;
	return (az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax ? !is : is;
}, false);
const at = (faces: Face[], z: number) => faces.flatMap(({ a, b }) => (a[1] - z) * (b[1] - z) < 0 ? [a[0] + (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1])] : []).sort((p, q) => p - q);

const street = road(6, [100, -5], [100, 300]);

test('left out or false, nothing changes', () => {
	const lines = [street, wall([103, 50], [103, 200]), fence([96, 50], [96, 200])];
	const get = (options: object) => api.createMapObjects({ map: { nodes: [], polylines: lines }, scale, ground, openBarriers: true, ...options });
	expect(JSON.stringify(get({ clearBarriers: false }).lines.getFeatures())).toBe(JSON.stringify(get({}).lines.getFeatures()));
	expect('barrierRoom' in get({})).toBe(false);
});

test('a wall along a road stands a meter from its edge, straight, and the one on the other side too', () => {
	const walls = [wall([103, 50], [103, 200]), wall([97.5, 50], [97.5, 200])], { pieces, barrierRoom } = build([street, ...walls]), faces = getFaces(pieces);
	near(getGap(faces, street), Room);
	for (const z of [55, 120, 195]) {
		const xs = at(faces, z);
		near(xs[0], 100 - 3 - Room - WallWidth); near(xs.at(-1)!, 100 + 3 + Room + WallWidth);
	}
	near(barrierRoom!.moved, 300, 0.1);
	expect([barrierRoom!.thinned, barrierRoom!.gone, barrierRoom!.over.length]).toEqual([0, 0, 0]);
	// where they are now is told as well, as lines of the map
	expect(barrierRoom!.barriers.map(({ nodes }: Line) => Math.round(nodes[0].x / scale * 10) / 10)).toEqual([104.4, 95.6]);
});

test('one that is far enough keeps its place, to the last digit', () => {
	const lines = [street, wall([104.5, 50], [104.5, 200], [140, 210]), fence([120, 20], [130, 60])];
	expect(JSON.stringify(build(lines).pieces)).toBe(JSON.stringify(build(lines, false).pieces));
});

test('a wall that comes up to the road at a slant bends gently and has room all along', () => {
	const faces = getFaces(build([street, wall([104, 50], [103, 150], [108, 250])]).pieces);
	near(getGap(faces, street), Room);
	// no step: between two places a meter apart it goes aside by little
	const xs = Array.from({ length: 190 }, (_, i) => at(faces, 52 + i)[0]);
	expect(Math.max(...xs.slice(1).map((x, i) => Math.abs(x - xs[i])))).toBeLessThan(0.25);
});

test('at a corner both sides go back and still meet', () => {
	const across = road(6, [100, 200], [200, 200]), faces = getFaces(build([street, across, wall([103, 100], [103, 197], [150, 197])]).pieces);
	near(getGap(faces, street, across), Room);
	// one body: every end of a face is the end of another one
	const ends = faces.flatMap(({ a, b }) => [a, b]);
	for (const p of ends) if (!(ends.filter(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.01).length > 1)) throw new Error(`open at ${p}`);
	near(Math.min(...faces.flatMap(({ a, b }) => [a[0], b[0]])), 104); near(Math.max(...faces.flatMap(({ a, b }) => [a[1], b[1]])), 196);
});

test('at the round corner of a junction the corner of the wall is cut off', () => {
	const across = road(6, [100, 200], [200, 200]), corner: Point[] = [[102.9, 196.9], [102.9, 191], [103.2, 193.5], [104.7, 195.3], [106.5, 196.8], [109, 197.1], [102.9, 196.9]];
	const lines = [street, across, wall([103, 100], [103, 197], [150, 197])], faces = getFaces(build(lines, { roadCorners: [corner] }).pieces);
	expect(faces.flatMap(f => walk(f)).filter(p => isInside(p, corner)).length).toBe(0);
	expect(at(faces, 185).length).toBeGreaterThan(1);
	expect(faces.some(({ a, b }) => Math.abs(b[0] - a[0]) > 0.5 && Math.abs(b[1] - a[1]) > 0.5)).toBe(true);
});

test('between two roads a wall stands in the middle, thinner where it has to be, and not at all where there is nothing left', () => {
	const beside = (x: number) => road(6, [x, -5], [x, 300]), stand = (x: number) => getFaces(build([street, beside(x), wall([103.1, 50], [103.1, 200])]).pieces);
	const wide = at(stand(109), 120);
	near(wide[0], 104); near(wide.at(-1)!, 104.8);
	const narrow = at(stand(107.5), 120);
	near(narrow[0], 103.65); near(narrow.at(-1)!, 103.85);
	expect(stand(106.1).length).toBe(0);
});

test('a house behind holds it: as far as it goes, then thinner, and never inside', () => {
	const house: Point[] = [[104.3, 100], [112, 100], [112, 130], [104.3, 130]], { pieces, barrierRoom } = build([street, wall([103.5, 50], [103.5, 200])], true, { areas: [area('building', ...house)] }), faces = getFaces(pieces);
	expect(faces.flatMap(f => walk(f)).filter(p => isInside(p, house)).length).toBe(0);
	expect(getGap(faces, street)).toBeGreaterThan(0.5);
	near(getGap(faces.filter(({ a, b }) => Math.max(a[1], b[1]) < 85 || Math.min(a[1], b[1]) > 145), street), Room);
	expect(barrierRoom!.thinned).toBeGreaterThan(25);
	// it stands all the way
	for (let z = 51; z < 200; z++) expect(at(faces, z + 0.5).length).toBeGreaterThan(1);
});

test('water and rails hold it as well', () => {
	const river = line({ type: 'waterway', width: 4 }, [106.4, -5], [106.4, 300]), rails = line({ type: 'path', pathType: 'railway', width: 1 }, [105.4, -5], [105.4, 300]);
	for (const hold of [river, rails]) expect(Math.max(...at(getFaces(build([street, hold, wall([103, 50], [103, 200])]).pieces), 120))).toBeLessThan(104.41);
	const pond = area('water', [104.2, -5], [140, -5], [140, 300], [104.2, 300]);
	expect(Math.max(...at(getFaces(build([street, wall([103, 50], [103, 200])], true, { areas: [pond] }).pieces), 120))).toBeLessThan(104.21);
});

test('a gate goes with the wall, as wide as before', () => {
	const drive = road(4, [100, 120], [130, 120]), faces = getFaces(build([street, drive, wall([103, 50], [103, 200])]).pieces);
	expect(at(faces, 120).length).toBe(0);
	const ends = faces.flatMap(({ a, b }) => [a, b]).filter(([, z]) => Math.abs(z - 120) < 10);
	near(Math.min(...ends.map(([, z]) => Math.abs(z - 120))), 2.6);
	for (const [x] of ends) expect(x).toBeGreaterThan(103.97);
});

test('no farther than `most`: what would have to is told, and what would stay on the road is not built', () => {
	const big = road(20, [100, -5], [100, 300]), { pieces, barrierRoom } = build([big, wall([103, 50], [103, 200])]);
	expect(getFaces(pieces).length).toBe(0);
	expect(barrierRoom!.over.length).toBe(1);
	near(barrierRoom!.over[0].wanted, 8.4); near(barrierRoom!.over[0].length, 150, 0.1);
	near(barrierRoom!.gone, 150, 1);
	near(getGap(getFaces(build([big, wall([103, 50], [103, 200])], { most: 9 }).pieces), big), Room);
});

test('a wall that ends at another one still does, and lines end to end stay one wall', () => {
	const faces = getFaces(build([street, wall([103, 50], [103, 120]), wall([150, 120], [103, 120]), wall([103, 120], [103, 200]), wall([103, 80], [140, 80])]).pieces);
	near(getGap(faces, street), Room, 0.05);
	for (let z = 51; z < 199; z++) expect(at(faces, z + 0.5).length).toBeGreaterThan(1);
	// both side walls begin in the middle of the new one
	for (const z of [80, 120]) near(Math.min(...faces.filter(({ a, b }) => Math.abs(a[0] - b[0]) > 10 && Math.abs(a[1] - z) < 1).flatMap(({ a, b }) => [a[0], b[0]])), 104.4, 0.05);
});

test('a road on a bridge moves nothing, nor does a barrier move that has to stay', () => {
	const lines = [street, wall([103, 50], [103, 200])], before = JSON.stringify(build(lines, false).pieces);
	expect(JSON.stringify(build(lines, true, { bridges: [street] }).pieces)).toBe(before);
	expect(JSON.stringify(build(lines, { isMovable: () => false }).pieces)).toBe(before);
	expect(JSON.stringify(build(lines, { isLowBridge: () => true }, { bridges: [street] }).pieces)).not.toBe(before);
});

test('concrete lies between the road and a wall that went aside', () => {
	const { pieces } = build([street, wall([103, 50], [103, 200])]), strips = pieces.filter((f: any) => f.type === 'projected' && f.textureIdBuffer[0] === ground.materialNumbers.concrete);
	const isOn = ([x, z]: Point) => strips.some(({ positionBuffer: p }: any) => Array.from({ length: p.length / 9 }, (_, i) => [0, 3, 6].map((k): Point => [p[i * 9 + k] / scale, p[i * 9 + k + 2] / scale])).some(t => isInside([x, z], t)));
	for (let z = 50.55; z < 200; z += 7.3) for (const x of [103.05, 103.4, 103.95]) if (!isOn([x, z])) throw new Error(`bare at ${x}, ${z}`);
	expect(strips.every((f: any) => f.zIndex > 10 && f.zIndex < 11)).toBe(true);
});

/** A line as the tile has it that begins at (0, from) in meters */
const clip = (points: Point[], from: number): Point[] => {
	const [low, high] = [from - View / scale, from + Size / scale + View / scale], out: Point[] = [];
	points.slice(1).forEach((b, i) => {
		const a = points[i], ends = [low, high].map(v => (v - a[1]) / (b[1] - a[1])).sort((p, q) => p - q), [s, t] = [Math.max(0, ends[0]), Math.min(1, ends[1])];
		if (s < t) for (const r of out.length === 0 ? [s, t] : [t]) out.push([a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r - from]);
	});
	return out;
};
test('two tiles come to the same place where a wall goes over the edge between them', () => {
	const edge = Size / scale;
	let seed = 5; const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
	for (let n = 0; n < 60; n++) {
		// what one tile sees goes on for some meters past the edge, and what is asked of the wall changes just there
		const long = Array.from({ length: 15 }, (_, i) => edge - 140 + i * 20), slant = (random() - 0.5) * 0.3;
		const middle = long.map((z): Point => [200 + slant * (z - edge), z]), off = 2 + random() * 2.5, sway = random() * 1.2;
		const barrier = long.map((z, i): Point => [200 + slant * (z - edge) + off + sway * (random() - 0.5), z + (i % 2)]);
		const width = 4 + random() * 4, change = edge + (random() - 0.5) * 30;
		const wide = middle.filter(([, z]) => z <= change), rest = middle.filter(([, z]) => z >= change), stand = n % 3 === 0 ? fence : wall;
		const get = (from: number) => getFaces(build([road(width, ...clip(wide, from)), road(width + 2, ...clip(rest, from)), stand(...clip(barrier, from))].filter(({ nodes }) => nodes.length > 1)).pieces);
		// the end of a wall is two faces that meet on its line
		const ends = (faces: Face[], z: number) => faces.flatMap(({ a, b }) => [a, b]).filter(p => Math.abs(p[1] - z) < 0.005)
			.map(([x]) => x).sort((p, q) => p - q).filter((x, i, all) => i === 0 || x - all[i - 1] > 0.01);
		const [west, east] = [ends(get(0), edge), ends(get(edge), 0)];
		if (!west.some(x => east.some(y => Math.abs(x - y) < 0.06))) throw new Error(`${n}: ${west} | ${east}`);
	}
});

// The guard: on every real tile here
const Folders = ['fixtures', 'fixtures/neighbours', 'fixtures/shore'];
test('on the real tiles no wall along a road stands on it', async () => {
	let [before, after, length, ms] = [0, 0, 0, 0];
	for (const folder of Folders) for (const file of readdirSync(new URL(folder, import.meta.url)).filter(name => name.endsWith('.pbf'))) {
		const [x, y] = file.split(/[_.]/).map(Number), data = new Uint8Array(readFileSync(new URL(`${folder}/${file}`, import.meta.url)));
		const map = await api.createVectorTileReader(async () => data.slice().buffer).getCollection({ x, y, zoom: 16 }), own = Math.cosh(Math.PI * (1 - 2 * (y + 0.5) / 65536));
		const nodes = new Set<any>([...map.polylines, ...map.bridges ?? [], ...map.areas.flatMap((a: any) => a.rings)].flatMap((l: any) => l.nodes));
		for (const node of nodes) [node.x, node.y] = [Size - node.y, node.x];
		const bridges = new Set((map.bridges ?? []).map((b: Line) => b.osmReference?.id)), cells = new Map<string, any[]>();
		for (const { descriptor: d, nodes, osmReference } of map.polylines as Line[]) if (d.pathType === 'roadway' && !bridges.has(osmReference?.id)) nodes.slice(1).forEach((b, i) => {
			const [p, q]: Point[] = [[nodes[i].x / own, nodes[i].y / own], [b.x / own, b.y / own]], half = (d.width || 6) / 2, key = (v: number) => Math.floor(v / 20);
			for (let m = key(Math.min(p[0], q[0]) - half); m <= key(Math.max(p[0], q[0]) + half); m++) for (let n = key(Math.min(p[1], q[1]) - half); n <= key(Math.max(p[1], q[1]) + half); n++) cells.set(`${m}/${n}`, [...cells.get(`${m}/${n}`) ?? [], { p, q, half }]);
		});
		/** Meters of face on the asphalt of a road that runs the same way */
		const count = (clearBarriers: boolean) => {
			const start = performance.now(), faces = getFaces(api.createMapObjects({ map, scale: own, ground, hasSeaWalls: true, openBarriers: true, clearBarriers }).lines.getFeatures(), own);
			if (clearBarriers) { ms += performance.now() - start; length += faces.length; }
			return faces.reduce((sum, face) => sum + walk(face).slice(1).filter(s => s.every(v => v >= 0 && v <= Size / own)).filter(s => (cells.get(`${Math.floor(s[0] / 20)}/${Math.floor(s[1] / 20)}`) ?? []).some(({ p, q, half }) => {
				const [dx, dz, fx, fz] = [q[0] - p[0], q[1] - p[1], face.b[0] - face.a[0], face.b[1] - face.a[1]], t = ((s[0] - p[0]) * dx + (s[1] - p[1]) * dz) / (dx * dx + dz * dz);
				return t >= 0 && t <= 1 && getDistance(s, p, q) < half - 0.03 && Math.abs(dx * fz - dz * fx) < Math.sin(Math.PI / 9) * Math.hypot(dx, dz) * Math.hypot(fx, fz);
			})).length * 0.25, 0);
		};
		before += count(false); after += count(true);
	}
	console.log(`faces along a road and on it, on the real tiles here: ${before} m before, ${after} m now`);
	expect(before).toBeGreaterThan(50);
	expect(after).toBe(0);
});
