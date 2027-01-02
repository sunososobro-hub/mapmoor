// A tile of zoom 16 with its crossings, from a folder of x_y.pbf, turned as roads.d.ts wants it
import {readFileSync} from 'node:fs';

const Size = 611.4962158203125;
/** Mercator meters to a meter */
const getScale = y => Math.cosh(Math.PI * (1 - 2 * (y + 0.5) / 65536));

export async function toMap(api, data, x, y) {
	const map = await api.createVectorTileReader(async () => data.slice().buffer, {extras: ['crossings']}).getCollection({x, y, zoom: 16});
	for (const node of [...map.nodes, ...map.polylines.flatMap(p => p.nodes), ...map.areas.flatMap(a => a.rings.flatMap(r => r.nodes)), ...map.crossings ?? []]) [node.x, node.y] = [Size - node.y, node.x];
	return {map, scale: getScale(y), size: Size / getScale(y)};
}

export const readTile = (api, folder, name) => toMap(api, new Uint8Array(readFileSync(`${folder}/${name}.pbf`)), ...name.split('_').map(Number));
