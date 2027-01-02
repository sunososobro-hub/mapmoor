// Pictures of the live map to look at (#169): the heights of the decks along a motorway before and after, and where barriers and shoulders are.
//   NODE_USE_ENV_PROXY=1 node docs/motorways/draw.mjs <folder>
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';
import {api, getGrounds, getTiles, make, Size, toMap} from './data.mjs';

const folder = process.argv[2], {motorway, motorwayLink} = api.getBridgeMarks();
/** Along which way the heights are drawn (`z` east, `x` north), what of it, and which other direction the decks have to be within; meters from the place */
const Profiles = [
	{name: 'yuanshan', title: '圓山', at: [25.0748, 121.5264], along: 'z', from: -1000, to: 900, aside: [-260, 360], up: [0, 36]},
	{name: 'airport', title: '機場系統交流道', at: [25.0335, 121.2916], along: 'x', from: -1100, to: 900, aside: [-1300, 1300], up: [60, 100]},
	// with `follow` (#201), and without it, both smooth
	{name: 'high-wuyang', title: '五楊高架，龜山到機場系統', at: [25.0465, 121.3159], along: 'z', from: -2200, to: 2400, aside: [-1500, 1900], up: [70, 270], follow: 150, reach: 5},
	{name: 'high-guoxing', title: '國道 6 號，國姓', at: [23.9841, 120.8615], along: 'z', from: -1900, to: 1900, aside: [-1900, 1900], up: [230, 400], follow: 150, reach: 5}
];
/** Middle, and how many meters to each side */
const Plans = [
	{name: 'plan-airport', title: '機場系統交流道（25.03339, 121.29158）', at: [25.03339, 121.29158], reach: 210},
	{name: 'plan-hukou', title: '湖口，平面路段（24.87666, 121.04874）', at: [24.87666, 121.04874], reach: 60},
	{name: 'plan-yuanshan', title: '圓山交流道（25.07320, 121.53160）', at: [25.0732, 121.5316], reach: 150}
];
const W = 1500, page = body => `<style>body{margin:0;width:${W}px;background:#fff;color:#222;font:20px "Noto Sans CJK TC","Noto Sans TC",sans-serif}svg{display:block}text{font-size:17px;fill:#444}p{margin:6px 14px 12px}b{display:inline-block;width:30px;height:8px;margin:0 8px 3px 20px}small{opacity:.7;margin-left:20px}</style>${body}`;
const key = list => `<p>${list.map(([text, color]) => `<b style="background:${color}"></b>${text}`).join('')}<small>地圖 © OpenStreetMap contributors，地形 © 內政部</small></p>`;
const Lines = {main: '#1f6fd1', link: '#f08a00', other: '#c4c4c4', ground: '#3c9a4b'};

async function getAll(at, reach, follow) { const tiles = await getTiles(...at, reach), ground = await getGrounds(...at), usual = make(tiles, ground); return {tiles, scale: tiles[0].scale, middle: toMap(...at), ...follow ? {before: usual.after, after: make(tiles, ground, {follow}).after} : usual}; }

