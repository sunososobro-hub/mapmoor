// Which buildings become temples, and what the parks get, on the tiles of `sample.mjs` (#173).   node docs/places/scan.mjs <folder> [--list]
import {readdirSync, readFileSync} from 'node:fs';
import {getScale, readSample} from './sample.mjs';

const Size = 40075016.68 / 65536, folder = process.argv[2], isListed = process.argv.includes('--list');
const api = new Function(`${readFileSync(new URL('../../dist/mapmoor.js', import.meta.url))}\nreturn Mapmoor;`)();
const files = readdirSync(folder), names = Object.assign({}, ...files.filter(f => f.endsWith('.names.json')).map(f => JSON.parse(readFileSync(`${folder}/${f}`))));
const tiles = files.filter(f => f.endsWith('.pbf')).map(f => f.split(/[_.]/).slice(0, 2).map(Number)), has = (x, y) => tiles.some(([a, b]) => a === x && b === y);
const read = (x, y) => readSample(api, folder, x, y);
const Kinds = {1: 'node', 2: 'way', 3: 'relation'}, getName = ({osmReference: {type, id}}) => `${Kinds[type]}/${id}`;

const getSize = nodes => Math.abs(nodes.slice(1).reduce((sum, b, i) => sum + nodes[i].x * b.y - b.x * nodes[i].y, 0)) / 2;
const getBox = ({rings}) => { const ns = rings.flatMap(r => r.nodes); return [Math.min(...ns.map(n => n.x)), Math.max(...ns.map(n => n.x)), Math.min(...ns.map(n => n.y)), Math.max(...ns.map(n => n.y))]; };

/** The names and religions of what is worshipped within 10 m of it, as the map has them */
const getMarks = ({worship = []}, box, scale) => worship.filter(mark => {
	const [south, north, west, east] = mark.type === 'area' ? getBox(mark) : [mark.x, mark.x, mark.y, mark.y], room = 10 * scale;
	return south < box[1] + room && north > box[0] - room && west < box[3] + room && east > box[2] - room;
}).map(mark => `${names[getName(mark)]?.name ?? '?'} [${mark.descriptor.religion ?? '-'}] ${mark.type === 'node' ? 'point' : 'outline'}`).join(', ');

const found = new Map(), drawn = new Map(), sum = {tiles: 0, marks: 0, asked: 0, ms: 0};
for (const [x, y] of tiles) {
	const map = await read(x, y);
	const asked = api.getTempleTilesToAsk({map, y}), around = [];
	for (const [dx, dy] of asked) if (has(x + dx, y + dy)) around.push({dx, dy, map: await read(x + dx, y + dy)});
	const start = performance.now(), areas = api.markTemples({map, y, around});
	sum.ms += performance.now() - start; sum.tiles++; sum.asked += asked.length; sum.marks += map.worship?.length ?? 0;
	areas.forEach((area, i) => {
		if (area.descriptor.type !== 'building') return;
		const [south, north, west, east] = getBox(area), name = getName(area), at = `${name} ${((south + north) / 2 - y * Size) / 2 | 0} ${((west + east) / 2 + x * Size) / 2 | 0}`;
		const isMarked = area !== map.areas[i];
		// Only where all tiles this one wants to ask are there, the answer has to be the same on both
		const isWhole = asked.every(([dx, dy]) => has(x + dx, y + dy)) || (south > 20 && west > 20 && north < Size - 20 && east < Size - 20);
		drawn.set(at, [...drawn.get(at) ?? [], {isMarked, isWhole, tile: `${x}_${y}`}]);
		if (isMarked && !found.get(name)?.marks) found.set(name, {name, label: area.descriptor.label, was: map.areas[i].descriptor.buildingKind, size: Math.round(getSize(area.rings[0].nodes) / getScale(y) ** 2), levels: area.descriptor.buildingFoundation ? null : area.descriptor.buildingLevels, marks: getMarks(map, [south, north, west, east], getScale(y))});
	});
}
console.log(`${sum.tiles} tiles, ${sum.marks} marks, ${found.size} new temples, ${(sum.asked / sum.tiles).toFixed(1)} neighbours asked and ${(sum.ms / sum.tiles).toFixed(1)} ms for each`);
const apart = [...drawn].filter(([, on]) => new Set(on.map(o => o.isMarked)).size > 1);
console.log(`drawn by more than one tile: ${[...drawn.values()].filter(on => on.length > 1).length}, not the same on both: ${apart.length}`, apart.map(([at, on]) => `${at}: ${on.map(o => `${o.tile} ${o.isMarked}`).join(', ')}`).join('\n'));
if (isListed) for (const {name, label, was, size, levels, marks} of found.values()) console.log(`${name}\t${label ?? ''}\t${was}\t${size} m²\t${levels ? `${levels} levels` : ''}\t${marks}`);

// The parks: how much ground of which kind, and what stands there
const House = {width: 4.5, depth: 9, arcadeDepth: 2.5}, all = {parks: 0, grass: 0, soil: 0, tree: 0, bench: 0, ms: 0, tiles: 0};
for (const [x, y] of tiles) {
	const map = await read(x, y), scale = getScale(y);
	if (!map.parks) continue;
	const {areas, polylines} = api.planTown({map, x, y, scale, houseSize: House, offRoads: true}), start = performance.now();
	const parks = api.createParks({map: {...map, areas, polylines}, x, y, scale});
	all.ms += performance.now() - start; all.tiles++; all.parks += map.parks.length;
	const here = {grass: 0, soil: 0, tree: 0, bench: 0};
	for (const {descriptor: {material}, rings: [outer, ...holes]} of parks.ground) here[material] += (getSize(outer.nodes) - holes.reduce((sum, hole) => sum + getSize(hole.nodes), 0)) / scale ** 2;
	for (const {instanceType} of parks.things.getFeatures()) here[instanceType]++;
	for (const key of Object.keys(here)) all[key] += here[key];
	if (isListed) console.log(`${x}_${y}\t${map.parks.length} parks\tgrass ${Math.round(here.grass)} m²\tsoil ${Math.round(here.soil)} m²\t${here.tree} trees\t${here.bench} benches\t${map.parks.map(park => names[getName(park)]?.name ?? '?').join(', ')}`);
}
console.log(`${all.parks} pieces of parks on ${all.tiles} tiles: grass ${Math.round(all.grass)} m², soil along and below paths ${Math.round(all.soil)} m², ${all.tree} trees, ${all.bench} benches; ${(all.ms / all.tiles).toFixed(1)} ms for each tile`);
