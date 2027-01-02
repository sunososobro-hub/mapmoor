// Scraps on and beside the concrete of real harbours, before and after #152, 3 x 3 tiles each (SIZE), and what the rule costs.
//   NODE_USE_ENV_PROXY=1 node docs/n1/scraps.mjs [lat,lon ...]     LIST=1 says where they are
// The land is taken to be flat, 1 m above the sea: hills and rivers look different in a game
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {findBanks, findBare, getScale, getShoreGround, judge, Size, turn} from '../../test/quayScan.mjs';

const Mapmoor = new Function(`${readFileSync(path.resolve(import.meta.dirname, '../../dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
const Places = process.argv.length > 2 ? Object.fromEntries(process.argv.slice(2).map(at => [at, at.split(',').map(Number)])) : {
	'綠島南寮': [22.6590, 121.4740], '烏石': [24.8700, 121.8370], '南方澳': [24.5840, 121.8670], '基隆': [25.1551, 121.7636], '小琉球白沙': [22.3534, 120.3845]
};
const half = ((+process.env.SIZE || 3) - 1) / 2, source = Mapmoor.createVectorTileSource({endpoint: 'https://map.jovenven.com', index: 'v/map.json'}), bytes = new Map();
const fetchTile = (x, y) => { const key = `${x}/${y}`; if (!bytes.has(key)) bytes.set(key, source.fetchVectorTile(x, y, 16)); return bytes.get(key).then(data => data && data.slice(0)); };
const reader = Mapmoor.createVectorTileReader(fetchTile), rules = Mapmoor.getSurroundingRules(), middle = list => list.sort((a, b) => a - b)[list.length >> 1];

for (const [name, [lat, lon]] of Object.entries(Places)) {
	const cx = Math.floor((lon + 180) / 360 * 65536), cy = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 65536);
	const sums = {bare: [0, 0], banks: [0, 0]}, times = [[], []];
	for (let y = cy - half; y <= cy + half; y++) for (let x = cx - half; x <= cx + half; x++) {
		const map = await reader.getCollection({x, y, zoom: 16}).then(turn).catch(() => null), scale = getScale(y);
		if (!map) continue;
		const own = Mapmoor.getSurroundings(map), around = [], shores = [];
		for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) {
			const next = (dx || dy) && await reader.getCollection({x: x + dx, y: y + dy, zoom: 16}).then(turn).catch(() => null);
			if (next) shores.push(Mapmoor.moveShore(Mapmoor.getShoreOnTile(next), -dy * Size, dx * Size));
		}
		for (const [dx, dy] of Mapmoor.getTilesToAsk(own, y, rules)) {
			const next = await reader.getFeaturesOfTypes(x + dx, y + dy, 16, Mapmoor.getNeighbourTileTypes()).then(turn).catch(() => null);
			if (next) around.push({dx, dy, surroundings: Mapmoor.getSurroundings(next)});
		}
		const judged = judge(Mapmoor, map, y, around);
		for (const k of [0, 1]) {
			const lay = () => Mapmoor.layQuays({map: judged, scale, breakwater: 'quay', keepBreakwaters: true, ...(k && {rules})});
			const laid = {areas: lay(), polylines: judged.polylines};
			times[k].push(middle(Array.from({length: 5}, () => { const start = performance.now(); lay(); return performance.now() - start; })));
			const found = {bare: findBare(laid, scale), banks: findBanks(laid, getShoreGround(Mapmoor, map, laid, scale, () => scale, k === 1, shores), scale)};
			for (const [kind, list] of Object.entries(found)) {
				sums[kind][k] += list.length;
				if (process.env.LIST) for (const {size, at: [px, pz]} of list) {
					const north = (32768 - y - 1) * Size + px * scale, east = (x - 32768) * Size + pz * scale;
					console.log(`  ${k ? '改後' : '改前'} ${kind} ${size.toFixed(0)} m² ${(Math.atan(Math.sinh(north / 6378137)) * 180 / Math.PI).toFixed(5)},${(east / 20037508.34 * 180).toFixed(5)}`);
				}
			}
		}
	}
	const ms = list => `${(list.reduce((a, b) => a + b, 0) / list.length).toFixed(1)}（最久 ${Math.max(...list).toFixed(0)}）`;
	console.log(`${name}：水泥上的岸坡 ${sums.banks.join(' → ')} 片，水泥旁的空白碎塊 ${sums.bare.join(' → ')} 塊，鋪碼頭每塊 ${times.map(ms).join(' → ')} ms`);
}
