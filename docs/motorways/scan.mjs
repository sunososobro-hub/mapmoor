// Looks for faults of the decks, barriers and shoulders of motorways all over Taiwan, on the live map (#169):
//   NODE_USE_ENV_PROXY=1 node docs/motorways/scan.mjs [lat,lon ...] [--list] [--follow=150]
import {api, getGrounds, getTiles, make, Size, toMap} from './data.mjs';

const isListed = process.argv.includes('--list'), follow = +(process.argv.find(a => a.startsWith('--follow='))?.slice(9) ?? 0), asked = process.argv.slice(2).filter(a => !a.startsWith('--'));
const Places = asked.length ? asked.map(a => [a, ...a.split(',').map(Number)]) : [
	['圓山', 25.0748, 121.5264], ['汐止系統', 25.0665, 121.6485], ['南港系統', 25.0385, 121.6225], ['五股', 25.0795, 121.4455], ['鶯歌系統', 24.9583, 121.3243],
	['機場系統', 25.0335, 121.2916], ['楊梅', 24.9078, 121.1631], ['湖口', 24.8766, 121.0487], ['新竹系統', 24.7630, 121.0385], ['頭份', 24.6845, 120.9160],
	['西螺', 23.7900, 120.4700], ['臺中系統', 24.3070, 120.7010], ['彰化系統', 24.0905, 120.5240], ['雲林系統', 23.7010, 120.4760], ['嘉義系統', 23.4145, 120.3745],
	['臺南系統', 23.0550, 120.2620], ['仁德系統', 22.9550, 120.2550], ['高雄鼎金系統', 22.6655, 120.3235], ['竹田系統', 22.5800, 120.5300], ['霧峰系統', 24.0450, 120.6900], ['石碇', 25.0080, 121.6620], ['蘇澳', 24.6250, 121.8200]
];
const { motorway, motorwayLink } = api.getBridgeMarks(), Motorways = motorway | motorwayLink, sum = {km: 0, barriers: 0, faults: {}};
const isInside = (rings, x, z) => rings.reduce((inside, {nodes}) => { for (let i = 0, j = nodes.length - 1; i < nodes.length; j = i++) { const [a, b] = [nodes[i], nodes[j]]; if (a.y > z !== b.y > z && x < (b.x - a.x) * (z - a.y) / (b.y - a.y) + a.x) inside = !inside; } return inside; }, false);

