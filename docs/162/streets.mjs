// The roads of real places before and after #162 with real heights: which tiles are the same to the last bit, what stands and lies along them, how long it takes, and where the walls are.
//   NODE_USE_ENV_PROXY=1 node docs/162/streets.mjs [lat,lon ...]     SIZE=3 takes 3 x 3 tiles at each place, LIST=1 says where the longest walls are
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';

const Mapmoor = new Function(`${readFileSync(path.resolve(import.meta.dirname, '../../dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
const Size = 40075016.68 / 65536, half = ((+process.env.SIZE || 3) - 1) / 2;
const Places = process.argv.length > 2 ? Object.fromEntries(process.argv.slice(2).map(at => [at, at.split(',').map(Number)])) : {
	'蘆洲': [25.0850, 121.4730], '台北 101': [25.0339, 121.5645], '台南中西區': [22.9920, 120.2030], '九份': [25.1096, 121.8443], '金瓜石': [25.1085, 121.8575], '平溪': [25.0255, 121.7390],
	'奮起湖': [23.5040, 120.6950], '霧台': [22.7440, 120.7310], '東石農村': [23.4600, 120.2000], '王功漁港': [23.9690, 120.3260], '深澳漁港': [25.1290, 121.8190]
};
const source = Mapmoor.createVectorTileSource({endpoint: 'https://map.jovenven.com', index: 'v/map.json'}), bytes = new Map(), keep = (store, key, make) => { if (!store.has(key)) store.set(key, make()); return store.get(key); };
const reader = Mapmoor.createVectorTileReader((x, y) => keep(bytes, `${x}/${y}`, () => source.fetchVectorTile(x, y, 16)).then(data => data && data.slice(0)));
const ground = Mapmoor.createHeightSource({url: 'https://map.jovenven.com/t/c13d807c2bd5b1368f86f063b8a59d9d109aabd8.pmtiles', fallback: async () => new Float32Array(512 * 512)}), land = new Map();
const numbers = Object.fromEntries([...Mapmoor.getGroundMaterials(), 'sea_wall'].map((name, i) => [name, i])), settings = {materialNumbers: numbers};
const move = map => { for (const node of new Set([...map.nodes, ...map.polylines.flatMap(l => l.nodes), ...map.areas.flatMap(a => a.rings.flatMap(r => r.nodes))])) [node.x, node.y] = [Size - node.y, node.x]; return map; };
/** Meters, of places in a tile */
const getHeights = (x, y) => async positions => {
	const out = new Float64Array(positions.length / 2);
	for (let i = 0; i < out.length; i++) {
		// As a game draws it: zoom 12 at 256 x 256, each the average of four
		const [u, v] = [(x + positions[i * 2 + 1] / Size) / 16 * 256, (y + 1 - positions[i * 2] / Size) / 16 * 256 - 1], [a, b] = [Math.floor(u), Math.floor(v)];
		const at = async (m, n) => { const tile = await keep(land, `${Math.floor(m / 256)}/${Math.floor(n / 256)}`, () => ground.fetchHeights(Math.floor(m / 256), Math.floor(n / 256), 12)), k = n % 256 * 1024 + m % 256 * 2; return (tile[k] + tile[k + 1] + tile[k + 512] + tile[k + 513]) / 4; };
		const [p, q, r, s] = await Promise.all([at(a, b), at(a + 1, b), at(a, b + 1), at(a + 1, b + 1)]);
		out[i] = (p * (1 - u + a) + q * (u - a)) * (1 - v + b) + (r * (1 - u + a) + s * (u - a)) * (v - b);
	}
	return out;
};
const toPlace = (x, y, px, pz) => [Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 1 - px / Size) / 65536))) * 180 / Math.PI, (x + pz / Size) / 65536 * 360 - 180].map(v => v.toFixed(5)).join();

async function build(x, y, isNew) {
	const map = await reader.getCollection({x, y, zoom: 16}).then(move), scale = Math.cosh(Math.PI * (1 - (y + .5) / 32768)), spent = {};
	const own = Mapmoor.getSurroundings(map), time = async (name, run) => { const start = performance.now(), out = await run(); spent[name] = (spent[name] ?? 0) + performance.now() - start; return out; };
	let settlement = null;
	if (isNew) {
		const asked = await time('判定', () => Mapmoor.getSettlementTilesToAsk(own, y));
		const around = (await Promise.all(asked.map(async ([dx, dy]) => ({dx, dy, surroundings: await reader.getFeaturesOfTypes(x + dx, y + dy, 16, Mapmoor.getNeighbourTileTypes()).then(move).then(Mapmoor.getSurroundings).catch(() => null)})))).filter(t => t.surroundings);
		settlement = await time('判定', () => Mapmoor.getSettlement({own, around, tileY: y}));
	}
	const {areas, polylines, lots} = Mapmoor.planTown({map, x, y, scale, houseSize: {width: 4.5, depth: 12}, offRoads: true});
	Object.assign(map, {areas, polylines});
	const roadSurface = Mapmoor.createRoadSurface({map, scale, materialNumbers: numbers}), coarse = await Mapmoor.loadLandHeights(getHeights(x, y)), getNatural = (px, pz) => coarse.getAt(px, pz) * scale;
	const roads = polylines.filter(({descriptor: d}) => d.type === 'path' && ['roadway', 'railway', 'tramway'].includes(d.pathType)).map(({descriptor: d, nodes}) => ({points: nodes.map(n => [n.x, n.y]), halfWidth: (d.width || 6) / 2 * scale}));
	const earthworks = Mapmoor.createEarthworks({strips: Mapmoor.getRoadStrips(roads, Size, getNatural, null), getNatural, houses: {
		pads: Mapmoor.getBuildingPads({areas, polylines, scale, lots, houseSize: {width: 4.5, depth: 12}}), kept: Mapmoor.getKeptGround({polylines, scale})}});
	const onEarthworks = async positions => Float64Array.from({length: positions.length / 2}, (_, i) => (getNatural(positions[i * 2], positions[i * 2 + 1]) + earthworks.getChange(positions[i * 2], positions[i * 2 + 1])) / scale);
	const street = Mapmoor.createStreet({map, x, y, scale, ground: settings, scooterColors: 8, houseWidth: 4.5, lots, roadSurface, shore: Mapmoor.getShoreOnTile(map), isFace: (px, pz) => earthworks.isFace(px, pz), ...(isNew && {settlement})});
	const request = await time('路邊', () => street.getRequestedHeightPositions()), heights = request && await onEarthworks(request.positions);
	const features = await time('路邊', () => { request?.callback(heights); return Mapmoor.useEarthworks(earthworks, () => street.getFeatures()); });
	const kerbs = Mapmoor.useEarthworks(earthworks, () => roadSurface.getFeatures());
	const things = features.filter(({type}) => type === 'instance');
	const walls = isNew ? await time('牆', () => Mapmoor.createRoadWalls({map, settlement, scale, materialNumbers: numbers, material: 'sea_wall', getHeights: onEarthworks, things: things.filter(t => !/^(wire|house|tree|shrub|flower)/.test(t.instanceType))})) : null;
	const count = {};
	for (const f of features) if (f.type === 'projected') for (let i = 0; i < f.textureIdBuffer.length; i += 3) { const name = Object.keys(numbers)[f.textureIdBuffer[i]]; count[name] = (count[name] ?? 0) + 1; }
	const hash = createHash('sha256').update(JSON.stringify([...features, ...kerbs, walls], (_, v) => ArrayBuffer.isView(v) ? Array.from(v) : v)).digest('hex');
	return {hash, spent, things: things.length + (walls?.plants.length ?? 0), kinds: new Set(things.map(t => t.instanceType)), triangles: features.reduce((sum, f) => sum + (f.type === 'projected' ? f.textureIdBuffer.length / 3 : 0), 0) + (walls ? walls.walls.textureIdBuffer.length / 3 : 0), count, walls, x, y, scale};
}

console.log('| 地方 | 完全相同的圖磚 | 貼地三角形 | 路邊的東西 | 路磚 | 紅線 | 水溝蓋 | 擋土牆 | 每塊 ms：路邊、判定＋牆 |\n|---|---|---|---|---|---|---|---|---|');
for (const [name, [lat, lon]] of Object.entries(Places)) {
	const cx = Math.floor((lon + 180) / 360 * 65536), cy = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 65536), sums = [0, 1].map(() => ({triangles: 0, things: 0, paving_stones: 0, red_paint: 0, drain_grate: 0, road: 0, more: 0}));
	let length = 0, highest = 0, tiles = 0, same = 0; const list = [];
	for (let y = cy - half; y <= cy + half; y++) for (let x = cx - half; x <= cx + half; x++) {
		tiles++;
		for (const k of [0, 1, 0, 1]) {   // the first of each only warms up
			const tile = await build(x, y, k === 1).catch(error => { if (process.env.LIST) console.log(error); return null; });
			if (!tile) continue;
			sums[k].pending = tile;
		}
		same += sums[0].pending !== undefined && sums[0].pending.hash === sums[1].pending?.hash;
		for (const sum of sums) {
			const tile = sum.pending; delete sum.pending;
			if (!tile) continue;
			sum.triangles += tile.triangles; sum.things += tile.things; sum.road += tile.spent['路邊']; sum.more += (tile.spent['判定'] ?? 0) + (tile.spent['牆'] ?? 0);
			for (const m of ['paving_stones', 'red_paint', 'drain_grate']) sum[m] += tile.count[m] ?? 0;
			const {walls, scale} = tile;
			for (let i = 0; walls && i < walls.faces.length; i += 6) {
				const [ax, az, bx, bz, ha, hb] = walls.faces.subarray(i, i + 6), long = Math.hypot(bx - ax, bz - az) / scale;
				length += long; highest = Math.max(highest, ha / scale, hb / scale); list.push([Math.max(ha, hb) / scale, toPlace(tile.x, tile.y, (ax + bx) / 2, (az + bz) / 2)]);
			}
		}
	}
	const both = (key, d = 0) => `${(sums[0][key]).toFixed(d)} → ${(sums[1][key]).toFixed(d)}`;
	console.log(`| ${name} | ${same}／${tiles} | ${both('triangles')} | ${both('things')} | ${both('paving_stones')} | ${both('red_paint')} | ${both('drain_grate')} | ${length.toFixed(0)} m，最高 ${highest.toFixed(1)} | ${(sums[0].road / tiles).toFixed(0)} → ${(sums[1].road / tiles).toFixed(0)}＋${(sums[1].more / tiles).toFixed(1)} |`);
	if (process.env.LIST) console.log(list.sort((a, b) => b[0] - a[0]).filter((_, i) => i % 12 === 0).slice(0, 12).map(([h, at]) => `${h.toFixed(1)}@${at}`).join('  '));
}
