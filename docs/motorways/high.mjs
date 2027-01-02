// How high the decks of motorways are above the ground, as they were and with `follow` (#201), on the live map:
//   NODE_USE_ENV_PROXY=1 node docs/motorways/high.mjs [lat,lon[,name] ... | --file=places.json] [--follow=150] [--reach=4] [--list] [--part=0/2] [--out=result.json]
// Every stretch counts at the place nearest to it, so places every 2 km along a road sweep the whole of it
import {readFileSync, writeFileSync} from 'node:fs';
import {api, getGrounds, getTiles, Rules, Size, toMap} from './data.mjs';

const option = (name, usual) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? usual;
const isListed = process.argv.includes('--list'), reach = +option('reach', 4), High = 35;
const asked = option('file') ? JSON.parse(readFileSync(option('file'), 'utf8')) : process.argv.slice(2).filter(a => !a.startsWith('--')).map(a => a.split(',')).map(([lat, lon, name]) => [name ?? `${lat},${lon}`, +lat, +lon]);
const Places = asked.length ? asked : [
	['國1 五楊 泰山', 25.0650, 121.4100], ['國1 五楊 林口', 25.0610, 121.3700], ['國1 五楊 龜山', 25.0600, 121.3300], ['國1 機場系統', 25.03339, 121.29158], ['國1 圓山', 25.0748, 121.5264], ['國1 楊梅', 24.9078, 121.1631],
	['國3 新店', 24.9650, 121.5300], ['國3 關西', 24.7900, 121.1700], ['國3 後龍', 24.6000, 120.8100], ['國3 中寮', 23.9000, 120.7300],
	['國5 石碇', 25.0080, 121.6620], ['國5 坪林', 24.9400, 121.7100], ['國5 頭城', 24.8600, 121.7900], ['國6 國姓', 24.0300, 120.8700], ['國6 北山', 23.9900, 120.9000], ['國6 愛蘭', 23.9700, 120.9500]
];
const {motorway, motorwayLink} = api.getBridgeMarks(), Motorways = motorway | motorwayLink;
const Numbers = {asphalt_road: 15, asphalt_unmarked_road: 16, concrete_road: 17, concrete_unmarked_road: 18};
const middles = Places.map(([, lat, lon]) => toMap(lat, lon)), all = [], sum = {count: 0, before: {most: 0, high: 0, steep: 0}, after: {most: 0, high: 0, steep: 0}};

const [part, parts] = option('part', '0/1').split('/').map(Number);

