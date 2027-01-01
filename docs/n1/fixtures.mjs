// Writes test/fixtures/neighbours/<x>_<y>.pbf: real tiles with only what a neighbour is asked for.   NODE_USE_ENV_PROXY=1 node docs/n1/fixtures.mjs
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import Pbf from 'pbf';
import {Tile} from '../../src/vector/providers/pbf/vector_tile.cjs';

const root = path.resolve(import.meta.dirname, '../..');
const Mapmoor = new Function(`${readFileSync(path.join(root, 'dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
const source = Mapmoor.createVectorTileSource({endpoint: 'https://map.jovenven.com', index: 'v/map.json'});
// Nine around the two of Green Island that share a stream; a stream in the hills of Wulai; a canal in Fengyuan
const Tiles = [...[28530, 28531, 28532].flatMap(y => [54880, 54881, 54882, 54883].map(x => [x, y])), [54894, 28100], [54744, 28214]];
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
