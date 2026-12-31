// The geometry code of a tin-apocalypse checkout (with its packages installed) against src/, on made-up numbers and on the
// real tiles Tin keeps for its road test. Run from this repo:  node docs/d1/compare.mjs ../tin-apocalypse [--write] [--time]
//   --write   keeps the answers of Tin as what test/geometry.test.ts expects
import {execFileSync} from 'node:child_process';
import {readdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {askMadeUpRoads, askMath, askPoints, askStreets, askSurfaces, askTile, getMaterialNumbers, load, loadHere, makeHere, Modules} from '../../test/geometry.mjs';
import {loadSkeletonPackage, recordSkeletons} from '../../test/skeletons.mjs';

const tin = path.resolve(process.argv[2] ?? '../tin-apocalypse'), root = path.resolve(import.meta.dirname, '../..');
const Elsewhere = {'earthworks/earthworksCutter': 'tile-processing/tile3d/builders/earthworksCutter', 'tile3d/arrays': 'tile-processing/utils'};
const inTin = p => `~/lib/${Elsewhere[p] ?? p.replace(/^tile3d\/typedArrays$/, 'tile-processing/typedArrays').replace(/^tile3d\//, 'tile-processing/tile3d/')}`;
const skeletons = await loadSkeletonPackage(tin), build = rings => skeletons.SkeletonBuilder.buildFromPolygon(rings);
const old = await load(inTin, {alias: {'~': path.join(tin, 'src')}, tsconfigRaw: {compilerOptions: {useDefineForClassFields: false}}}, {...Modules, mapmoor: 'mapmoor', ground: 'tile3d/groundMaterials', Town: 'tile3d/taiwan/TaiwanTownHandler'}, skeletons), here = await loadHere(build);
const Mapmoor = new Function(`${readFileSync(path.join(root, 'dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
const folder = path.join(tin, 'src/lib/tile-processing/tile3d/roadScan'), wanted = {}, rows = [];
let bad = 0;
old.mapmoor.setMapmoor(Mapmoor);
const numbers = getMaterialNumbers(here.ground.GroundMaterialNames), makeInTin = {line: (line, choices) => (old.ground.setGroundChoices(choices), new old.PolylineHandler.default(line)), surface: (map, scale) => new old.RoadSurface.default(map, scale),
	// the concrete under the houses comes first, its mask after those of the paving
	town: (map, x, y, lots, surface, shore) => ({
		handler: new old.Town.default(map, x, y, false, lots, surface.shape, () => surface.getKerbLines(), shore),
		isStreet: ({type, instanceType}, i, list) => i >= lots.length && !/^(house|shopSign)/.test(instanceType) && !(type === 'mask' && list[i + 1]?.type === 'instance')}),
	area: (shape, material) => ({builder: new old.ProjectedBuilder.default(shape), look: {textureId: numbers[material]}, fringe: material !== 'shore'})};

function compare(what, before, after) {
	const other = Object.keys(before).filter(k => before[k] !== after[k]);
	bad += other.length;
	rows.push(`${what}: ${other.length ? `NOT the same: ${other.join(', ')}` : `the same (${Object.keys(before).length} answers)`}${before.counts ? `, ${before.counts}` : ''}${before.junctions ? `, ${before.junctions}` : ''}`);
}

wanted.math = askMath(old);
compare('made-up numbers', wanted.math, askMath(here));
wanted.roads = askMadeUpRoads(old);
compare('made-up roads', wanted.roads, askMadeUpRoads(here));
wanted.points = askPoints(old);
compare('points and wires', wanted.points, askPoints(here));

for (const file of readdirSync(folder).filter(f => f.endsWith('.pbf')).sort()) {
	const [x, y] = file.match(/\d+/g).map(Number), data = new Uint8Array(readFileSync(path.join(folder, file)));
	const read = () => Mapmoor.createVectorTileReader(async () => data.slice().buffer).getCollection({x, y, zoom: 16});
	const map = await read(), before = askTile(old, map);
	compare(file, before, askTile(here, map));
	const streets = await askStreets(old, map, {x, y});
	compare(`${file}, streets`, streets, await askStreets(here, map, {x, y}));
	const surfaces = askSurfaces(old, map, {x, y}, makeInTin);
	compare(`${file}, surfaces`, surfaces, askSurfaces(here, map, {x, y}, makeHere(here)));
	if (file === '54735_28238.pbf') wanted.dividedRoads = surfaces;
	if (file === '54821_28082.pbf') {
		Object.assign(wanted, {tile: before, streets, surfaces});
		if (process.argv.includes('--write')) {
			const record = recordSkeletons(build);
			askTile(await loadHere(record.build), map);
			record.write('tile');
		}
	}
	if (!process.argv.includes('--time')) continue;
	const ms = {old: 0, here: 0};
	for (let i = 0; i < 5; i++) for (const [name, all] of i % 2 ? [['old', old], ['here', here]] : [['here', here], ['old', old]]) { const t = performance.now(); askTile(all, map); await askStreets(all, map, {x, y}); if (i > 0) ms[name] += performance.now() - t; }
	rows.push(`  4 times: tin ${ms.old.toFixed(0)} ms, here ${ms.here.toFixed(0)} ms`);
}
console.log(`tin ${execFileSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: tin, encoding: 'utf8'}).trim()}\n${rows.join('\n')}`);
if (process.argv.includes('--write')) writeFileSync(path.join(root, 'test/fixtures/geometry.json'), JSON.stringify(wanted, null, '\t') + '\n');
process.exit(bad ? 1 : 0);
