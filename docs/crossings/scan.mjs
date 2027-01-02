// What `mappedCrossings` changes in real tiles (#172): how many crossings come from the map and how many are made up, what was painted before
// where the map has none and the other way round, and whether any bars lie on others or beside the road.
//   node docs/crossings/scan.mjs <folder of x_y.pbf> [--list]
import {readdirSync} from 'node:fs';
import {inside, load} from '../../test/built.ts';
import {materialNumbers} from '../../test/roadTile.mjs';
import {readTile} from './tiles.mjs';

/** A row of bars belongs to a crossing of the map this near, in meters */
const Near = 12, BarLength = 3, BarWidth = 0.4;
const api = load(), {crossings: {default: plan, getCrossingInput, getSaid}, getRoadNetwork, roads} = inside(`
	export * as crossings from './tile3d/taiwan/mappedCrossings.ts'; export {default as getRoadNetwork} from './tile3d/taiwan/roadNetwork.ts';
	export * as roads from './tile3d/taiwan/networkRoads.ts';
`);
const folder = process.argv[2], isListed = process.argv.includes('--list'), total = {};
const middle = ({points: [a, b]}) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const gap = ([ax, az], [bx, bz]) => Math.hypot(ax - bx, az - bz);

export const getBars = paint => paint.filter(({points, width}) => width === BarWidth && points.length === 2 && Math.abs(gap(...points) - BarLength) < 1e-6);

/** Bars side by side, each row as the middles of its bars */
function getRows(bars) {
	const rows = [], left = new Set(bars.map(middle));
	for (const first of left) {
		const row = [first];
		left.delete(first);
		for (const at of row) for (const other of left) if (gap(at, other) < 1.25) { row.push(other); left.delete(other); }
		rows.push(row);
	}
	return rows;
}

/** How many bars lie on another one (by more than a centimeter), and how many have an end that is not on the paved surface */
function getFaults(bars, shape) {
	const {intersect, getStrip, getPieces} = api.getPolygonTools(), strips = bars.map(({points, width}) => getStrip(points, width - 0.02)), middles = bars.map(middle);
	const isOver = i => bars.some((_, j) => j !== i && gap(middles[i], middles[j]) < 3.1 && getPieces(intersect(strips[i], strips[j]), 0.001).length > 0);
	return {over: bars.filter((_, i) => isOver(i)).length, beside: bars.filter(({points}) => points.some(p => shape.getDepth(...p) < 0)).length};
}

for (const file of readdirSync(folder).filter(f => f.endsWith('.pbf')).sort()) {
	const name = file.slice(0, -4), {map, scale, size} = await readTile(api, folder, name), isOwn = ([x, z]) => x >= 0 && z >= 0 && x < size && z < size;
	const [before, after] = [false, true].map(mappedCrossings => api.createRoadSurface({map, scale, materialNumbers: materialNumbers(api), mappedCrossings}).shape);
	const input = getCrossingInput(map, scale, true), made = input && plan(getRoadNetwork(roads.getNetworkRoads(map, scale), roads.getSignals(map, scale)), input);
	const points = (map.crossings ?? []).map(({x, y, descriptor}) => ({at: [x / scale, y / scale], said: getSaid(descriptor)})).filter(({at}) => isOwn(at));
	const painted = points.filter(({said}) => said !== 'bare').map(({at}) => at);
	const [old, now] = [before, after].map(shape => getRows(getBars(shape.paint)).filter(row => row.some(isOwn)));
	const isNear = (row, at) => row.some(bar => gap(bar, at) < Near), places = made ? [...[...made.arms].map(([arm, {distance}]) => [arm.node.x + arm.dx * distance, arm.node.z + arm.dz * distance]), ...made.free.map(({x, z}) => [x, z])].filter(isOwn) : [];
	const {over, beside} = getFaults(getBars(after.paint), after), {over: overBefore} = getFaults(getBars(before.paint), before);
	const sum = {
		points: points.length, saidNone: points.length - painted.length, atJunctions: made ? [...made.arms].filter(([arm, {distance}]) => isOwn([arm.node.x + arm.dx * distance, arm.node.z + arm.dz * distance])).length : 0,
		between: made ? made.free.filter(({x, z}) => isOwn([x, z])).length : 0, leftOut: made ? [...made.bare].filter(({node}) => isOwn([node.x, node.z])).length : 0,
		rowsBefore: old.length, rowsAfter: now.length, fromMap: now.filter(row => places.some(at => isNear(row, at))).length, byRule: now.filter(row => !places.some(at => isNear(row, at))).length,
		missing: painted.filter(at => !old.some(row => isNear(row, at))).length, notPainted: places.filter(at => !now.some(row => isNear(row, at))).length,
		over, overBefore, beside
	};
	for (const [key, value] of Object.entries(sum)) total[key] = (total[key] ?? 0) + value;
	console.log(name, JSON.stringify(sum));
	if (isListed) for (const at of places.filter(at => !now.some(row => isNear(row, at)))) console.log('   not painted', at.map(Math.round));
}
console.log('all', JSON.stringify(total, null, 1));
