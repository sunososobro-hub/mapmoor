// Without `motorways` in the rules the bridges are to the last bit what an earlier build makes of them (#169), and with them but without `follow`
// so are the smooth decks (#201), on the live map:
//   NODE_USE_ENV_PROXY=1 node docs/motorways/same.mjs <dist/mapmoor.js of then> [lat,lon ...]
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {api, getGrounds, getTiles, Rules, Size} from './data.mjs';

const Places = process.argv.length > 3 ? process.argv.slice(3).map(a => a.split(',').map(Number)) : [
	[25.0748, 121.5264], [25.0335, 121.2916], [24.9583, 121.3243], [25.0665, 121.6485], [22.6655, 120.3235], [24.9365, 121.5360], [22.9550, 120.2550]
];
const Foot = {clearance: 0.5, overWater: 1.5, overRoad: 4.6, perLayer: 0, slope: 0.1, steepest: 0.35, minLength: 8, minWidth: 2.5, step: 4};
const Numbers = {asphalt_road: 15, asphalt_unmarked_road: 16, concrete_road: 17, concrete_unmarked_road: 18};
const then = new Function(`${readFileSync(process.argv[2], 'utf8')}\nreturn Mapmoor;`)();
let bad = 0;

for (const [lat, lon] of Places) {
	const tiles = await getTiles(lat, lon, 2), ground = await getGrounds(lat, lon), {scale} = tiles[0], count = {};
	const [before, now] = [then, api].map(code => {
		const hash = createHash('sha256'), add = v => hash.update(ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : JSON.stringify(v, (_, n) => Object.is(n, -0) ? '-0' : n) ?? 'none');
		const own = tiles.map(({x, z, map, scale}) => {
			const roads = code.getRoadBridges({map, size: Size, scale, rules: Rules, materialNumbers: Numbers}), paths = code.getFootbridges({map, size: Size, scale, rules: Foot});
			for (const one of [roads, paths]) { add(one.pieces); add(map.polylines.map(one.isRaised)); add(map.areas.map(one.isOutline)); }
			add(roads.toGround(map.polylines).map(l => l.nodes.map(n => [n.x, n.y])));
			add(Array.from({length: 2500}, (_, i) => roads.isBelow({x: (i % 50 + 0.5) * Size / 50, y: (Math.floor(i / 50) + 0.5) * Size / 50})));
			return {x, z, pieces: new Float32Array([...roads.pieces, ...paths.pieces])};
		});
		const options = {tiles: own, getGround: ground, scale}, decks = code.buildBridgeDecks({...options, rules: Rules}), foot = code.buildBridgeDecks({...options, rules: Foot, foot: Foot}), all = [...decks, ...foot];
		const index = code.createDeckIndex({segments: all, scale});
		add(all); add(code.getHungDecks(foot, 0.3 * scale));
		for (const s of all) {
			add([1, -1].map(side => [code.getDeckEdge(s, side), code.getDeckWalk(s, side), code.getParapetSpans(index, s, side, scale)]));
			for (const k of [0, 0.4, 0.9, 1.3]) { const [x, z] = [s.ax + (s.bx - s.ax) * k - (s.bz - s.az) * k, s.az + (s.bz - s.az) * k + (s.bx - s.ax) * k]; add([index.getHeights(x, z), index.getAlong(x, z, k), index.getNearest(x, z, 9), index.isCovered(x, z, s, 0.3, s.ay, 3)]); }
		}
		const smooth = {...Rules, motorways: {}}, pieces = tiles.map(({x, z, map, scale}) => ({x, z, pieces: code.getRoadBridges({map, size: Size, scale, rules: smooth, materialNumbers: Numbers}).pieces}));
		add(code.buildBridgeDecks({tiles: pieces, getGround: ground, scale, rules: smooth}));
		Object.assign(count, {decks: decks.length, foot: foot.length});
		return hash.digest('hex');
	});
	bad += before === now ? 0 : 1;
	console.log(`${lat},${lon}: ${count.decks} stretches of road, ${count.foot} of paths: ${before === now ? 'the same' : 'NOT the same'}`);
}
process.exit(bad ? 1 : 0);
