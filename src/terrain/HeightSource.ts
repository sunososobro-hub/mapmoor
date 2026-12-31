import {PMTiles} from 'pmtiles';
import KeptSource from '../vector/providers/KeptSource.ts';

// Heights from a pmtiles file as tools/dem/build.py cuts it. Where it has nothing (sea, small islands, the rest of the
// world) another source fills in.
const Size = 512;
const Offset = 500;
const Steps = 4;

/** Heights of a tile, 512 x 512 in meters */
export type FetchHeights = (x: number, y: number, zoom: number) => Promise<Float32Array>;

export type GetTile = (zoom: number, x: number, y: number) => Promise<ArrayBuffer | null>;

export interface HeightSourceOptions {
	url: string;
	fallback: FetchHeights;
	addOwn?: (heights: Float32Array, x: number, y: number, zoom: number) => Float32Array | Promise<Float32Array>;
	cacheName?: string;
	timeoutMs?: number;
}

/** Tiles of a file whose pieces stay in the browser. Opened by the first one asked for */
export function openTiles(url: string, cacheName: string | undefined, timeoutMs: number = 15000): GetTile {
	let archive: PMTiles = null;

	return async (zoom, x, y) => {
		archive ??= new PMTiles(new KeptSource(url, cacheName));

		let timer: ReturnType<typeof setTimeout>;
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error('Timeout')), timeoutMs);
		});
		const tile = await Promise.race([archive.getZxy(zoom, x, y), timeout]).finally(() => clearTimeout(timer));

		return tile?.data ?? null;
	};
}

/** Meters; NaN where the file has nothing */
export function decodeHeightTile(data: ArrayBuffer): Float32Array {
	const rows = new Uint16Array(data);
	const heights = new Float32Array(Size * Size);

	for (let row = 0; row < Size; row++) {
		let value = 0;

		for (let i = row * Size; i < (row + 1) * Size; i++) {
			value = (value + rows[i]) & 0xffff;
			heights[i] = value === 0 ? NaN : value / Steps - Offset;
		}
	}

	return heights;
}

export default function createHeightSource({url, fallback, addOwn, cacheName, timeoutMs}: HeightSourceOptions): {fetchHeights: FetchHeights} {
	const getTile = openTiles(url, cacheName, timeoutMs);
	const fetchLand: FetchHeights = async (x, y, zoom) => {
		const own = await getTile(zoom, x, y).then(tile => tile && decodeHeightTile(tile)).catch((error): Float32Array => {
			console.warn('Our own heights are not available, using the fallback', error);
			return null;
		});

		if (own && !own.some(Number.isNaN)) {
			return own;
		}

		const other = await fallback(x, y, zoom);

		return own ? own.map((height, i) => Number.isNaN(height) ? other[i] : height) : other;
	};

	return {
		fetchHeights: async (x, y, zoom) => {
			const land = await fetchLand(x, y, zoom);

			return addOwn ? addOwn(land, x, y, zoom) : land;
		}
	};
}
