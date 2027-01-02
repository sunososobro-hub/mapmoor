// Makes the tiles for `scan.mjs`: real tiles of the live map, with the layers `worship` and `park` that it does not have yet, cut from the
// official data of OpenStreetMap as tools/map/profile.py cuts them (#155, #173). One small request for each place, kept in the folder: a second
// run asks nothing.   NODE_USE_ENV_PROXY=1 node docs/places/sample.mjs <folder>
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import Pbf from 'pbf';
import simplify from 'simplify-js';
import {Tile} from '../../src/vector/providers/pbf/vector_tile.cjs';

/** A place in the first tile, and how many tiles to the east and the south: one answer has 50,000 nodes at most, and a city has more in nine tiles */
export const Places = {
	donggang: [22.4690, 120.4440, 3], tainan: [22.9977, 120.2020, 2], jiufen: [25.1130, 121.8400, 2],
	longshan: [25.0400, 121.4970, 2], luzhou: [25.0850, 121.4700, 2], daan: [25.0330, 121.5330, 2]
};
const Extent = 4096, Margin = 64, World = 65536, folder = process.argv[2];
const getX = lon => (lon + 180) / 360 * World;
const getY = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * World;
const getLat = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / World))) * 180 / Math.PI, getLon = x => x / World * 360 - 180;

