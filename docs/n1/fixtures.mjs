// Writes test/fixtures/neighbours/<x>_<y>.pbf: real tiles with only what a neighbour is asked for.   NODE_USE_ENV_PROXY=1 node docs/n1/fixtures.mjs
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import Pbf from 'pbf';
import {Tile} from '../../src/vector/providers/pbf/vector_tile.cjs';

const root = path.resolve(import.meta.dirname, '../..');
const Mapmoor = new Function(`${readFileSync(path.join(root, 'dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
const source = Mapmoor.createVectorTileSource({endpoint: 'https://map.jovenven.com', index: 'v/map.json'});
// Nine around the two of Green Island that share a stream; a stream in the hills of Wulai; a canal in Fengyuan; drains along a main road in Zhunan
// far from any house, with the tile north of it (#171); a stream in Wuling
const Measured = [[54771, 28131], [54771, 28130], [54881, 28531], [54882, 28531], [54894, 28100], [54849, 28189]];
const Tiles = [...[28530, 28531, 28532].flatMap(y => [54880, 54881, 54882, 54883].map(x => [x, y])), [54894, 28100], [54744, 28214],
	...[28129, 28130, 28131, 28132].flatMap(y => [54770, 54771, 54772].map(x => [x, y])), [54849, 28189]]
	.filter(([x, y]) => !process.env.ONLY || process.env.ONLY.split(' ').includes(`${x}_${y}`));
mkdirSync(path.join(root, 'test/fixtures/neighbours'), {recursive: true});

for (const [x, y] of Tiles) {
	const bytes = await source.fetchVectorTile(x, y, 16);
	if (!bytes) continue;   // open sea
	const tile = Tile.read(new Pbf(bytes));
	const layers = tile.layers.map(layer => {
		const keys = [], values = [];
		const features = layer.features.flatMap(({tags, ...feature}) => {
			const all = tags.flatMap((tag, i) => i % 2 ? [] : [[layer.keys[tag], layer.values[tags[i + 1]]]]);
			const type = all.find(([key]) => key === 'type')?.[1].string_value;
			if (!Mapmoor.getNeighbourTileTypes().includes(type)) return [];
			return [{...feature, tags: all.filter(([key]) => ['type', 'osmId', 'osmType', 'pathType', 'waterwayType', 'width', 'surface', 'harbourType'].includes(key)).flatMap(([key, value]) => {
				const text = JSON.stringify(value);
				if (!keys.includes(key)) keys.push(key);
				let at = values.findIndex(v => JSON.stringify(v) === text);
				if (at < 0) at = values.push(value) - 1;
				return [keys.indexOf(key), at];
			})}];
		});
		return {...layer, keys, values, features};
	}).filter(({features}) => features.length > 0);
	const pbf = new Pbf();
	Tile.write({layers}, pbf);
	const data = pbf.finish();
	writeFileSync(path.join(root, `test/fixtures/neighbours/${x}_${y}.pbf`), data);
	console.log(x, y, data.length);
}

// How high the land is at the corners `measureLand` can ask about, decimeters: row by row from the south west, 6 steps of 256 units out of the tile
const Size = 40075016.68 / 65536, Out = 6, Row = 16 + Out * 2 + 1;
const {fetchHeights} = Mapmoor.createHeightSource({url: 'https://map.jovenven.com/t/c13d807c2bd5b1368f86f063b8a59d9d109aabd8.pmtiles', fallback: async () => new Float32Array(512 * 512)});
const heights = Mapmoor.createHeightProvider(12, 13, {fetchHeights, keepsFullSize: true}), out = {};
heights.setFallbackState(false);
for (const [x, y] of Measured) {
	const wanted = Promise.all([-1, 1].flatMap(i => [-1, 1].map(j => heights.heightLoader.getOrLoadTile(x + i >> 4, y + j >> 4, 12, 'fixtures'))));
	const timer = setInterval(() => heights.update(), 5);
	await wanted; clearInterval(timer);
	out[`${x}_${y}`] = Array.from({length: Row * Row}, (_, i) =>
		Math.round(heights.getLandHeight(Size * (32768 - y - 1 + (Math.floor(i / Row) - Out) / 16), Size * (x - 32768 + (i % Row - Out) / 16), false) * 10));
}
writeFileSync(path.join(root, 'test/fixtures/neighbours/heights.json'), `{\n${Object.entries(out).map(([key, list]) => `"${key}": [${list}]`).join(',\n')}\n}\n`);
