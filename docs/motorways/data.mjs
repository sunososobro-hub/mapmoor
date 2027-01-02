// The live map around a place, as the game has it: tiles, ground and what this library makes of the motorways in them (mapmoor#169)
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

export const Size = 40075016.68 / 65536, Half = 20037508.34;
export const api = new Function(`${readFileSync(new URL('../../dist/mapmoor.js', import.meta.url), 'utf8')}\nreturn Mapmoor;`)();
/** As in the game: `bridges` of its config.json */
export const Rules = {clearance: 5, perLayer: 4, slope: 0.06, minLength: 40};
const Numbers = {asphalt_road: 15, asphalt_unmarked_road: 16, concrete_road: 17, concrete_unmarked_road: 18};
const Cache = path.join(tmpdir(), 'mapmoor-motorways');
mkdirSync(Cache, {recursive: true});

const source = api.createVectorTileSource({endpoint: 'https://map.jovenven.com', index: 'v/map.json'});
const elevation = api.createHeightSource({
	url: 'https://map.jovenven.com/t/c13d807c2bd5b1368f86f063b8a59d9d109aabd8.pmtiles', fallback: async () => new Float32Array(512 * 512)
});
async function keep(name, get) {
	const file = path.join(Cache, name);
	if (!existsSync(file)) writeFileSync(file, new Uint8Array(await get() ?? 0));
	return new Uint8Array(readFileSync(file)).buffer;
}
export const toMap = (lat, lon) => ({x: Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI * Half, z: lon / 180 * Half});

/** Tiles in a square, `reach` of them to each side */
export async function getTiles(lat, lon, reach) {
	const {x, z} = toMap(lat, lon), mx = Math.floor((z + Half) / Size), my = Math.floor((Half - x) / Size), jobs = [];
	for (let tx = mx - reach; tx <= mx + reach; tx++) for (let ty = my - reach; ty <= my + reach; ty++) jobs.push((async () => {
		const reader = api.createVectorTileReader(async (...at) => { const data = await keep(`${at[0]}_${at[1]}.pbf`, () => source.fetchVectorTile(...at)); return data.byteLength ? data : null; });
		const map = await reader.getCollection({x: tx, y: ty, zoom: 16}), lines = [...map.polylines, ...map.bridges ?? [], ...map.areas.flatMap(({rings}) => rings)];
		for (const node of new Set([...map.nodes, ...lines.flatMap(({nodes}) => nodes)])) [node.x, node.y] = [Size - node.y, node.x];
		return {x: Half - (ty + 1) * Size, z: tx * Size - Half, scale: Math.cosh(Math.PI * (1 - 2 * (ty + 0.5) / 65536)), map};
	})());
	return Promise.all(jobs);
}

/** The ground without what the roads change about it */
export async function getGrounds(lat, lon) {
	const size = Size * 16, {x, z} = toMap(lat, lon), tx = Math.floor((z + Half) / size), ty = Math.floor((Half - x) / size), jobs = [];
	const provider = api.createHeightProvider(12, 13, {keepsFullSize: true, fetchHeights: async (...at) => new Float32Array(await keep(`h_${at.join('_')}.bin`, async () => {
		const heights = await elevation.fetchHeights(...at);
		return heights.buffer.slice(heights.byteOffset, heights.byteOffset + heights.byteLength);
	}))});
	provider.setFallbackState(false);
	for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) jobs.push(provider.heightLoader.getOrLoadTile(tx + i, ty + j, 12, provider));
	let isDone = false;
	const all = Promise.all(jobs).then(() => { isDone = true; });
	while (!isDone) { provider.update(); await new Promise(next => setTimeout(next, 5)); }
	await all;
	return (px, pz) => provider.getHeightGlobalInterpolated(px, pz, true);
}

/** Decks as they were, smooth ones by these rules, and the edges */
export function make(tiles, getGround, deckRules = {}) {
	const {scale} = tiles[0], smooth = {...Rules, motorways: deckRules};
	const pick = rules => tiles.map(({x, z, scale, map}) => ({x, z, found: api.getRoadBridges({map, size: Size, scale, rules, materialNumbers: Numbers}), map, scale}));
	const build = (list, rules) => api.buildBridgeDecks({tiles: list.map(({x, z, found}) => ({x, z, pieces: found.pieces})), getGround, rules, scale, isLoaded: () => false});
	const [usual, other] = [pick(Rules), pick(smooth)], [before, after] = [build(usual, Rules), build(other, smooth)];
	const motorways = other.map(({x, z, found, map, scale}) => ({x, z, pieces: api.getMotorways({map, size: Size, scale, isRaised: found.isRaised}).pieces}));
	return {before, after, motorways, edges: api.getMotorwayEdges({tiles: motorways, getGround, decks: after, scale})};
}
