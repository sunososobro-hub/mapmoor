// Parks and a temple seen from above, before and after (#173), on the tiles of `sample.mjs`.   node docs/places/draw.mjs <folder> out.jpg
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';
import {materialNumbers} from '../../test/roadTile.mjs';
import {getScale, readSample} from './sample.mjs';

const [folder, out] = process.argv.slice(2), api = new Function(`${readFileSync(new URL('../../dist/mapmoor.js', import.meta.url), 'utf8')}\nreturn Mapmoor;`)();
const Names = api.getGroundMaterials(), House = {width: 4.5, depth: 9, arcadeDepth: 2.5}, Empty = '#b5ab93';
const Ground = {grass: '#8fb573', soil: '#8a6f4d', concrete: '#c9c9c4', paving_stones: '#c98f78'};
const Areas = {water: '#6fa8c9', pitch: '#4fa08b', garden: '#6b9a4f', grass: '#8fb573', manicuredGrass: '#8fb573', pavement: '#d8b9a8', asphalt: '#6a6d72', forest: '#4f7a45'};
const Things = {tree: ['#1f6b2a', 2.2], bench: ['#ffcf33', 1.2], scooter: ['#d42a2a', 0.9], shrubbery: ['#5b8f3c', 0.8], other: ['#7a3fd0', 0.9]};
/** Tile, the south-west corner in meters, width and height */
const Views = [['54881_28048', 449, 361, 150, 110, '蘆洲公園（有步道和球場）'], ['54886_28057', -2, 160, 150, 110, '艋舺公園'], ['54893_28059', 142, 315, 150, 110, '新龍公園（圖上什麼都沒畫）']];
const k = 5.2;

async function draw([name, x0, z0, w, h, title], isAfter) {
	const [x, y] = name.split('_').map(Number), map = await readSample(api, folder, x, y), scale = getScale(y), ground = {materialNumbers: materialNumbers(api)};
	if (isAfter) map.areas = api.markTemples({map, y});
	const {areas, polylines, lots} = api.planTown({map, x, y, scale, houseSize: House, offRoads: true});
	Object.assign(map, {areas, polylines});
	const parks = isAfter ? api.createParks({map, x, y, scale}) : null, roadSurface = api.createRoadSurface({map, scale, materialNumbers: ground.materialNumbers});
	const street = api.createStreet({map, x, y, scale, ground, scooterColors: 6, houseWidth: 4.5, lots, roadSurface, parks});
	const objects = api.createMapObjects({map, scale, ground, hasRoadSurface: true});
	const parts = [street, objects.points, ...parks ? [parks.things] : []];
	for (const part of parts) { const asked = part.getRequestedHeightPositions(); asked?.callback(new Float64Array(asked.positions.length / 2)); }
	const features = parts.flatMap(part => part.getFeatures());
	const place = ([px, pz]) => `${((pz / scale - z0) * k).toFixed(1)},${((x0 + h - px / scale) * k).toFixed(1)}`;
	const polygon = ({rings}, color) => `<path fill-rule="evenodd" fill="${color}" d="${rings.map(({nodes}) => `M${nodes.map(n => place([n.x, n.y])).join('L')}Z`).join('')}"/>`;
	const meters = (ring, color) => `<path fill="${color}" d="M${ring.map(([px, pz]) => place([px * scale, pz * scale])).join('L')}Z"/>`;
	const triangles = features.filter(f => f.type === 'projected').sort((a, b) => a.zIndex - b.zIndex).flatMap(({positionBuffer: p, textureIdBuffer: ids}) => Array.from({length: p.length / 9}, (_, i) => {
		const color = Ground[Names[ids[i * 3]]];
		return color ? `<path fill="${color}" stroke="${color}" stroke-width="0.4" d="M${[0, 3, 6].map(j => place([p[i * 9 + j], p[i * 9 + j + 2]])).join('L')}Z"/>` : '';
	}));
	const paths = map.polylines.filter(({descriptor: d}) => d.type === 'path' && d.pathType !== 'roadway').map(({nodes, descriptor}) => `<polyline fill="none" stroke="#d9a893" stroke-width="${(descriptor.width || 2) * k}" points="${nodes.map(n => place([n.x, n.y])).join(' ')}"/>`);
	const parts2 = [
		...parks?.ground.map(area => polygon(area, Ground[area.descriptor.material])) ?? [],
		...map.areas.filter(({descriptor: {type}}) => Areas[type]).map(area => polygon(area, Areas[area.descriptor.type])),
		...triangles, ...paths, ...roadSurface.shape.outlines ? [`<path fill-rule="evenodd" fill="#55585e" d="${roadSurface.shape.outlines.map(ring => `M${ring.map(([px, pz]) => place([px * scale, pz * scale])).join('L')}Z`).join('')}"/>`] : [],
		...roadSurface.shape.fills.map(ring => meters(ring, '#55585e')),
		...map.areas.filter(({descriptor: {type}}) => type === 'building').map(area => polygon(area, area.descriptor.buildingKind === 'temple' ? '#d6452b' : '#efe9dc')),
		...(map.parks ?? []).map(({rings}) => `<path fill="none" stroke="#fff" stroke-dasharray="7 5" stroke-width="2" d="${rings.map(({nodes}) => `M${nodes.map(n => place([n.x, n.y])).join('L')}Z`).join('')}"/>`),
		...features.filter(f => f.type === 'instance' && !['wire', 'utilityPole', 'trafficLight'].includes(f.instanceType)).map(({instanceType, x: px, z: pz}) => {
			const [color, size] = Things[instanceType.replace(/\d+$/, '')] ?? Things.other, [cx, cy] = place([px, pz]).split(',');
			return `<circle cx="${cx}" cy="${cy}" r="${size * k / 2}" fill="${color}" stroke="#0006"/>`;
		})
	];
	return `<figure><svg width="${w * k}" height="${h * k}" style="background:${Empty}">${parts2.join('')}</svg><figcaption>${title}：${isAfter ? '打開' : '沒開'}</figcaption></figure>`;
}

const key = [['草地', Ground.grass], ['步道邊的土', Ground.soil], ['水泥', Ground.concrete], ['人行道', Ground.paving_stones], ['樹', Things.tree[0]], ['長椅', Things.bench[0]], ['機車', Things.scooter[0]], ['路邊雜物', Things.other[0]], ['地圖沒說的地', Empty]];
const html = `<style>body{margin:0;width:1600px;background:#20242a;color:#fff;font:22px "Noto Sans CJK TC","Noto Sans TC",sans-serif;display:flex;flex-wrap:wrap;gap:10px;padding:10px;box-sizing:border-box}
figure{margin:0}svg{display:block}figcaption{padding:6px 2px}p{width:100%;margin:4px}b{display:inline-block;width:24px;height:16px;margin:0 6px 0 16px;border:1px solid #fff8}small{opacity:.7;margin-left:16px}</style>
${(await Promise.all(Views.flatMap(view => [draw(view, false), draw(view, true)]))).join('')}<p>${key.map(([text, color]) => `<b style="background:${color}"></b>${text}`).join('')}<small>虛線：公園範圍　© OpenStreetMap contributors</small></p>`;
const browser = await chromium.launch(process.env.CHROMIUM ? {executablePath: process.env.CHROMIUM} : {}), page = await browser.newPage({viewport: {width: 1600, height: 900}});
await page.setContent(html);
await page.screenshot({path: out, type: 'jpeg', quality: 85, fullPage: true});
await browser.close();