for (const [p, [name, lat, lon]] of Places.entries()) {
	if (p % parts !== part) continue;
	const tiles = await getTiles(lat, lon, reach), getGround = await getGrounds(lat, lon), {scale} = tiles[0], faults = {}, found = {};
	const isLoaded = (x, z) => tiles.some(t => x >= t.x && z >= t.z && x < t.x + Size && z < t.z + Size);
	const make = motorways => {
		const rules = {...Rules, motorways};
		return api.buildBridgeDecks({tiles: tiles.map(({x, z, scale, map}) => ({x, z, pieces: api.getRoadBridges({map, size: Size, scale, rules, materialNumbers: Numbers}).pieces})), getGround, rules, scale, isLoaded});
	};
	const before = make({}), after = make({follow: +option('follow', 150)}), isHere = ({ax, az}) => {
		const away = middles.map(({x, z}) => Math.hypot(ax - x, az - z)), least = Math.min(...away);
		return away[p] === least && least < (reach - 0.5) * Size * 0.75;
	};
	const fault = (kind, s, v) => { (faults[kind] ??= []).push([Math.round((s.ax - middles[p].x) / scale), Math.round((s.az - middles[p].z) / scale), +v.toFixed(1)]); };
	const others = after.filter(s => !(s.flags & Motorways) && !(s.flags & api.getBridgeMarks().beside)), ends = new Map();

	for (const [key, list] of [['before', before], ['after', after]]) {
		const mine = list.filter((s, i) => after[i].flags & Motorways && isHere(s)), heights = mine.map(s => (s.ay - s.groundA) / scale).sort((a, b) => a - b);
		const slopes = mine.map(s => Math.abs(s.by - s.ay) / Math.hypot(s.bx - s.ax, s.bz - s.az)).sort((a, b) => a - b);
		found[key] = {most: heights.at(-1) ?? 0, least: heights[0] ?? 0, high: heights.filter(h => h > High).length, slope: slopes.at(-1) ?? 0, slope99: slopes[Math.floor(slopes.length * 0.99)] ?? 0, steep: slopes.filter(s => s > 0.08).length};
		sum[key].most = Math.max(sum[key].most, found[key].most);
		sum[key].high += found[key].high;
		sum[key].steep += found[key].steep;
		if (key === 'after') { found.count = mine.length; sum.count += mine.length; }
	}
	before.forEach((s, i) => { const t = after[i]; if (!(t.flags & (Motorways | api.getBridgeMarks().beside)) && (s.ay !== t.ay || s.by !== t.by)) fault('another deck changed', s, (t.ay - s.ay) / scale); });
	for (const s of after.filter(s => s.flags & Motorways && isHere(s))) {
		if (s.ay - s.groundA < -0.1 * scale) fault('in the ground', s, (s.ay - s.groundA) / scale);
		if (s.ay - s.groundA > High * scale) fault('high', s, (s.ay - s.groundA) / scale);
	}
	// how far apart two decks are where one goes over the other
	const ways = after.filter(s => s.flags & Motorways || others.includes(s)), cells = new Map(), C = 40 * scale;
	const keysOf = s => { const out = []; for (let i = Math.floor(Math.min(s.ax, s.bx) / C); i <= Math.floor(Math.max(s.ax, s.bx) / C); i++) for (let j = Math.floor(Math.min(s.az, s.bz) / C); j <= Math.floor(Math.max(s.az, s.bz) / C); j++) out.push(`${i} ${j}`); return out; };
	ways.forEach((s, i) => keysOf(s).forEach(k => cells.has(k) ? cells.get(k).push(i) : cells.set(k, [i])));
	const seen = new Set();
	ways.forEach((s, i) => { if (s.flags & Motorways && isHere(s)) for (const j of new Set(keysOf(s).flatMap(k => cells.get(k)))) {
		const t = ways[j], id = i < j ? `${i} ${j}` : `${j} ${i}`; if (i === j || seen.has(id)) continue; seen.add(id);
		const [ux, uz, vx, vz, wx, wz] = [s.bx - s.ax, s.bz - s.az, t.bx - t.ax, t.bz - t.az, t.ax - s.ax, t.az - s.az], d = ux * vz - uz * vx; if (Math.abs(d) < 1e-9) continue;
		const a = (wx * vz - wz * vx) / d, b = (wx * uz - wz * ux) / d; if (a <= 0.001 || a >= 0.999 || b <= 0.001 || b >= 0.999) continue;
		const gap = Math.abs(s.ay + (s.by - s.ay) * a - t.ay - (t.by - t.ay) * b) / scale; if (gap > 0.3 && gap < 3.5) fault(t.flags & Motorways ? 'two motorways too near' : 'another road too near', s, gap);
	} });
	all.push({name, lat, lon, ...found, faults});
	const show = ({most, high, slope, slope99, steep}) => `up to ${most.toFixed(1)} m, ${high} over ${High} m, ${steep} steeper than 8%, slope ${(slope * 100).toFixed(1)}% (99%: ${(slope99 * 100).toFixed(1)}%)`;
	console.log(`${name}: ${found.count} stretches; before ${show(found.before)}; now ${show(found.after)}; ${Object.entries(faults).map(([k, l]) => `${k} ${l.length}${isListed ? ` [${l.slice(0, 6).map(v => v.join(',')).join(' ')}]` : ''}`).join(', ') || 'nothing else'}`);
}
const tell = ({most, high, steep}) => `up to ${most.toFixed(1)} m, ${high} over ${High} m, ${steep} steeper than 8%`;
console.log(`together ${sum.count} stretches; before ${tell(sum.before)}; now ${tell(sum.after)}`);
if (option('out')) writeFileSync(option('out'), JSON.stringify(all));
