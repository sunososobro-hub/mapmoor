// The layer kerbPaint as planetiler writes it, put onto a tile: a tile is its layers one after the other. For kerbPaint.test.ts and docs/kerb-paint/
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url), Pbf = require('pbf'), {Tile} = require('../src/vector/providers/pbf/vector_tile.cjs');
export const TileSize = 40075016.68 / 65536;
const Extent = 4096, zigzag = v => (v << 1) ^ (v >> 31);

/**
 * @param shapes {type, points}: lines, or one ring where the type is `paintArea`; points to the north and to the east of the south-west corner, in map units
 * @returns bytes to put behind those of a tile that is not packed
 */
export function kerbLayer(shapes) {
	const values = [...new Set(shapes.map(({type}) => type))];
	const features = shapes.map(({type, points}) => {
		const isArea = type === 'paintArea', own = isArea && points.length > 1 && String(points[0]) === String(points.at(-1)) ? points.slice(0, -1) : points;
		const geometry = []; let [px, py] = [0, 0];
		own.forEach(([north, east], i) => {
			const x = Math.round(east / TileSize * Extent), y = Math.round((1 - north / TileSize) * Extent);
			geometry.push(...i === 0 ? [9] : i === 1 ? [((own.length - 1) << 3) | 2] : [], zigzag(x - px), zigzag(y - py)); [px, py] = [x, y];
		});
		return {id: 0, type: isArea ? 3 : 2, tags: [0, values.indexOf(type)], geometry: isArea ? [...geometry, 15] : geometry};
	});
	const pbf = new Pbf();
	Tile.write({layers: [{version: 2, name: 'kerbPaint', features, keys: ['type'], values: values.map(string_value => ({string_value})), extent: Extent}]}, pbf);
	return pbf.finish();
}

export const withKerbs = (tile, shapes) => Buffer.concat([tile, kerbLayer(shapes)]);
