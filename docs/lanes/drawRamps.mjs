// Where ramps leave and join, out of test/fixtures/interchanges.json.gz: node docs/lanes/drawRamps.mjs out.jpg
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { chromium } from 'playwright';

const api = new Function(`${readFileSync(new URL('../../dist/mapmoor.js', import.meta.url), 'utf8')}\nreturn Mapmoor;`)(), Size = 611.4962158203125;
const { tiles } = JSON.parse(gunzipSync(readFileSync(new URL('../../test/fixtures/interchanges.json.gz', import.meta.url))));
const getMap = key => tiles[key] && {
	polylines: tiles[key].roads.map(([roadClass, lanesForward, lanesBackward, width, ...p]) => ({
		descriptor: { type: 'path', pathType: 'roadway', pathMaterial: 'asphalt', roadClass, lanesForward, lanesBackward, width }, nodes: p.flatMap((x, i) => i % 2 ? [] : [{ x, y: p[i + 1] }])
	})), nodes: tiles[key].signals.map(([x, y]) => ({ x, y, descriptor: { type: 'trafficSignals' } }))
};
const Colors = { lane: '#7CFC8A', street: '#4a8a5a', on: '#35c2ff', leaves: '#ffb000', givesWay: '#ff4d6d' };
/** Tile, middle, meters to each side */
const Views = process.argv[3] ? [[process.argv[3], ...process.argv.slice(4, 7).map(Number), process.argv[3]]] : [
	['54889_28049', 200, 250, 130, '離開主線，和車道變少、匝道匯入'], ['54796_28108', 480, 50, 130, '最外側一條離開又匯回來'], ['54670_28547', 300, 440, 130, '匝道出入口貼著平面路口']
];

function draw([key, x0, z0, half, title]) {
	const [x, y] = key.split('_').map(Number), scale = Math.cosh(Math.PI * (1 - 2 * (y + 0.5) / 65536)), map = getMap(key), k = 400 / half;
	const around = api.getLaneTilesAround(map).map(([dx, dy]) => ({ dx, dy, map: getMap(`${x + dx}_${y + dy}`) })).filter(tile => tile.map);
	const { lanes, connectors } = api.createLaneGraph({ map, scale, motorways: { around } });
	const line = (points, color, width, more = '') => `<polyline points="${points.map(([px, pz]) => `${((pz - z0) * k + 400).toFixed(1)},${((x0 - px) * k + 400).toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" ${more}/>`;

	return `<figure><svg width="800" height="800">${[
		...map.polylines.map(({ descriptor: d, nodes }) => line(nodes.map(n => [n.x / scale, n.y / scale]), d.roadClass.startsWith('motorway') ? '#565c67' : '#3b3f46', d.width * k)),
		...lanes.map(({ points, motorway }) => line(points, motorway ? Colors.lane : Colors.street, Math.max(1.2, 0.4 * k), 'marker-end="url(#a)"')),
		...connectors.map(({ points, leaves, givesWay }) => line(points, givesWay ? Colors.givesWay : leaves ? Colors.leaves : Colors.on, Math.max(1.4, 0.4 * k)))
	].join('')}<defs><marker id="a" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L6 3L0 6Z" fill="${Colors.lane}"/></marker></defs></svg><figcaption>${title}（${key}）</figcaption></figure>`;
}

const keys = [['國道、匝道的車道', Colors.lane], ['別的路', Colors.street], ['接著走', Colors.on], ['離開主線', Colors.leaves], ['要讓別人先走', Colors.givesWay]];
const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: Views.length * 810 + 10, height: 600 } });
await page.setContent(`<style>body{margin:0;background:#14171a;color:#fff;font:22px "Noto Sans CJK TC","Noto Sans TC",sans-serif;display:flex;flex-wrap:wrap;gap:10px;padding:5px}figure{margin:0}svg{background:#20262b;display:block}p{width:100%;margin:4px}b{display:inline-block;width:34px;height:8px;margin:0 8px 4px 22px}small{opacity:.7;margin-left:24px}</style>
${Views.map(draw).join('')}<p>${keys.map(([text, color]) => `<b style="background:${color}"></b>${text}`).join('')}<small>© OpenStreetMap contributors</small></p>`);
await page.screenshot({ path: process.argv[2], type: 'jpeg', quality: 82, fullPage: true });
await browser.close();
