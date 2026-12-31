// What the lines of real tiles are judged to be, whether the tiles agree about them at their edges, and how long it takes (#43).
//   NODE_USE_ENV_PROXY=1 node docs/n1/check.mjs [lat,lon ...]     LIST=1 prints every line; SIZE=3 takes 3 x 3 tiles at each place
import {readFileSync} from 'node:fs';
import path from 'node:path';

const Mapmoor = new Function(`${readFileSync(path.resolve(import.meta.dirname, '../../dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
const Size = 40075016.68 / 65536, Count = +(process.env.SIZE ?? 3);
const Places = process.argv.length > 2 ? Object.fromEntries(process.argv.slice(2).map(at => [at, at.split(',').map(Number)])) : {
	'綠島南寮': [22.65607, 121.47499], '烏來山區': [24.8300, 121.5400], '武陵': [24.3700, 121.3100], '台北信義': [25.0339, 121.5645],
	'台中市區': [24.1430, 120.6800], '中壢': [24.9537, 121.2256], '九份': [25.1096, 121.8443], '嘉義鄉下': [23.5000, 120.4000], '楊梅': [24.9123, 121.1440]
};
const source = Mapmoor.createVectorTileSource({endpoint: 'https://map.jovenven.com', index: 'v/map.json'});
const bytes = new Map(), full = new Map(), light = new Map(), spent = {own: [], around: [], judge: []};
const fetchTile = (x, y) => { const key = `${x}/${y}`; if (!bytes.has(key)) bytes.set(key, source.fetchVectorTile(x, y, 16)); return bytes.get(key).then(data => data && data.slice(0)); };
const reader = Mapmoor.createVectorTileReader(fetchTile);
const move = map => {
	const nodes = new Set([...map.polylines.flatMap(l => l.nodes), ...map.areas.flatMap(a => a.rings.flatMap(r => r.nodes))]);
	for (const node of nodes) [node.x, node.y] = [Size - node.y, node.x];
	return map;
};
const keep = (store, key, make) => { if (!store.has(key)) store.set(key, make()); return store.get(key); };
const getMap = (x, y) => keep(full, `${x}/${y}`, () => reader.getCollection({x, y, zoom: 16}).then(move));
const getAround = (x, y) => keep(light, `${x}/${y}`, async () => {
	await fetchTile(x, y);
	const start = performance.now(), map = move(await reader.getFeaturesOfTypes(x, y, 16, Mapmoor.getNeighbourTileTypes())), out = Mapmoor.getSurroundings(map);
	spent.around.push(performance.now() - start);
	return out;
});

async function judge(x, y) {
	const map = await getMap(x, y);
	let start = performance.now();
	const own = Mapmoor.getSurroundings(map), asked = Mapmoor.getTilesToAsk(own, y);
	spent.own.push(performance.now() - start);
	const around = await Promise.all(asked.map(async ([dx, dy]) => ({dx, dy, surroundings: await getAround(x + dx, y + dy)})));
	start = performance.now();
	const lines = Mapmoor.typeLines(map, y, around, {own});
	spent.judge.push(performance.now() - start);
	return {lines, asked: asked.length, same: lines === map.polylines, map};
}

let seams = 0, bad = 0;
for (const [name, [lat, lon]] of Object.entries(Places)) {
	const cx = Math.floor((lon + 180) / 360 * 65536), cy = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 65536);
	const half = (Count - 1) / 2, got = new Map(), sums = {};
	let asked = 0;
	for (let y = cy - half; y <= cy + half; y++) for (let x = cx - half; x <= cx + half; x++) {
		const result = await judge(x, y).catch(() => null);
		if (!result) continue;
		got.set(`${x}/${y}`, result);
		asked += result.asked;
		for (const {descriptor: d, nodes, osmReference} of result.lines) {
			const length = nodes.slice(1).reduce((sum, n, i) => sum + Math.hypot(n.x - nodes[i].x, n.y - nodes[i].y), 0) * Math.cos(lat * Math.PI / 180);
			const key = d.judged ? `${d.waterwayType ?? d.pathClass}→${d.judged.type}` : d.type === 'waterway' ? d.waterwayType : null;
			if (key) sums[key] = (sums[key] ?? 0) + length;
			if (process.env.LIST && key && x === cx && y === cy) console.log(`  way/${osmReference.id} ${key} ${length.toFixed(0)} m 寬 ${d.width} 把握 ${d.judged?.confidence ?? '標籤'} ${nodes.map(n => `${n.x.toFixed(0)},${n.y.toFixed(0)}`).slice(0, 6).join(' ')}`);
		}
	}
	// A line over the edge of two tiles: the last stretch before it is judged by one tile, the first after it by the other. The one that
	// asks has to say of the other's stretch what the other says: judge both squares from either side
	for (const [key, {map}] of got) {
		const [x, y] = key.split('/').map(Number);
		for (const [dx, dy] of [[1, 0], [0, 1]]) {
			const next = got.get(`${x + dx}/${y + dy}`);
			if (!next) continue;
			const cross = lines => lines.filter(l => l.descriptor.judged).flatMap(l => l.nodes.slice(1).flatMap((b, i) => {
				const a = l.nodes[i], [p, q, o, r] = dx ? [a.y, b.y, a.x, b.x] : [a.x, b.x, a.y, b.y], at = dx ? Size : 0;
				return (p - at) * (q - at) < 0 ? [{id: l.osmReference.id, at: o + (r - o) * (at - p) / (q - p), d: l.descriptor.judged}] : [];
			}));
			const crossNext = next.lines.filter(l => l.descriptor.judged).flatMap(l => l.nodes.slice(1).flatMap((b, i) => {
				const a = l.nodes[i], [p, q, o, r] = dx ? [a.y, b.y, a.x, b.x] : [a.x, b.x, a.y, b.y], at = dx ? 0 : Size;
				return (p - at) * (q - at) < 0 ? [{id: l.osmReference.id, at: o + (r - o) * (at - p) / (q - p), d: l.descriptor.judged}] : [];
			}));
			for (const a of cross(got.get(key).lines)) {
				const b = crossNext.find(b => b.id === a.id && Math.abs(b.at - a.at) < 1);
				if (!b) continue;
				seams++;
				if (a.d.type !== b.d.type) { bad++; if (process.env.LIST) console.log(`  接縫換類型 way/${a.id} ${a.d.type} ${a.d.confidence} | ${b.d.type} ${b.d.confidence}`); }
			}
		}
	}
	console.log(`${name} ${cx}/${cy}: ${Object.entries(sums).map(([k, v]) => `${k} ${v.toFixed(0)} m`).join('，') || '沒有'}；每塊問鄰居 ${(asked / got.size).toFixed(1)} 塊`);
}
const average = list => (list.reduce((a, b) => a + b, 0) / (list.length || 1)).toFixed(2);
console.log(`接縫 ${seams} 處，剛好在接縫換類型 ${bad} 處`);
console.log(`每塊平均：整理自己 ${average(spent.own)} ms，讀一塊鄰居 ${average(spent.around)} ms，判定 ${average(spent.judge)} ms（最久 ${Math.max(...spent.judge).toFixed(1)}）`);
