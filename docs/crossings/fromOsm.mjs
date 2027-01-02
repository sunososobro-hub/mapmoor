// A piece of OpenStreetMap as a tile of zoom 16, as far as crossings need it: roads, paths, traffic signals, crossings and the outlines of
// houses, with the tags, the margins and the rounding of tools/map/profile.py. For samples where planetiler or the live map is out of reach.
//   node docs/crossings/fromOsm.mjs <answer of api.openstreetmap.org/api/0.6/map.json> <x> <y> <out.pbf>      x and y may lie between two tiles
import {createRequire} from 'node:module';
import {readFileSync, writeFileSync} from 'node:fs';

const require = createRequire(import.meta.url), Pbf = require('pbf'), {Tile} = require('../../src/vector/providers/pbf/vector_tile.cjs');
/** Units of the tile, and how far lines, crossings and other points reach over its edge */
const Extent = 65536, Margin = 24 / 256, PointMargin = 4 / 256, World = 65536;

const first = value => value?.split(';')[0].trim().toLowerCase();
const number = value => value === undefined || Number.isNaN(parseFloat(value)) ? undefined : parseFloat(value);
const count = value => number(value) === undefined ? undefined : Math.max(0, Math.trunc(number(value)));
const isBelow = ({layer, tunnel = 'no', location}) => number(layer) < 0 || tunnel !== 'no' || location === 'underground';

function getSide(tags) {
	const both = tags['sidewalk:both'] === 'yes' || tags.sidewalk === 'both';
	const [left, right] = ['left', 'right'].map(side => both || tags[`sidewalk:${side}`] === 'yes' || tags.sidewalk === side);
	return left && right ? 2 : right ? 1 : left ? 0 : undefined;
}

/** The parts of a line within the margins */
function clip(points) {
	const parts = [];
	let part = [];
	for (let i = 1; i < points.length; i++) {
		const [[ax, ay], [bx, by]] = [points[i - 1], points[i]], [dx, dy] = [bx - ax, by - ay];
		let [from, to] = [0, 1];
		for (const [p, q] of [[-dx, ax + Margin], [dx, 1 + Margin - ax], [-dy, ay + Margin], [dy, 1 + Margin - ay]]) {
			if (p === 0) { if (q < 0) to = -1; } else if (p < 0) from = Math.max(from, q / p); else to = Math.min(to, q / p);
		}
		if (from > to) { if (part.length > 1) parts.push(part); part = []; continue; }
		if (part.length === 0 || from > 0) { if (part.length > 1) parts.push(part); part = [[ax + dx * from, ay + dy * from]]; }
		part.push([ax + dx * to, ay + dy * to]);
		if (to < 1) { parts.push(part); part = []; }
	}
	if (part.length > 1) parts.push(part);
	return parts;
}

export function makeTile(elements, tileX, tileY, {hasCrossings = true} = {}) {
	const layers = new Map(), nodes = new Map();
	const place = ({lon, lat}) => [(lon + 180) / 360 * World - tileX, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * World - tileY];
	const add = (name, type, parts, tags) => {
		const layer = layers.get(name) ?? layers.set(name, {version: 2, name, extent: Extent, keys: [], values: [], features: []}).get(name);
		const geometry = [];
		let [cx, cy] = [0, 0];
		const move = ([x, y]) => { const [px, py] = [Math.round(x * Extent), Math.round(y * Extent)], d = [px - cx, py - cy]; [cx, cy] = [px, py]; return d.map(v => v << 1 ^ v >> 31); };
		for (const points of parts) {
			geometry.push(9, ...move(points[0]));
			if (type > 1) geometry.push((points.length - 1) << 3 | 2, ...points.slice(1).flatMap(move));
			if (type === 3) geometry.push(15);
		}
		layer.features.push({type, geometry, tags: Object.entries(tags).filter(([, v]) => v !== undefined).flatMap(([key, v]) => {
			layer.keys.push(key);
			layer.values.push(typeof v === 'string' ? {string_value: v} : typeof v === 'boolean' ? {bool_value: v} : Number.isInteger(v) ? {sint_value: v} : {double_value: v});
			return [layer.keys.length - 1, layer.values.length - 1];
		})});
	};
	const isNear = ([x, y], margin) => x >= -margin && y >= -margin && x <= 1 + margin && y <= 1 + margin;

	for (const e of elements) if (e.type === 'node') nodes.set(e.id, place(e));
	for (const {type, id, tags = {}, nodes: refs} of elements) {
		if (type === 'node' && !isBelow(tags)) {
			const at = nodes.get(id), own = {osmId: id, osmType: 0};
			if (tags.highway === 'traffic_signals' && isNear(at, PointMargin)) add('point', 1, [[at]], {type: 'trafficSignals', ...own});
			if (hasCrossings && tags.highway === 'crossing' && isNear(at, Margin)) add('crossing', 1, [[at]], {type: 'crossing', crossing: tags.crossing, 'crossing:markings': tags['crossing:markings'], ...own});
		}
		if (type !== 'way' || isBelow(tags)) continue;
		const points = refs.map(ref => nodes.get(ref)).filter(Boolean), own = {osmId: id, osmType: 1};
		if (tags.highway && tags.area !== 'yes') for (const part of clip(points)) add('highways', 2, [part], {
			type: 'path', pathType: tags.highway, surface: first(tags.surface), width: number(tags.width), laneMarkings: {yes: true, no: false}[tags.lane_markings], sidewalkSide: getSide(tags),
			oneway: tags.oneway === 'no' ? false : tags.oneway === 'yes' || tags.junction === 'roundabout' ? true : undefined,
			lanes: count(tags.lanes), lanesForward: count(tags['lanes:forward']), lanesBackward: count(tags['lanes:backward']), ...own
		});
		if (tags.building && points.length > 3 && points.some(p => isNear(p, PointMargin))) {
			const ring = points.slice(0, -1), area = ring.reduce((sum, [x, y], i) => { const [px, py] = ring.at(i - 1); return sum + px * y - x * py; }, 0);
			add('buildings', 3, [area > 0 ? ring : ring.reverse()], {type: 'building', levels: number(tags['building:levels']), ...own});
		}
	}
	const pbf = new Pbf();
	Tile.write({layers: [...layers.values()]}, pbf);
	return pbf.finish();
}

if (process.argv[1]?.endsWith('fromOsm.mjs')) {
	const [file, x, y, out] = process.argv.slice(2);
	writeFileSync(out, makeTile(JSON.parse(readFileSync(file, 'utf8')).elements, Number(x), Number(y)));
}
