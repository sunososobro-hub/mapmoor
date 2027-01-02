// What lies on the drains of real streets with `drainCovers` (#196), with real heights: how much of it is a row of grates, how many triangles, how long it takes.
//   NODE_USE_ENV_PROXY=1 node docs/196/covers.mjs [lat,lon ...]     SIZE=3 takes 3 x 3 tiles at each place, LIST=1 says where the rows are
import {readFileSync} from 'node:fs';
import path from 'node:path';

const Mapmoor = new Function(`${readFileSync(path.resolve(import.meta.dirname, '../../dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
const Size = 40075016.68 / 65536, half = ((+process.env.SIZE || 3) - 1) / 2;
const Places = process.argv.length > 2 ? Object.fromEntries(process.argv.slice(2).map(at => [at, at.split(',').map(Number)])) : {
	'台北 101': [25.0339, 121.5645], '蘆洲': [25.0850, 121.4730], '中壢': [24.9560, 121.2250], '台中西區': [24.1440, 120.6630], '斗六': [23.7110, 120.5430],
	'台南中西區': [22.9920, 120.2030], '高雄新興': [22.6310, 120.3050], '基隆': [25.1290, 121.7420], '九份': [25.1096, 121.8443]
};
const source = Mapmoor.createVectorTileSource({endpoint: 'https://map.jovenven.com', index: 'v/map.json'}), bytes = new Map(), keep = (store, key, make) => { if (!store.has(key)) store.set(key, make()); return store.get(key); };
const reader = Mapmoor.createVectorTileReader((x, y) => keep(bytes, `${x}/${y}`, () => source.fetchVectorTile(x, y, 16)).then(data => data && data.slice(0)));
const ground = Mapmoor.createHeightSource({url: 'https://map.jovenven.com/t/c13d807c2bd5b1368f86f063b8a59d9d109aabd8.pmtiles', fallback: async () => new Float32Array(512 * 512)}), land = new Map();
const names = [...Mapmoor.getGroundMaterials(), 'drain_cover', 'drain_inlet'], numbers = Object.fromEntries(names.map((name, i) => [name, name === 'shore' ? 255 : i]));
const move = map => { for (const node of new Set([...map.nodes, ...map.polylines.flatMap(l => l.nodes), ...map.areas.flatMap(a => a.rings.flatMap(r => r.nodes))])) [node.x, node.y] = [Size - node.y, node.x]; return map; };
/** Meters, of places in a tile; as a game draws it: zoom 12 at 256 x 256, each the average of four */
const getHeights = (x, y) => async positions => {
	const out = new Float64Array(positions.length / 2);
	for (let i = 0; i < out.length; i++) {
		const [u, v] = [(x + positions[i * 2 + 1] / Size) / 16 * 256, (y + 1 - positions[i * 2] / Size) / 16 * 256 - 1], [a, b] = [Math.floor(u), Math.floor(v)];
		const at = async (m, n) => { const tile = await keep(land, `${Math.floor(m / 256)}/${Math.floor(n / 256)}`, () => ground.fetchHeights(Math.floor(m / 256), Math.floor(n / 256), 12)), k = n % 256 * 1024 + m % 256 * 2; return (tile[k] + tile[k + 1] + tile[k + 512] + tile[k + 513]) / 4; };
		const [p, q, r, s] = await Promise.all([at(a, b), at(a + 1, b), at(a, b + 1), at(a + 1, b + 1)]);
		out[i] = (p * (1 - u + a) + q * (u - a)) * (1 - v + b) + (r * (1 - u + a) + s * (u - a)) * (v - b);
	}
	return out;
};
const toPlace = (x, y, px, pz) => [Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 1 - px / Size) / 65536))) * 180 / Math.PI, (x + pz / Size) / 65536 * 360 - 180].map(v => v.toFixed(5)).join();

async function build(x, y, drainCovers) {
	const map = await reader.getCollection({x, y, zoom: 16}).then(move), scale = Math.cosh(Math.PI * (1 - (y + .5) / 32768));
	const settlement = Mapmoor.getSettlement({own: Mapmoor.getSurroundings(map), around: [], tileY: y});
	const roadSurface = Mapmoor.createRoadSurface({map, scale, materialNumbers: numbers});
	const street = Mapmoor.createStreet({map, x, y, scale, ground: {materialNumbers: numbers}, scooterColors: 8, houseWidth: 4.5, roadSurface, settlement, drainCovers});
	let start = performance.now();
	const asked = street.getRequestedHeightPositions();
	let spent = performance.now() - start;
	const heights = asked && await getHeights(x, y)(asked.positions);
	start = performance.now();
	asked?.callback(heights);
	const features = street.getFeatures();
	spent += performance.now() - start;
	const out = {spent, triangles: 0, length: {drain_grate: 0, drain_cover: 0, drain_inlet: 0}, rows: []};
	for (const f of features) if (f.type === 'projected') {
		const name = names[f.textureIdBuffer[0]], p = f.positionBuffer;
		out.triangles += f.textureIdBuffer.length / 3;
		if (!(name in out.length)) continue;
		let area = 0;
		for (let i = 0; i < p.length; i += 9) area += Math.abs((p[i + 3] - p[i]) * (p[i + 8] - p[i + 2]) - (p[i + 6] - p[i]) * (p[i + 5] - p[i + 2])) / 2;
		out.length[name] += area / scale / scale / 0.45;
		if (drainCovers && name === 'drain_grate') out.rows.push(`${toPlace(x, y, p[0], p[2])} ${(area / scale / scale / 0.45).toFixed(1)} m`);
	}
	return out;
}

console.log('| 地方 | 溝蓋全長 m | 水泥 | 單片格柵 | 整條格柵 | 平均幾公尺一片 | 貼地三角形 前→後 | 路邊 ms 前→後 |\n|---|---|---|---|---|---|---|---|');
const all = {length: 0, row: 0};
for (const [name, [lat, lon]] of Object.entries(Places)) {
	const cx = Math.floor((lon + 180) / 360 * 65536), cy = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 65536);
	const sum = {cover: 0, inlet: 0, row: 0, triangles: [0, 0], spent: [0, 0]}, rows = [];
	for (let y = cy - half; y <= cy + half; y++) for (let x = cx - half; x <= cx + half; x++) {
		const made = [];
		// The first two only warm up
		for (const on of [false, true, false, true]) made.push(await build(x, y, on));
		[2, 3].forEach((i, k) => { sum.triangles[k] += made[i].triangles; sum.spent[k] += Math.min(made[i].spent, made[i - 2].spent); });
		const {length} = made[3];
		sum.cover += length.drain_cover; sum.inlet += length.drain_inlet; sum.row += length.drain_grate; rows.push(...made[3].rows);
	}
	const length = sum.cover + sum.inlet + sum.row, share = v => `${(v / length * 100).toFixed(1)}%`;
	all.length += length; all.row += sum.row;
	console.log(`| ${name} | ${length.toFixed(0)} | ${share(sum.cover)} | ${share(sum.inlet)} | ${share(sum.row)} | ${((length - sum.row) / (sum.inlet / 0.5)).toFixed(1)} | ${sum.triangles.map(v => v.toFixed(0)).join(' → ')} | ${sum.spent.map(v => (v / (half * 2 + 1) ** 2).toFixed(0)).join(' → ')} |`);
	if (process.env.LIST) console.log(rows.join('\n'));
}
console.log(`\n整條格柵佔全部：${(all.row / all.length * 100).toFixed(1)}%`);
