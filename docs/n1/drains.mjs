// What `roadDrain` and `mappedDrain` (#171) make of the waterways of real tiles, next to `waterway` alone, and how long it takes.
//   NODE_USE_ENV_PROXY=1 node docs/n1/drains.mjs [name=lat,lon ...]     LIST=1 prints every way that changes; SIZE=5 takes 5 x 5 tiles; WHY=<way> its clues
import {readFileSync} from 'node:fs';
import path from 'node:path';

const Mapmoor = new Function(`${readFileSync(path.resolve(import.meta.dirname, '../../dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
const Size = 40075016.68 / 65536, Count = +(process.env.SIZE ?? 5), Heights = 'https://map.jovenven.com/t/c13d807c2bd5b1368f86f063b8a59d9d109aabd8.pmtiles';
const Places = process.argv.length > 2 ? Object.fromEntries(process.argv.slice(2).map(a => a.split('=')).map(([name, at]) => [name, at.split(',').map(Number)])) : {
	'竹南': [24.6676, 120.8671], '嘉義鄉下': [23.5, 120.4], '雲林虎尾': [23.708, 120.432], '宜蘭壯圍': [24.745, 121.79], '屏東鄉下': [22.6, 120.53],
	'中壢': [24.9537, 121.2256], '楊梅': [24.9123, 121.144], '豐原': [24.2525, 120.7225], '台中市區': [24.143, 120.68], '台北信義': [25.0339, 121.5645],
	'烏來': [24.83, 121.54], '武陵': [24.37, 121.31], '九份': [25.1096, 121.8443], '平溪': [25.0256, 121.7386], '埔里': [23.967, 120.967], '阿里山公路': [23.45, 120.6],
	'綠島': [22.65607, 121.47499], '蘭嶼': [22.045, 121.55], '小琉球': [22.34, 120.37], '金門': [24.44, 118.37], '澎湖馬公': [23.57, 119.6]
};
const source = Mapmoor.createVectorTileSource({endpoint: 'https://map.jovenven.com', index: 'v/map.json'});
const keep = (store, key, make) => { if (!store.has(key)) store.set(key, make()); return store.get(key); };
const bytes = new Map(), full = new Map(), light = new Map();
const reader = Mapmoor.createVectorTileReader((x, y) => keep(bytes, `${x}/${y}`, () => source.fetchVectorTile(x, y, 16)).then(data => data && data.slice(0)));
const move = map => {
	for (const node of new Set([...map.polylines.flatMap(l => l.nodes), ...map.areas.flatMap(a => a.rings.flatMap(r => r.nodes))])) [node.x, node.y] = [Size - node.y, node.x];
	return map;
};
const getMap = (x, y) => keep(full, `${x}/${y}`, () => reader.getCollection({x, y, zoom: 16}).then(move));
const getAround = (x, y) => keep(light, `${x}/${y}`, async () => Mapmoor.getSurroundings(move(await reader.getFeaturesOfTypes(x, y, 16, Mapmoor.getNeighbourTileTypes()))));
const {fetchHeights} = Mapmoor.createHeightSource({url: Heights, fallback: async () => new Float32Array(512 * 512)});
const heights = Mapmoor.createHeightProvider(12, 13, {fetchHeights, keepsFullSize: true});
heights.setFallbackState(false);
async function getHeights(x, y, positions) {
	const wanted = new Set([-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => `${x + i >> 4},${y + j >> 4}`)));
	const all = Promise.all([...wanted].map(k => heights.heightLoader.getOrLoadTile(...k.split(',').map(Number), 12, 'drains')));
	const timer = setInterval(() => heights.update(), 2);
	await all; clearInterval(timer);
	const [ox, oz] = [Size * (32768 - y - 1), Size * (x - 32768)];
	return Float64Array.from({length: positions.length / 2}, (_, i) => heights.getLandHeight(positions[i * 2] + ox, positions[i * 2 + 1] + oz, false) ?? NaN);
}
const rules = Mapmoor.getSurroundingRules(), pick = (...names) => rules.filter(({name}) => names.includes(name));
const Sets = [pick('waterway'), pick('roadDrain', 'mappedDrain', 'channel')], spent = [[], []];
async function judge(x, y, rules, times) {
	const map = await getMap(x, y), own = Mapmoor.getSurroundings(map);
	const around = await Promise.all(Mapmoor.getTilesToAsk(own, y, rules).map(async ([dx, dy]) => ({dx, dy, surroundings: await getAround(x + dx, y + dy)})));
	let ms = 0;
	const land = Mapmoor.measureLand ? await Mapmoor.measureLand(own, y, rules, positions => getHeights(x, y, positions)) : null;
	const start = performance.now(), lines = Mapmoor.typeLines(map, y, around, {own, rules, land});
	times.push(performance.now() - start);
	return lines;
}
const lengthOf = (nodes, lat) => nodes.slice(1).reduce((sum, n, i) => sum + Math.hypot(n.x - nodes[i].x, n.y - nodes[i].y), 0) * Math.cos(lat * Math.PI / 180);
const toDegrees = (x, y, n) => [Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 1 - n.x / Size) / 65536))) * 180 / Math.PI, (x + n.y / Size) / 65536 * 360 - 180].map(v => v.toFixed(5)).join(',');
for (const [name, [lat, lon]] of Object.entries(Places)) {
	const cx = Math.floor((lon + 180) / 360 * 65536), cy = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 65536), half = (Count - 1) / 2;
	const sums = {}, ways = new Map();
	for (let y = cy - half; y <= cy + half; y++) for (let x = cx - half; x <= cx + half; x++) {
		const results = await Promise.all(Sets.map((set, i) => judge(x, y, set, spent[i]))).catch(() => null);
		results?.forEach((lines, i) => lines.filter(({descriptor}) => descriptor.type === 'waterway').forEach(({descriptor: d, nodes, osmReference}) => {
			const way = keep(ways, osmReference.id, () => ({tag: d.waterwayType, width: d.hasMappedWidth ? d.width : null, at: toDegrees(x, y, nodes[nodes.length >> 1]), types: [{}, {}]}));
			const type = d.judged?.type ?? '照標籤';
			way.types[i][type] = (way.types[i][type] ?? 0) + lengthOf(nodes, lat);
		}));
	}
	const show = types => Object.entries(types).filter(([, v]) => v > 1).map(([k, v]) => `${k} ${v.toFixed(0)}`).join('＋') || '－';
	for (const [id, {tag, types, at, width}] of ways) {
		const sum = sums[tag] ??= {ways: 0, changed: 0, types: [{}, {}]};
		sum.ways++;
		if (show(types[0]) !== show(types[1])) { sum.changed++; if (process.env.LIST) console.log(`   way/${id} ${tag}${width ? ` 寬${width}` : ''} ${at}：${show(types[0])} → ${show(types[1])}`); }
		types.forEach((own, i) => Object.entries(own).forEach(([k, v]) => { sum.types[i][k] = (sum.types[i][k] ?? 0) + v; }));
	}
	console.log(`${name}｜${Object.entries(sums).map(([tag, s]) => `${tag} ${s.ways} 條改 ${s.changed}：${show(s.types[0])} → ${show(s.types[1])}`).join('｜')}`);
}
const average = list => (list.reduce((a, b) => a + b, 0) / (list.length || 1)).toFixed(2);
console.log(`判定每塊 ms：${spent.map(list => `${average(list)}（最久 ${Math.max(...list).toFixed(1)}）`).join(' → ')}`);
