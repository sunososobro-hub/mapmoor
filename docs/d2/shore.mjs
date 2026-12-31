// The answers of test/shore.test.ts from the code as it was in tin-apocalypse before it moved here (28f85104; a5050e0b for ditches and the armour
// of breakwaters). Both repos need `npm ci`:
//   node docs/d2/shore.mjs ../tin-apocalypse [--write]
import {readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {build} from 'esbuild';
import {Numbers, Places, run} from '../../test/shoreCases.mjs';

const root = path.resolve(import.meta.dirname, '../..'), args = process.argv.slice(2), tin = path.resolve(args.find(a => !a.startsWith('--')) ?? '../tin-apocalypse');
const Mapmoor = new Function(`${readFileSync(path.join(root, 'dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)(), T = '~/lib/tile-processing/tile3d';
const {outputFiles} = await build({
	stdin: {contents: `export * from '${T}/coastSource'; export {default as getCoast} from '${T}/coastSource'; export {default as layQuays} from '${T}/quays'; export {default as WaterFlow} from '${T}/flow';
		export {default as ShoreHandler} from '${T}/handlers/ShoreHandler'; export {default as getQuayWalls} from '${T}/quayWalls'; export {default as getQuayFittings} from '${T}/quayFittings';
		export * from '${T}/seaSurface'; export {default as levelSea} from '${T}/seaSurface'; export * from '${T}/waterMap'; export {default as getWaterMap} from '${T}/waterMap';
		export {useEarthworks} from '${T}/builders/earthworksCutter'; export {default as stackArmour} from '${T}/breakwaterArmour'; export {default as stampArmour} from '${T}/armourMap'; export {default as DitchHandler, isDitchGround} from '${T}/handlers/DitchHandler';
		export {setMapmoor} from '~/lib/mapmoor'; export {ProjectedTextures} from '${T}/textures';`, resolveDir: tin, loader: 'ts'},
	bundle: true, write: false, format: 'iife', globalName: 'Tin', platform: 'node', alias: {'~': path.join(tin, 'src')}, logLevel: 'error',
	tsconfigRaw: {compilerOptions: {useDefineForClassFields: false}}, define: {'process.env.NODE_ENV': '"production"'}
});
const Tin = new Function(`${outputFiles[0].text}\nreturn Tin;`)(), Size = 611.4962158203125;
Tin.setMapmoor(Mapmoor);
if (Object.entries({water: 'Water', shore: 'Shore', concrete: 'Concrete'}).some(([ours, theirs]) => Numbers[ours] !== Tin.ProjectedTextures[theirs])) throw new Error('the numbers are not those of Tin');

const toCorner = ({x, y, z}) => ({x, y, z}), toPlain = f => f && ({...f, boundingBox: f.boundingBox.isEmpty ? null : {min: toCorner(f.boundingBox.min), max: toCorner(f.boundingBox.max)}});
const theirs = {
	...Mapmoor, getShoreOnTile: Tin.getShoreOnTile, moveShore: Tin.moveShore, readWaterMap: Tin.readWaterMap, readWallWater: Tin.readWallWater,
	layQuays: ({scale, map}) => Tin.layQuays(map, scale),
	createTileCoast: ({own, around, getNatural, scale, map}) => Tin.getCoast(map, own, around, getNatural, scale),
	createWaterFlow: ({own, loadAround, getHeights, scale}) => Tin.WaterFlow.create(own, loadAround, getHeights, Size, scale),
	useEarthworks: Tin.useEarthworks,
	createShoreGround: ({flow = null, scale, map}) => {
		const handler = new Tin.ShoreHandler(map, flow);
		handler.setMercatorScale(scale);
		return {getFeatures: () => handler.getFeatures().map(toPlain)};
	},
	createDitches: ({lines, flow = null, scale}) => {
		const handler = new Tin.DitchHandler(lines, flow);
		handler.setMercatorScale(scale);
		return {getFeatures: () => handler.getFeatures().map(toPlain)};
	},
	isDitchGround: ({ground}) => Tin.isDitchGround(ground), getBarrierTypes: () => Tin.BarrierTypes, stackArmour: Tin.stackArmour, stampArmour: Tin.stampArmour,
	getQuayWalls: ({coast, roads, scale}) => toPlain(Tin.getQuayWalls(coast, Size, scale, roads)),
	getQuayFittings: ({coast, getHeights, isClear, scale}) => Tin.getQuayFittings(coast, Size, scale, getHeights, isClear),
	levelSea: ({projected, coast}) => Tin.levelSea(projected, coast), extendSeaToWalls: ({projected, coast}) => Tin.reachWalls(projected, coast),
	getWaterMap: ({projected, isBelowWall}) => Tin.getWaterMap(projected, isBelowWall)
};

const answers = {};
let bad = 0;
for (const place of Object.keys(Places)) {
	const [before, after] = [await run(theirs, place), await run(Mapmoor, place)];
	answers[place] = before;
	for (const step of Object.keys(before)) {
		bad += before[step] !== after[step];
		console.log(`${place}, ${step}: ${before[step] === after[step] ? 'the same' : `NOT the same: ${after[step]}`} ${before[step]}`);
	}
}
if (args.includes('--write')) writeFileSync(path.join(root, 'test/fixtures/shore.json'), `${JSON.stringify(answers, null, 1)}\n`);
process.exit(bad ? 1 : 0);
