import type {FetchHeights} from './HeightSource.ts';

// Tiles in the Terrarium format, as the open Terrain Tiles have it (sources: https://github.com/tilezen/joerd/blob/master/docs/attribution.md)

export interface TerrariumOptions {
	/** Address up to the zoom: `<endpoint>/<zoom>/<x>/<y>.png` */
	endpoint: string;
	/** A quarter of a tile did not come and stays at 0 */
	onError?: (error: Error) => void;
	timeoutMs?: number;
	/** Waits before trying again */
	retryDelaysMs?: readonly number[];
}

/** Meters from the RGBA pixels of a tile. The sea floor is in the data too; the sea is drawn at 0 */
export function decodeTerrarium(pixels: Uint8ClampedArray): Float32Array {
	const heights = new Float32Array(pixels.length / 4);

	for (let i = 0; i < heights.length; i++) {
		const height = pixels[i * 4] * 256 + pixels[i * 4 + 1] + pixels[i * 4 + 2] / 256 - 32768;
		heights[i] = Math.max(0, height);
	}

	return heights;
}

export default function createTerrariumSource(
	// A request that never answers would hold one of the loader's places for good, and no ground comes after it
	{endpoint, onError, timeoutMs = 15000, retryDelaysMs = [500, 2000]}: TerrariumOptions
): {fetchHeights: FetchHeights} {
	async function load(x: number, y: number, zoom: number): Promise<Float32Array> {
		const url = `${endpoint}/${zoom}/${x}/${y}.png`;
		const abort = new AbortController();
		const timer = setTimeout(() => abort.abort(), timeoutMs);
		let blob: Blob;

		try {
			const response = await fetch(url, {signal: abort.signal});

			if (response.status !== 200) {
				throw new Error(`HTTP ${response.status}: ${url}`);
			}

			blob = await response.blob();
		} finally {
			clearTimeout(timer);
		}

		const image = await createImageBitmap(blob, {colorSpaceConversion: 'none'});
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 256;

		const context = canvas.getContext('2d', {willReadFrequently: true});
		context.drawImage(image, 0, 0);
		image.close();

		return decodeTerrarium(context.getImageData(0, 0, 256, 256).data);
	}

	async function loadWithRetry(x: number, y: number, zoom: number): Promise<Float32Array> {
		for (const delay of retryDelaysMs) {
			try {
				return await load(x, y, zoom);
			} catch (error) {
				console.warn(error);
				await new Promise(resolve => setTimeout(resolve, delay));
			}
		}

		return load(x, y, zoom);
	}

	return {
		fetchHeights: async (x, y, zoom) => {
			const size = 512;
			const output = new Float32Array(size * size);

			await Promise.all([[0, 0], [0, 1], [1, 0], [1, 1]].map(async ([dx, dy]) => {
				try {
					const heights = await loadWithRetry(x * 2 + dx, y * 2 + dy, zoom + 1);

					for (let row = 0; row < 256; row++) {
						output.set(heights.subarray(row * 256, (row + 1) * 256), size * (dy * 256 + row) + dx * 256);
					}
				} catch (error) {
					console.error(error);
					onError?.(error);
				}
			}));

			return output;
		}
	};
}
