import {PMTiles} from 'pmtiles';
import KeptSource from './KeptSource.ts';

const DefaultTimeout = 15000;
const DefaultRetryDelay = 30000;

export interface OwnMapInfo {
	file: string;
	area: string;
	timestamp: string;
}

/** Where the game's map tiles are. All names come from the caller */
export interface VectorTileSourceOptions {
	/** Base address of the files */
	endpoint: string;
	/** Path under endpoint of the JSON that names the current file (`{file, area, timestamp}`) */
	index?: string;
	/** A tile that lives in its own small file: that file's path under endpoint, else null */
	smallMapFile?: (x: number, y: number, zoom: number) => string | null;
	/** Name of the browser store that keeps downloaded pieces */
	cacheName?: string;
	timeoutMs?: number;
	/** How long the map is left alone after an error */
	retryDelayMs?: number;
}

export type FetchVectorTile = (x: number, y: number, zoom: number) => Promise<ArrayBuffer | null>;

export interface VectorTileSource {
	fetchVectorTile: FetchVectorTile;
	getOwnMapInfo(): Promise<OwnMapInfo | null>;
}

interface OwnMap {
	info: OwnMapInfo;
	archive: PMTiles;
}

class TimeoutError extends Error {}

export default function createVectorTileSource({
	endpoint, index = 'v/map.json', smallMapFile, cacheName, timeoutMs = DefaultTimeout, retryDelayMs = DefaultRetryDelay
}: VectorTileSourceOptions): VectorTileSource {
	let ownMap: Promise<OwnMap> = null;
	let retryAt: number = 0;

	function withTimeout<T>(promise: Promise<T>): Promise<T> {
		let timer: ReturnType<typeof setTimeout>;
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new TimeoutError('Timeout')), timeoutMs);
		});

		return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
	}

	async function openOwnMap(): Promise<OwnMap> {
		const response = await fetch(`${endpoint}/${index}`);

		if (!response.ok) {
			throw new Error(`Status: ${response.status}`);
		}

		const info: OwnMapInfo = await response.json();

		return {info, archive: new PMTiles(new KeptSource(`${endpoint}/${info.file}`, cacheName))};
	}

	async function getOwnMap(): Promise<OwnMap> {
		ownMap ??= openOwnMap();

		return ownMap;
	}

	/** Runs a request to our own map. Null when it can't be reached; after an error it is left alone for a while, so tiles don't all wait for it */
	async function askOwnMap<T>(request: (map: OwnMap) => T | Promise<T>): Promise<T> {
		if (Date.now() < retryAt) {
			return null;
		}

		try {
			return await withTimeout(getOwnMap().then(request));
		} catch (e) {
			console.warn('Our own map is not available', e);

			// A slow device also runs into the timeout while it is busy building tiles, that says nothing about the server
			if (!(e instanceof TimeoutError)) {
				ownMap = null;
				retryAt = Date.now() + retryDelayMs;
			}

			return null;
		}
	}

	async function getOwnMapInfo(): Promise<OwnMapInfo> {
		return askOwnMap(({info}) => info);
	}

	const smallMaps: Map<string, PMTiles> = new Map();

	/** Their own files and their own errors: a failure there must not leave Taiwan alone for a while */
	async function askSmallMap(file: string, x: number, y: number, zoom: number): Promise<ArrayBuffer> {
		if (!smallMaps.has(file)) {
			smallMaps.set(file, new PMTiles(new KeptSource(`${endpoint}/${file}`, cacheName)));
		}

		try {
			const own = await withTimeout(smallMaps.get(file).getZxy(zoom, x, y));

			return own ? own.data : null;
		} catch (e) {
			console.warn(`The small map ${file} is not available`, e);
			return null;
		}
	}

	/** Null when there is no such tile or it can't be reached */
	async function fetchVectorTile(x: number, y: number, zoom: number): Promise<ArrayBuffer | null> {
		const file = smallMapFile?.(x, y, zoom);

		if (file) {
			return askSmallMap(file, x, y, zoom);
		}

		const own = await askOwnMap(({archive}) => archive.getZxy(zoom, x, y));

		return own ? own.data : null;
	}

	return {fetchVectorTile, getOwnMapInfo};
}
