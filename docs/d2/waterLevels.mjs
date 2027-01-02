// How level the water of canals lies on real tiles, before (a given depth below the land) and with `createWaterLevels` (#214), and whether two tiles agree
//   NODE_USE_ENV_PROXY=1 node docs/d2/waterLevels.mjs [name=lat,lon ...]     SIZE=5 takes 5 x 5 tiles; LIST=1 prints the worst places
import {readFileSync} from 'node:fs';
import path from 'node:path';

const Mapmoor = new Function(`${readFileSync(path.resolve(import.meta.dirname, '../../dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
const Size = 40075016.68 / 65536, Count = +(process.env.SIZE ?? 5), Heights = 'https://map.jovenven.com/t/c13d807c2bd5b1368f86f063b8a59d9d109aabd8.pmtiles';
const Places = process.argv.length > 2 ? Object.fromEntries(process.argv.slice(2).map(a => a.split('=')).map(([name, at]) => [name, at.split(',').map(Number)])) : {
	'竹南': [24.6770, 120.8690], '豐原': [24.2525, 120.7225], '虎尾': [23.708, 120.432], '宜蘭壯圍': [24.745, 121.79], '烏來': [24.83, 121.54]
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
const Drop = 1.3, Half = 2, Step = 5;
const isCanal = ({descriptor: d}) => d.type === 'waterway' && (d.waterwayType === 'canal' || ['ditch', 'drain'].includes(d.waterwayType) && d.width > 4) && d.width <= 12;
const getLines = (map, dx = 0, dy = 0) => map.polylines.filter(line => isCanal(line) && line.nodes.length > 1).map(({nodes, descriptor}) => ({
	points: nodes.map(({x, y}) => [x - dy * Size, y + dx * Size]), halfWidth: (descriptor.hasMappedWidth ? descriptor.width / 2 : Half)
}));
const quantile = (list, q) => list.length ? [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))] : 0;
const show = list => `${quantile(list, 0.5).toFixed(2)}／${quantile(list, 0.95).toFixed(2)}／${quantile(list, 1).toFixed(2)}`;
const toDegrees = (x, y, px, pz) => [Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 1 - px / Size) / 65536))) * 180 / Math.PI, (x + pz / Size) / 65536 * 360 - 180].map(v => v.toFixed(5)).join(',');
console.log('地方｜公里｜兩岸高低差 中位／95%／最大（公尺；改前水面斜這麼多，改後 0）｜每 100 公尺往上爬 改前 → 改後｜岸到水 改後｜接縫兩邊差｜每塊 ms');
for (const [name, [lat, lon]] of Object.entries(Places)) {
	const cx = Math.floor((lon + 180) / 360 * 65536), cy = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 65536), half = (Count - 1) / 2, scale = 1 / Math.cos(lat * Math.PI / 180);
	const tilts = [], drops = [], seams = [], times = [], tiles = new Map();
	let length = 0, before = 0, after = 0;
	for (let y = cy - half; y <= cy + half; y++) for (let x = cx - half; x <= cx + half; x++) {
		const own = getLines(await getMap(x, y).catch(() => ({polylines: []})));
		if (own.length === 0) continue;
		const around = await Promise.all([-1, 0, 1].flatMap(dx => [-1, 0, 1].filter(dy => dx || dy).map(async dy => getLines(await getMap(x + dx, y + dy).catch(() => ({polylines: []})), dx, dy))));
		const lines = own.concat(around.flat()).map(line => ({...line, halfWidth: line.halfWidth * scale})), ask = positions => getHeights(x, y, positions);
		await ask(new Float64Array([0, 0]));
		const start = performance.now(), levels = await Mapmoor.createWaterLevels({lines, getHeights: ask, scale});
		times.push(performance.now() - start);
		tiles.set(`${x}/${y}`, levels);
		for (const {points, halfWidth} of lines.slice(0, own.length)) {
			let last = null;
			for (let i = 1; i < points.length; i++) {
				const [a, b] = [points[i - 1], points[i]], long = Math.hypot(b[0] - a[0], b[1] - a[1]), count = Math.max(1, Math.ceil(long / Step / scale));
				for (let k = 0; k <= count; k++) {
					const p = [a[0] + (b[0] - a[0]) * k / count, a[1] + (b[1] - a[1]) * k / count], n = [-(b[1] - a[1]) / long * halfWidth, (b[0] - a[0]) / long * halfWidth];
					const [middle, left, right] = await ask(new Float64Array([...p, p[0] + n[0], p[1] + n[1], p[0] - n[0], p[1] - n[1]])), level = levels.getAt(...p);
					tilts.push(Math.abs(left - right)); drops.push(Math.min(left, right) - level);
					if (last && k > 0) { before += Math.max(0, middle - last[0]); after += Math.max(0, level - last[1]); if (process.env.LIST && level - last[1] > 0.05) console.log('   爬', toDegrees(x, y, ...p), (level - last[1]).toFixed(2)); }
					if (process.env.LIST && Math.abs(left - right) > 0.5 && k === 0) console.log('   斜', toDegrees(x, y, ...p), (left - right).toFixed(2), '岸到水', (Math.min(left, right) - level).toFixed(2));
					last = [middle, level];
				}
				length += long / scale;
			}
			for (const end of [points[0], points.at(-1)]) for (const [dx, dy, isOut] of [[-1, 0, end[1] < 0.3], [0, -1, end[0] > Size - 0.3]]) {
				const other = isOut && tiles.get(`${x + dx}/${y + dy}`)?.getAt(end[0] + dy * Size, end[1] - dx * Size);
				if (typeof other === 'number') { seams.push(Math.abs(other - levels.getAt(...end))); if (process.env.LIST && seams.at(-1) > 0.01) console.log('   縫', toDegrees(x, y, ...end), seams.at(-1).toFixed(3)); }
			}
		}
	}
	console.log(`${name}｜${(length / 1000).toFixed(1)}｜${show(tilts)}｜${(before / length * 100).toFixed(3)} → ${(after / length * 100).toFixed(3)}｜${show(drops)}｜${seams.length} 處最多 ${quantile(seams, 1).toFixed(3)}｜${show(times)}`);
}
