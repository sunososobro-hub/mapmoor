// What real places are judged to be, a town, a village or neither (#162), whether tiles agree at their edges, how often a road changes, and the cost.
//   NODE_USE_ENV_PROXY=1 node docs/162/judge.mjs [lat,lon ...]     SIZE=3 takes 3 x 3 tiles at each place, MAP=1 prints a map of the middle tile, LIST=1 the roads that change more than once
import {readFileSync} from 'node:fs';
import path from 'node:path';

const Mapmoor = new Function(`${readFileSync(path.resolve(import.meta.dirname, '../../dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
const Size = 40075016.68 / 65536, half = ((+process.env.SIZE || 3) - 1) / 2;
const Places = process.argv.length > 2 ? {'': Object.fromEntries(process.argv.slice(2).map(at => [at, at.split(',').map(Number)]))} : {
	'市區': {
		'蘆洲': [25.0850, 121.4730], '蘆洲河邊': [25.0930, 121.4660], '台北 101': [25.0339, 121.5645], '台南中西區': [22.9920, 120.2030], '楊梅': [24.9123, 121.1440],
		'虎尾': [23.7080, 120.4310], '羅東': [24.6770, 121.7690], '埔里': [23.9650, 120.9680], '恆春': [22.0030, 120.7440], '東港': [22.4650, 120.4520],
		'淡水老街': [25.1700, 121.4400], '旗山': [22.8870, 120.4830], '內湖科園': [25.0790, 121.5750], '林口': [25.0770, 121.3900], '竹科': [24.7800, 121.0050],
		'基隆': [25.1290, 121.7420], '天母': [25.1180, 121.5300], '玉里': [23.3340, 121.3150], '花蓮市': [23.9770, 121.6060], '瑞芳': [25.1085, 121.8060],
		'馬公': [23.5660, 119.5660], '集集': [23.8290, 120.7860], '南方澳': [24.5840, 121.8670]
	},
	'鄉公所、老街': {'瑞穗': [23.4970, 121.3760], '九份老街': [25.1096, 121.8443], '烏來老街': [24.8635, 121.5510], '小琉球白沙': [22.3534, 120.3845], '恆春墾丁街': [21.9455, 120.7975]},
	'村落': {
		'綠島南寮': [22.6614, 121.4740], '綠島公館': [22.6770, 121.4960], '金瓜石': [25.1085, 121.8575], '九份山路': [25.1060, 121.8390], '馬崗漁港': [25.0165, 122.0010],
		'卯澳': [25.0150, 121.9880], '深澳漁港': [25.1290, 121.8190], '菁寮': [23.3560, 120.3625], '土溝': [23.3720, 120.3960], '司馬庫斯': [24.5790, 121.3345],
		'清境': [24.0560, 121.1620], '奮起湖': [23.5040, 120.6950], '蘭嶼紅頭': [22.0300, 121.5560], '東石農村': [23.4600, 120.2000], '平溪': [25.0255, 121.7390],
		'霧台': [22.7440, 120.7310], '王功漁港': [23.9690, 120.3260], '武陵': [24.3700, 121.3100], '嘉義鄉下': [23.5000, 120.4000]
	}
};
const source = Mapmoor.createVectorTileSource({endpoint: 'https://map.jovenven.com', index: 'v/map.json'});
const bytes = new Map(), full = new Map(), light = new Map(), times = [];
const fetchTile = (x, y) => { const key = `${x}/${y}`; if (!bytes.has(key)) bytes.set(key, source.fetchVectorTile(x, y, 16)); return bytes.get(key).then(data => data && data.slice(0)); };
const reader = Mapmoor.createVectorTileReader(fetchTile);
const move = map => { for (const node of new Set([...map.polylines.flatMap(l => l.nodes), ...map.areas.flatMap(a => a.rings.flatMap(r => r.nodes))])) [node.x, node.y] = [Size - node.y, node.x]; return map; };
const keep = (store, key, make) => { if (!store.has(key)) store.set(key, make()); return store.get(key); };
const getMap = (x, y) => keep(full, `${x}/${y}`, () => reader.getCollection({x, y, zoom: 16}).then(move).catch(() => null));
const getAround = (x, y) => keep(light, `${x}/${y}`, () => reader.getFeaturesOfTypes(x, y, 16, Mapmoor.getNeighbourTileTypes()).then(move).then(Mapmoor.getSurroundings).catch(() => null));
const judged = new Map(), read = new Set();
const judge = (x, y) => keep(judged, `${x}/${y}`, async () => {
	const map = await getMap(x, y);
	if (!map) return null;
	const own = Mapmoor.getSurroundings(map);
	let start = performance.now();
	const asked = Mapmoor.getSettlementTilesToAsk(own, y);
	let spent = performance.now() - start;
	const around = (await Promise.all(asked.map(async ([dx, dy]) => ({dx, dy, surroundings: await getAround(x + dx, y + dy)})))).filter(t => t.surroundings);
	asked.forEach(([dx, dy]) => read.add(`${x + dx}/${y + dy}`));
	start = performance.now();
	const settlement = Mapmoor.getSettlement({own, around, tileY: y});
	spent += performance.now() - start;
	times.push(spent);
	return {map, settlement, asked: asked.length};
});
const Names = {town: '市區', village: '村落', none: '沒有聚落'}, Classes = ['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'trunk'];
let seams = 0, apart = 0, roads = 0, changes = [0, 0, 0];

for (const [kind, places] of Object.entries(Places)) {
	console.log(`\n${kind}\n| 地方 | 正中間 | 分數 | 3 × 3 塊的路：市區／村落／沒有聚落 | 問幾塊 |\n|---|---|---|---|---|`);
	for (const [name, [lat, lon]] of Object.entries(places)) {
		const fx = (lon + 180) / 360 * 65536, fy = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 65536, [cx, cy] = [Math.floor(fx), Math.floor(fy)];
		const sums = {town: 0, village: 0, none: 0}, at = [(1 - fy + cy) * Size, (fx - cx) * Size];
		let asked = 0, count = 0, middle = null;
		for (let y = cy - half; y <= cy + half; y++) for (let x = cx - half; x <= cx + half; x++) {
			const tile = await judge(x, y);
			if (!tile) continue;
			if (x === cx && y === cy) middle = tile.settlement;
			asked += tile.asked; count++;
			for (const {descriptor: d, nodes, osmReference} of tile.map.polylines) {
				if (d.pathType !== 'roadway' || !Classes.includes(d.roadClass)) continue;
				const seen = [];
				nodes.slice(1).forEach((b, i) => {
					const a = nodes[i], length = Math.hypot(b.x - a.x, b.y - a.y), steps = Math.ceil(length / 5);
					for (let k = 0; k < steps; k++) {
						const [px, pz] = [a.x + (b.x - a.x) * (k + .5) / steps, a.y + (b.y - a.y) * (k + .5) / steps];
						if (px < 0 || pz < 0 || px >= Size || pz >= Size) continue;
						const place = tile.settlement.getAt(px, pz);
						sums[place] += length / steps;
						if (seen.at(-1) !== place) seen.push(place);
					}
				});
				if (process.env.LIST && seen.length > 2) console.log(`  way/${osmReference.id} ${d.roadClass} ${seen.join(' ')}`);
				if (seen.length > 0) { roads++; changes[Math.min(2, seen.length - 1)]++; }
			}
			for (const [dx, dy] of [[1, 0], [0, 1]]) {
				if (x + dx > cx + half || y + dy > cy + half) continue;
				const next = await judge(x + dx, y + dy);
				// Where a road goes over the edge
				for (const {descriptor: d, nodes} of next ? tile.map.polylines : []) for (let i = 1; d.pathType === 'roadway' && i < nodes.length; i++) {
					const [p, q] = [nodes[i - 1], nodes[i]], [s, t, edge] = dx ? [p.y, q.y, Size] : [p.x, q.x, 0];
					if ((s - edge) * (t - edge) >= 0) continue;
					const u = (edge - s) / (t - s), along = dx ? p.x + (q.x - p.x) * u : p.y + (q.y - p.y) * u, [a, b] = dx ? [[along, Size], [along, 0]] : [[0, along], [Size, along]];
					if (along < 0 || along > Size) continue;
					seams++; apart += tile.settlement.getAt(...a) !== next.settlement.getAt(...b);
				}
			}
			if (process.env.MAP && x === cx && y === cy) for (let i = 31; i >= 0; i--) console.log(Array.from({length: 64}, (_, j) => ({town: '#', village: 'o', none: '.'})[tile.settlement.getAt((i + .5) / 32 * Size, (j + .5) / 64 * Size)]).join(''));
		}
		const all = sums.town + sums.village + sums.none || 1;
		console.log(`| ${name} | ${middle ? Names[middle.getAt(...at)] : '沒有圖磚'} | ${middle?.getScore(...at).toFixed(2)} | ${Object.values(sums).map(v => `${(v / all * 100).toFixed(0)}%`).join('／')} | ${(asked / count).toFixed(1)} |`);
	}
}
console.log(`\n接縫 ${seams} 個點，兩邊不同 ${apart} 個。路 ${roads} 條：不變 ${changes[0]}，變一次 ${changes[1]}，變兩次以上 ${changes[2]}`);
console.log(`每塊判定 ${(times.reduce((a, b) => a + b, 0) / times.length).toFixed(2)} ms（最久 ${Math.max(...times).toFixed(1)}）；為了判定讀過的鄰居 ${read.size} 塊`);