/** The nodes, ways and relations of an answer: enough of XML for what this server writes */
function parse(xml) {
	const read = text => Object.fromEntries([...text.matchAll(/([\w:]+)="([^"]*)"/g)].map(([, k, v]) => [k, v.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&quot;/g, '"').replace(/&amp;/g, '&')]));
	return [...xml.matchAll(/<(node|way|relation) ([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g)].map(([, kind, head, body = '']) => ({
		kind, ...read(head), tags: Object.fromEntries([...body.matchAll(/<tag ([^>]*)\/>/g)].map(([, t]) => read(t)).map(({k, v}) => [k, v])),
		refs: [...body.matchAll(/<nd ref="(\d+)"\/>/g)].map(([, ref]) => ref), members: [...body.matchAll(/<member ([^>]*)\/>/g)].map(([, m]) => read(m))
	}));
}

/** Ways put end to end until they close */
function close(lines) {
	const left = lines.filter(l => l.length > 1).map(l => [...l]), rings = [];
	while (left.length) {
		const ring = left.pop();
		while (ring[0] !== ring.at(-1)) {
			const at = left.findIndex(l => l[0] === ring.at(-1) || l.at(-1) === ring.at(-1));
			if (at < 0) break;
			const [next] = left.splice(at, 1);
			ring.push(...(next[0] === ring.at(-1) ? next : next.reverse()).slice(1));
		}
		if (ring.length > 3 && ring[0] === ring.at(-1)) rings.push(ring);
	}
	return rings;
}

const getArea = ring => ring.reduce((sum, [x, y], i) => { const [nx, ny] = ring[(i + 1) % ring.length]; return sum + x * ny - nx * y; }, 0) / 2;
/** What lies on the side of an edge of the tile where `side * (value - limit)` is not negative */
const clip = (points, k, limit, side) => points.flatMap((a, i) => {
	const b = points[(i + 1) % points.length], [da, db] = [a, b].map(p => side * (p[k] - limit)), t = da / (da - db);
	return [...da >= 0 ? [a] : [], ...da < 0 !== db < 0 ? [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]] : []];
});
const zigzag = n => n << 1 ^ n >> 31;

function encode(rings, x, y, kind, tolerance) {
	const geometry = [], at = [0, 0];
	const move = ([px, py]) => { geometry.push(zigzag(px - at[0]), zigzag(py - at[1])); at[0] = px; at[1] = py; };
	const toTile = ([px, py]) => [(px - x) * Extent, (py - y) * Extent];
	if (kind === 1) { const p = toTile(rings[0][0]).map(Math.round); if (p.some(v => v < -Margin || v > Extent + Margin)) return null; geometry.push(9); move(p); return geometry; }
	for (const [i, ring] of rings.entries()) {
		let points = ring.slice(1).map(toTile);
		if (tolerance) points = simplify([...points, points[0]].map(([x, y]) => ({x, y})), tolerance, true).slice(1).map(p => [p.x, p.y]);
		for (const k of [0, 1]) points = clip(clip(points, k, -Margin, 1), k, Extent + Margin, -1);
		points = points.map(p => p.map(Math.round)).filter((p, k, all) => p.join() !== all[(k || all.length) - 1].join());
		if (points.length < 3) { if (i === 0) return null; continue; }
		if (getArea(points) > 0 !== (ring.isOuter ?? true)) points.reverse();
		geometry.push(9); move(points[0]); geometry.push((points.length - 1) << 3 | 2); points.slice(1).forEach(move); geometry.push(15);
	}
	return geometry;
}

/** A layer as the cut writes it: [{geometry, kind, tags}] */
function toLayer(name, features) {
	const keys = [], values = [];
	return {version: 2, name, extent: Extent, keys, values, features: features.map(({geometry, kind, tags}) => ({type: kind, geometry, tags: Object.entries(tags).flatMap(([key, value]) => {
		if (!keys.includes(key)) keys.push(key);
		const own = typeof value === 'string' ? {string_value: value} : {sint_value: value}, text = JSON.stringify(own);
		if (!values.some(v => JSON.stringify(v) === text)) values.push(own);
		return [keys.indexOf(key), values.findIndex(v => JSON.stringify(v) === text)];
	})}))};
}

/** Map units in a meter */
export const getScale = y => Math.cosh(Math.PI * (1 - 2 * (y + 0.5) / World));

/** A tile of the folder as the map code wants it: its nodes moved to x to the north, y to the east */
export async function readSample(api, from, x, y) {
	const data = new Uint8Array(readFileSync(`${from}/${x}_${y}.pbf`)), side = 40075016.68 / World;
	const map = await api.createVectorTileReader(async () => data.slice().buffer, {extras: ['worship', 'parks']}).getCollection({x, y, zoom: 16}), {worship = [], parks = []} = map;
	const areas = [...map.areas, ...parks, ...worship.filter(w => w.type === 'area')];
	for (const node of [...map.nodes, ...worship.filter(w => w.type === 'node'), ...map.polylines.flatMap(p => p.nodes), ...areas.flatMap(a => a.rings.flatMap(r => r.nodes))]) [node.x, node.y] = [side - node.y, node.x];
	return map;
}

async function get(file, load) {
	if (!existsSync(`${folder}/${file}`)) writeFileSync(`${folder}/${file}`, await load());
	return readFileSync(`${folder}/${file}`);
}

if (process.argv[1] === import.meta.filename) {
	const api = new Function(`${readFileSync(new URL('../../dist/mapmoor.js', import.meta.url))}\nreturn Mapmoor;`)();
	const source = api.createVectorTileSource({endpoint: 'https://map.jovenven.com', index: 'v/map.json'});
	mkdirSync(folder, {recursive: true});
	for (const [name, [lat, lon, size]] of Object.entries(Places)) {
		const [x0, y0] = [getX(lon), getY(lat)].map(Math.floor), e = 1e-4;
		const box = [getLon(x0) - e, getLat(y0 + size) - e, getLon(x0 + size) + e, getLat(y0) + e].map(v => v.toFixed(5)).join();
		const all = parse(String(await get(`${name}.osm`, async () => {
			const answer = await fetch(`https://api.openstreetmap.org/api/0.6/map?bbox=${box}`, {headers: {'User-Agent': 'mapmoor docs/places (github.com/sunososobro-hub/mapmoor)'}});
			if (!answer.ok) throw new Error(`${name}: ${answer.status} ${await answer.text()}`);
			return answer.text();
		})));
		const nodes = new Map(all.filter(o => o.kind === 'node').map(o => [o.id, [getX(+o.lon), getY(+o.lat)]])), ways = new Map(all.filter(o => o.kind === 'way').map(o => [o.id, o]));
		const toRing = (refs, isOuter) => Object.assign(refs.map(ref => nodes.get(ref)), {isOuter});
		const getRings = ({kind, id, refs, tags, members}) => {
			if (kind === 'node') return [[nodes.get(id)]];
			if (kind === 'way') return refs.length > 3 && refs[0] === refs.at(-1) && refs.every(r => nodes.has(r)) ? [toRing(refs, true)] : null;
			if (tags.type !== 'multipolygon') return null;
			const of = role => close(members.filter(m => m.type === 'way' && (m.role || 'outer') === role && ways.has(m.ref)).map(m => ways.get(m.ref).refs)).filter(r => r.every(n => nodes.has(n)));
			const outer = of('outer');
			return outer.length ? [...outer.map(r => toRing(r, true)), ...of('inner').map(r => toRing(r, false))] : null;
		};
		const wanted = [
			...all.filter(o => o.tags.amenity === 'place_of_worship').map(o => ({layer: 'worship', type: 'placeOfWorship', extra: Object.fromEntries(['religion', 'name'].filter(key => o.tags[key] !== undefined).map(key => [key, o.tags[key]])), o, tolerance: 0})),
			...all.filter(o => o.kind !== 'node' && o.tags.leisure === 'park').map(o => ({layer: 'park', type: 'park', extra: {}, o, tolerance: 16}))
		].map(f => ({...f, rings: getRings(f.o)})).filter(f => f.rings);
		writeFileSync(`${folder}/${name}.names.json`, JSON.stringify(Object.fromEntries(wanted.map(({o}) => [`${o.kind}/${o.id}`, o.tags]))));
		for (let i = 0; i < size * size; i++) {
			const [x, y] = [x0 + i % size, y0 + Math.floor(i / size)];
			const bytes = await get(`${x}_${y}.live`, async () => new Uint8Array(await source.fetchVectorTile(x, y, 16) ?? []));
			if (!bytes.length) continue;
			const tile = Tile.read(new Pbf(bytes)), made = {worship: [], park: []};
			for (const {layer, type, extra, o, rings, tolerance} of wanted) {
				const kind = o.kind === 'node' ? 1 : 3, geometry = encode(rings, x, y, kind, tolerance);
				if (geometry) made[layer].push({geometry, kind, tags: {type, ...extra, osmId: +o.id, osmType: {node: 0, way: 1, relation: 2}[o.kind]}});
			}
			for (const [layer, features] of Object.entries(made)) if (features.length) tile.layers.push(toLayer(layer, features));
			const pbf = new Pbf();
			Tile.write(tile, pbf);
			writeFileSync(`${folder}/${x}_${y}.pbf`, pbf.finish());
			console.log(name, x, y, `worship ${made.worship.length}, park ${made.park.length}`);
		}
	}
}
