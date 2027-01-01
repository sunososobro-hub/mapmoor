// The lanes of real tiles laid over their roads, to look at: node docs/lanes/draw.mjs out.jpg
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { materialNumbers, readMap } from '../../test/roadTile.mjs';

const api = new Function(`${readFileSync(new URL('../../dist/mapmoor.js', import.meta.url), 'utf8')}\nreturn Mapmoor;`)(), Scale = 1.1;
const Colors = { left: '#ff4d6d', ahead: '#35c2ff', right: '#ffb000', back: '#c77dff' }, LaneColor = '#7CFC8A';
/** Tile, south-west corner, width and height in meters, pixels per meter */
const Views = [
	['54735_28238', 0, 0, 556, 556, 1.44, '斗六：整塊圖磚'], ['54894_28055', 232, 190, 90, 90, 8.9, '台北：分隔道路的大路口（兩條路各分兩半，算同一個路口）'],
	['54735_28238', 418, 405, 90, 90, 8.9, '斗六：一般路口，有機車停等區和待轉位置'], ['54882_28049', 455, 470, 90, 70, 8.9, '蘆洲：靠得很近的兩個路口']
];

async function draw([name, x0, z0, w, h, k, title]) {
	const map = await readMap(api, ...name.split('_').map(Number)), graph = api.createLaneGraph({ map, scale: Scale });
	const { outlines, paint } = api.createRoadSurface({ map, scale: Scale, materialNumbers: materialNumbers(api) }).shape;
	const place = ([x, z]) => `${((z - z0) * k).toFixed(1)},${((x0 + h - x) * k).toFixed(1)}`;
	const line = (points, color, width, more = '') => `<polyline points="${points.map(place).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" ${more}/>`;
	const thick = Math.max(1.1, 0.28 * k);
	const parts = [
		`<path fill-rule="evenodd" fill="#4a4d52" d="${outlines.map(ring => `M${ring.map(place).join('L')}Z`).join('')}"/>`,
		...map.areas.filter(a => a.descriptor.type === 'building').map(a => `<polygon points="${a.rings[0].nodes.map(n => place([n.x / Scale, n.y / Scale])).join(' ')}" fill="#b9b2a4"/>`),
		...paint.map(({ points, width }) => width === null ? `<polygon points="${points.map(place).join(' ')}" fill="#fff"/>` : line(points, '#fff', width * k)),
		...graph.lanes.map(({ points }) => line(points, LaneColor, thick, 'marker-end="url(#a)"')),
		...graph.connectors.map(({ points, turn }) => line(points, Colors[turn], thick * 0.8)),
		...k > 4 ? graph.turnBoxes.map(({ x, z, dx, dz }) => line([[x - dz, z + dx], [x + dx * 2, z + dz * 2], [x + dz, z - dx], [x - dz, z + dx]], '#ffe600', thick)) : []
	];

	return `<figure><svg width="${w * k}" height="${h * k}"><defs><marker id="a" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L6 3L0 6Z" fill="${LaneColor}"/></marker></defs>${parts.join('')}</svg><figcaption>${title}</figcaption></figure>`;
}

const key = [['車道', LaneColor], ['左轉', Colors.left], ['直走', Colors.ahead], ['右轉', Colors.right], ['迴轉', Colors.back], ['機車待轉位置', '#ffe600']];
const html = `<style>body{margin:0;width:1640px;background:#20242a;color:#fff;font:22px "Noto Sans CJK TC","Noto Sans TC",sans-serif;display:flex;flex-wrap:wrap;gap:10px;padding:10px;box-sizing:border-box}
figure{margin:0}svg{background:#8fa37c;display:block}figcaption{padding:6px 2px}p{width:100%;margin:4px}b{display:inline-block;width:34px;height:8px;margin:0 8px 4px 22px}small{opacity:.7;margin-left:24px}</style>
${(await Promise.all(Views.map(draw))).join('')}<p>${key.map(([text, color]) => `<b style="background:${color}"></b>${text}`).join('')}<small>© OpenStreetMap contributors</small></p>`;
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), page = await browser.newPage({ viewport: { width: 1640, height: 900 } });
await page.setContent(html);
await page.screenshot({ path: process.argv[2], type: 'jpeg', quality: 82, fullPage: true });
await browser.close();