async function profile({title, at, along, from, to, aside, up, follow, reach = 2}) {
	const {before, after, scale, middle} = await getAll(at, reach, follow), H = 360, [low, high] = up;
	const px = v => (v - from) / (to - from) * W, py = y => H - (y - low) / (high - low) * H, place = (x, z) => [(x - middle.x) / scale, (z - middle.z) / scale];
	const draw = (list, name) => {
		const parts = list.map((s, i) => {
			const [ax, az] = place(s.ax, s.az), [bx, bz] = place(s.bx, s.bz), [a, b, c] = along === 'z' ? [az, bz, (ax + bx) / 2] : [ax, bx, (az + bz) / 2], {flags} = after[i];
			if (c < aside[0] || c > aside[1] || Math.max(a, b) < from || Math.min(a, b) > to) return '';
			const line = (y0, y1, color, width) => `<path d="M${px(a).toFixed(1)} ${py(y0 / scale).toFixed(1)}L${px(b).toFixed(1)} ${py(y1 / scale).toFixed(1)}" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;
			const isMain = flags & motorway, isLink = flags & motorwayLink;
			return (isMain || isLink ? line(s.groundA, s.groundB, Lines.ground, 0.8) : '') + line(s.ay, s.by, isMain ? Lines.main : isLink ? Lines.link : Lines.other, isMain ? 3 : isLink ? 2.4 : 1.4);
		});
		const grid = []; const every = high - low > 60 ? 20 : 5; for (let y = Math.ceil(low / every) * every; y < high; y += every) grid.push(`<path d="M0 ${py(y)}H${W}" stroke="#e6e6e6"/><text x="6" y="${py(y) - 3}">${y} m</text>`);
		for (let v = Math.ceil(from / 200) * 200; v < to; v += 200) grid.push(`<path d="M${px(v)} 0V${H}" stroke="#efefef"/>`);
		return `<p>${title}：${name}（橫的每格 200 公尺，高度放大 ${((W / (to - from)) ** -1 * H / (high - low)).toFixed(0)} 倍）</p><svg width="${W}" height="${H}" fill="none">${grid.join('')}${parts.join('')}</svg>`;
	};
	return page(draw(before, '改前') + draw(after, '改後') + key([['主線', Lines.main], ['匝道', Lines.link], ['一般道路的橋（不變）', Lines.other], ['下面的地', Lines.ground]]));
}

const Colors = {median: '#e02020', outer: '#1646d8', bridge: '#d400c8', road: '#8f9196', street: '#d5dde0', house: '#dcb991', shoulder: '#b3bf9a', deck: '#b0aecb'};
async function plan({title, at, reach}) {
	const {tiles, scale, middle, edges} = await getAll(at, reach > 200 ? 2 : 1), H = 900, k = W / (2 * reach), tall = H / k / 2;
	const place = (x, z) => [((z - middle.z) / scale + reach) * k, (tall - (x - middle.x) / scale) * k], isNear = ([x, , z]) => Math.abs(x - middle.x) < tall * 1.6 * scale && Math.abs(z - middle.z) < reach * 1.4 * scale;
	const d = list => list.map(([x, , z]) => place(x, z).map(v => v.toFixed(1)).join(' ')).join('L'), line = (list, color, width, more = '') => `<path d="M${d(list)}" stroke="${color}" stroke-width="${width}" fill="none" ${more}/>`, parts = [[], [], [], [], []];
	for (const {x, z, map} of tiles) {
		for (const {descriptor, rings} of map.areas) if (descriptor.type === 'building') { const ring = rings[0].nodes.map(n => [x + n.x, 0, z + n.y]); if (ring.some(isNear)) parts[0].push(`<path d="M${d(ring)}Z" fill="${Colors.house}"/>`); }
		for (const {descriptor, nodes} of map.polylines) if (descriptor.pathType === 'roadway') { const isMain = /^motorway/.test(descriptor.roadClass); parts[isMain ? 2 : 1].push(line(nodes.map(n => [x + n.x, 0, z + n.y]), isMain ? Colors.road : Colors.street, descriptor.width * k)); }
	}
	for (const s of edges.shoulders) if (s.edge.some(isNear)) parts[3].push(`<path d="M${d([...s.road, ...[...s.edge].reverse()])}Z" fill="${s.isBridge ? Colors.deck : Colors.shoulder}" fill-opacity=".85"/>${line(s.line, '#fff', 0.2 * k)}`);
	for (const b of edges.barriers) if (b.points.some(isNear)) parts[4].push(line(b.points, Colors[b.kind], b.isShared ? 3.6 : 2, b.kind === 'bridge' && b.isMedian ? 'stroke-dasharray="9 4"' : ''));
	return page(`<p>${title}，寬 ${reach * 2} 公尺</p><svg width="${W}" height="${H}" style="background:#f4f5f0">${parts.flat().join('')}</svg>` +
		key([['中央護欄', Colors.median], ['外側護欄', Colors.outer], ['橋上護欄（虛線是中央）', Colors.bridge], ['平面路肩', Colors.shoulder], ['橋上路肩', Colors.deck]]));
}

mkdirSync(folder, {recursive: true});
const browser = await chromium.launch(process.env.CHROMIUM ? {executablePath: process.env.CHROMIUM} : {}), tab = await browser.newPage({viewport: {width: W, height: 400}});
for (const [name, html] of [...await Promise.all(Profiles.map(async p => [`profile-${p.name}`, await profile(p)])), ...await Promise.all(Plans.map(async p => [p.name, await plan(p)]))]) {
	await tab.setContent(html);
	await tab.screenshot({path: `${folder}/${name}.jpg`, type: 'jpeg', quality: 85, fullPage: true});
}
await browser.close();
