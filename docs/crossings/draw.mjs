// The same piece of real roads before and after `mappedCrossings` (#172), side by side, seen from above:
//   node docs/crossings/draw.mjs <folder of x_y.pbf> <out.jpg> <x_y,middle north,middle east,meters,title> ...
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';
import {materialNumbers} from '../../test/roadTile.mjs';
import {readTile} from './tiles.mjs';

const api = new Function(`${readFileSync(new URL('../../dist/mapmoor.js', import.meta.url), 'utf8')}\nreturn Mapmoor;`)();
const [folder, out, ...views] = process.argv.slice(2), Side = 800;

async function draw(view) {
	const [name, north, east, size, title = ''] = view.split(','), {map, scale} = await readTile(api, folder, name), k = Side / size;
	const [x0, z0] = [Number(north) - size / 2, Number(east) - size / 2];
	const place = ([x, z]) => `${((z - z0) * k).toFixed(1)},${((x0 + Number(size) - x) * k).toFixed(1)}`;
	const line = (points, color, width, more = '') => `<polyline points="${points.map(place).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" ${more}/>`;
	const toMeters = nodes => nodes.map(n => [n.x / scale, n.y / scale]);
	return [false, true].map(mappedCrossings => {
		const {outlines, paint, bare} = api.createRoadSurface({map, scale, materialNumbers: materialNumbers(api), mappedCrossings}).shape;
		const area = (rings, color) => `<path fill-rule="evenodd" fill="${color}" d="${rings.map(ring => `M${ring.map(place).join('L')}Z`).join('')}"/>`;
		const lanes = map.polylines.filter(p => p.descriptor.pathType === 'roadway' && p.descriptor.isRoadwayMarked).map(p => line(toMeters(p.nodes), '#c9a227', 0.15 * k));
		const walks = map.polylines.filter(p => ['footway', 'cycleway'].includes(p.descriptor.pathType) && !p.descriptor.side).map(p => line(toMeters(p.nodes), '#ff8c42', 1.5, 'stroke-dasharray="6 5"'));
		const marks = (map.crossings ?? []).map(({x, y, descriptor: {crossing, crossingMarkings}}) => {
			const [cx, cy] = place([x / scale, y / scale]).split(','), isBare = ['no', 'unmarked', 'informal'].includes(crossing) || crossingMarkings === 'no';
			return `<circle cx="${cx}" cy="${cy}" r="7" fill="none" stroke="${isBare ? '#35c2ff' : '#ff2d55'}" stroke-width="3"/>`;
		});
		return `<figure><svg width="${Side}" height="${Side}">${[
			...map.areas.filter(a => a.descriptor.type === 'building').map(a => `<polygon points="${toMeters(a.rings[0].nodes).map(place).join(' ')}" fill="#b9b2a4"/>`),
			area(outlines, '#4a4d52'), ...lanes, ...bare.map(({outer, holes}) => area([outer, ...holes], '#55585e')),
			...paint.map(({points, width}) => width === null ? `<polygon points="${points.map(place).join(' ')}" fill="#fff"/>` : line(points, '#fff', width * k)), ...walks, ...marks
		].join('')}</svg><figcaption>${title}　${mappedCrossings ? '改後：照圖上的位置' : '改前：用規則猜'}</figcaption></figure>`;
	}).join('');
}

const html = `<style>body{margin:0;width:${Side * 2 + 30}px;background:#20242a;color:#fff;font:22px "Noto Sans CJK TC","Noto Sans TC",sans-serif;display:flex;flex-wrap:wrap;gap:10px;padding:10px;box-sizing:border-box}
figure{margin:0}svg{background:#8fa37c;display:block}figcaption{padding:6px 2px}p{width:100%;margin:4px}small{opacity:.8}</style>
${(await Promise.all(views.map(draw))).join('')}<p><small>紅圈：圖上標的斑馬線　藍圈：圖上說沒有漆　橘虛線：圖上的步道　© OpenStreetMap contributors</small></p>`;
const browser = await chromium.launch(process.env.CHROMIUM ? {executablePath: process.env.CHROMIUM} : {}), page = await browser.newPage({viewport: {width: Side * 2 + 30, height: 900}});
await page.setContent(html);
await page.screenshot({path: out, type: 'jpeg', quality: 82, fullPage: true});
await browser.close();