for (const [name, lat, lon] of Places) {
	const tiles = await getTiles(lat, lon, 2), ground = await getGrounds(lat, lon), {scale} = tiles[0], middle = toMap(lat, lon), {before, after, edges} = make(tiles, ground, follow ? {follow} : {}), faults = {};
	const fault = (kind, [x, , z]) => { (faults[kind] ??= []).push(`${((x - middle.x) / scale).toFixed(0)},${((z - middle.z) / scale).toFixed(0)}`); };
	const isMotorway = l => l.descriptor.pathType === 'roadway' && /^motorway/.test(l.descriptor.roadClass ?? '');

	// 1. decks: others are as they were (a path beside a motorway goes as high as that), slopes change little by little, none lies in the ground
	before.forEach((s, i) => { const t = after[i]; if (!(t.flags & (Motorways | api.getBridgeMarks().beside)) && (s.ay !== t.ay || s.by !== t.by)) fault('another deck changed', [s.ax, 0, s.az]); });
	const ends = new Map(), bends = [], old = [];
	for (const [list, out] of [[after, bends], [before, old]]) {
		ends.clear();
		list.forEach((s, i) => { if (after[i].flags & Motorways) for (const [x, y, z, tx, ty, tz] of [[s.ax, s.ay, s.az, s.bx, s.by, s.bz], [s.bx, s.by, s.bz, s.ax, s.ay, s.az]]) { const key = [x, z, y].map(v => v.toFixed(3)).join(), length = Math.hypot(tx - x, tz - z); ends.set(key, [...ends.get(key) ?? [], {x, z, slope: (ty - y) / length, ux: (tx - x) / length, uz: (tz - z) / length}]); } });
		for (const list of ends.values()) list.forEach((a, i) => list.slice(i + 1).forEach(b => { if (a.ux * b.ux + a.uz * b.uz < -0.6) { out.push(Math.abs(a.slope + b.slope)); if (out === bends && out.at(-1) > 0.0701) fault('bends too much', [a.x, 0, a.z]); } }));
		out.sort((a, b) => a - b);
	}
	for (const s of after) if (s.flags & Motorways && s.ay - s.groundA < -0.1 * scale) fault('in the ground', [s.ax, 0, s.az]);

	// 2. barriers stand on no roadway, and not twice
	const C = 24 * scale, cells = new Map(), put = one => { const r = one.half ?? 0; for (let i = Math.floor((Math.min(one.ax, one.bx) - r) / C); i <= Math.floor((Math.max(one.ax, one.bx) + r) / C); i++) for (let j = Math.floor((Math.min(one.az, one.bz) - r) / C); j <= Math.floor((Math.max(one.az, one.bz) + r) / C); j++) { const key = `${i} ${j}`; cells.has(key) ? cells.get(key).push(one) : cells.set(key, [one]); } };
	const at = (x, z) => cells.get(`${Math.floor(x / C)} ${Math.floor(z / C)}`) ?? [], away = (o, x, z) => { const [dx, dz] = [o.bx - o.ax, o.bz - o.az], t = Math.min(1, Math.max(0, ((x - o.ax) * dx + (z - o.az) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(o.ax + dx * t - x, o.az + dz * t - z); };
	for (const {x, z, map} of tiles) { const over = new Set((map.bridges ?? []).map(b => b.osmReference?.id)); for (const l of map.polylines.filter(isMotorway)) if (!over.has(l.osmReference?.id)) l.nodes.slice(1).forEach((b, i) => { const a = l.nodes[i]; sum.km += Math.hypot(b.x - a.x, b.y - a.y) / scale / 1000; put({road: true, half: l.descriptor.width / 2 * scale, ax: x + a.x, az: z + a.y, bx: x + b.x, bz: z + b.y}); }); }
	for (const s of edges.decks) if (s.flags & Motorways) { put({deck: s, half: s.half, ax: s.ax, az: s.az, bx: s.bx, bz: s.bz}); sum.km += Math.hypot(s.bx - s.ax, s.bz - s.az) / scale / 1000; }
	edges.barriers.forEach((b, n) => b.points.slice(1).forEach((q, i) => put({n, bridge: b.kind === 'bridge', y: q[1], ax: b.points[i][0], az: b.points[i][2], bx: q[0], bz: q[2]})));
	edges.barriers.forEach(({points, kind, isShared}, n) => points.slice(2, -2).forEach(p => {
		const near = at(p[0], p[2]);
		// the two ways of a motorway may be drawn so near that they overlap: then it stands in the middle of that
		if (!isShared && near.some(o => (kind === 'bridge' ? o.deck && Math.abs((o.deck.ay + o.deck.by) / 2 - p[1]) < scale : o.road) && away(o, p[0], p[2]) < o.half - 0.15 * scale)) fault('on a roadway', p);
		if (near.some(o => o.n !== undefined && o.n !== n && o.bridge === (kind === 'bridge') && (!o.bridge || Math.abs(o.y - p[1]) < scale) && away(o, p[0], p[2]) < 0.3 * scale)) fault('twice', p);
	}));

	// 3. the pavement ends before the houses, where the road itself does
	for (const {edge, road} of edges.shoulders) edge.forEach(([x, , z], i) => {
		const tile = tiles.find(t => x >= t.x && z >= t.z && x < t.x + Size && z < t.z + Size);
		if (tile?.map.areas.some(({descriptor: d, rings}) => d.type === 'building' && !d.buildingRoofOnly && isInside(rings, x - tile.x, z - tile.z) && !isInside(rings, road[i][0] - tile.x, road[i][2] - tile.z))) fault('pavement in a house', edge[i]);
	});
	sum.barriers += edges.barriers.reduce((all, {points}) => all + points.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - points[i][0], p[2] - points[i][2]), 0), 0) / scale / 1000;
	for (const [kind, list] of Object.entries(faults)) sum.faults[kind] = (sum.faults[kind] ?? 0) + list.length;
	const show = list => list.length ? `${list.at(-1).toFixed(3)} (99%: ${list[Math.floor(list.length * 0.99)].toFixed(3)})` : '-';
	console.log(`${name}: ${bends.length} bends of decks, slope changes by ${show(old)} before, ${show(bends)} now; ${edges.barriers.length} barriers; ${Object.entries(faults).map(([k, l]) => `${k} ${l.length}${isListed ? ` [${l.slice(0, 8).join(' ')}]` : ''}`).join(', ') || 'no faults'}`);
}
console.log(`together ${sum.km.toFixed(0)} km of carriageways, ${sum.barriers.toFixed(0)} km of barriers; faults: ${JSON.stringify(sum.faults)}`);
