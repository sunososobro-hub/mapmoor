import {getCornerWeights} from '../earthworks/grid.ts';
import {openTiles} from './HeightSource.ts';
import type {GetTile} from './HeightSource.ts';

// A piece of land that is not on the map of the world: put into the sea, or over what is there. It has a file of heights
// (and one of map tiles) of its own; where it lies and how large it is comes from the caller. Meters, the sea at 0

const World = 40075016.68;
const Rad = Math.PI / 180;
const Size = 512;
const Offset = 100;
const Steps = 50;
/** One pixel is a corner of the squares of 9.6 m, `LevelSquares[2]` of earthworks/grid: four in a cell of 38 m */
const FineZoom = 13;
const FineSquare = World / 2 ** FineZoom / Size;
const HalfWorld = 2 ** FineZoom * Size / 2;

type Place = {x: number; z: number};

export interface ExtraLandOptions {
	origin: {lat: number; lon: number; x?: number; z?: number};
	box: {x0: number; x1: number; z0: number; z1: number};
	heightUrl?: string;
	getHeightTile?: GetTile;
	mapFile?: string;
	leastMapZoom?: number;
	cacheName?: string;
	timeoutMs?: number;
}

/** The values as they are in the file: 0 where it has nothing */
function unpack(tile: ArrayBuffer): Uint16Array {
	const values = new Uint16Array(tile.slice(0));

	for (let i = 0; i < values.length; i++) {
		if (i % Size !== 0) {
			values[i] += values[i - 1];
		}
	}

	return values;
}

const getKey = (x: number, y: number): number => y * 2 ** FineZoom + x;

export default class ExtraLand {
	/** Mercator meters in a meter, taken as the same all over the land */
	public readonly scale: number;
	private readonly origin: {x: number; z: number};
	private readonly middle: Place;
	private readonly northWest: Place;
	private readonly southEast: Place;
	private readonly getTile: GetTile;
	private readonly mapFile: string | null;
	private readonly leastMapZoom: number;
	private tiles: Map<number, Uint16Array> = null;
	private loading: Promise<void> = null;

	public constructor({origin, box, heightUrl, getHeightTile, mapFile = null, leastMapZoom = 13, cacheName, timeoutMs}: ExtraLandOptions) {
		if (!heightUrl && !getHeightTile) {
			throw new Error('mapmoor: extra land needs heightUrl or getHeightTile');
		}

		this.scale = 1 / Math.cos(origin.lat * Rad);
		this.origin = {x: origin.x ?? 0, z: origin.z ?? 0};
		this.middle = {x: Math.asinh(Math.tan(origin.lat * Rad)) / Math.PI * World / 2, z: origin.lon / 360 * World};
		this.northWest = this.toMap(box.x0, box.z0);
		this.southEast = this.toMap(box.x1, box.z1);
		this.getTile = getHeightTile ?? openTiles(heightUrl, cacheName, timeoutMs);
		this.mapFile = mapFile;
		this.leastMapZoom = leastMapZoom;
	}

	public toMap(x: number, z: number): Place {
		return {x: this.middle.x - (z - this.origin.z) * this.scale, z: this.middle.z + (x - this.origin.x) * this.scale};
	}

	public toOwn(x: number, z: number): Place {
		return {x: (z - this.middle.z) / this.scale + this.origin.x, z: (this.middle.x - x) / this.scale + this.origin.z};
	}

	public toDegrees(x: number, z: number): {lat: number; lon: number} {
		const at = this.toMap(x, z);

		return {lat: Math.atan(Math.sinh(at.x / World * Math.PI * 2)) / Rad, lon: at.z / World * 360};
	}

	public isOnTile(x: number, y: number, zoom: number): boolean {
		const size = World / 2 ** zoom;
		const [west, north] = [x * size - World / 2, World / 2 - y * size];

		return west + size > this.northWest.z && west < this.southEast.z && north > this.southEast.x && north - size < this.northWest.x;
	}

	public hasMap(x: number, y: number, zoom: number): boolean {
		return zoom >= this.leastMapZoom && this.isOnTile(x, y, zoom);
	}

	public getMapFile(x: number, y: number, zoom: number): string | null {
		return this.hasMap(x, y, zoom) ? this.mapFile : null;
	}

	public async addTo(heights: Float32Array, x: number, y: number, zoom: number): Promise<Float32Array> {
		if (!this.isOnTile(x, y, zoom)) {
			return heights;
		}

		try {
			const tile = await this.getTile(zoom, x, y);

			if (!tile) {
				return heights;
			}

			const values = unpack(tile);

			return heights.map((height, i) => values[i] === 0 ? height : values[i] / Steps - Offset);
		} catch (e) {
			console.warn('The heights of the extra land are not available', e);
			return heights;
		}
	}

	/** Asked again by the next one who needs it when it did not come */
	public loadFine(): Promise<void> {
		this.loading ??= this.loadTiles().then(tiles => {
			this.tiles = tiles;
		}).catch(e => {
			console.warn('The fine heights of the extra land are not available', e);
			this.loading = null;
		});

		return this.loading;
	}

	private async loadTiles(): Promise<Map<number, Uint16Array>> {
		const tiles: Map<number, Uint16Array> = new Map();
		const toTile = ({x, z}: Place): [number, number] => [Math.floor((z / FineSquare + HalfWorld) / Size), Math.floor((HalfWorld - x / FineSquare) / Size)];
		const [[west, north], [east, south]] = [toTile(this.northWest), toTile(this.southEast)];
		const wanted: Promise<void>[] = [];

		for (let x = west; x <= east; x++) {
			for (let y = north; y <= south; y++) {
				if (this.isOnTile(x, y, FineZoom)) {
					wanted.push(this.getTile(FineZoom, x, y).then(tile => {
						if (tile) {
							tiles.set(getKey(x, y), unpack(tile));
						}
					}));
				}
			}
		}

		await Promise.all(wanted);

		return tiles;
	}

	public getFloor(x: number, z: number): number | null {
		return this.interpolate(x, z, -Infinity);
	}

	/** Of the ground as it is drawn, which goes on at 0 under the sea */
	public getLand(x: number, z: number): number | null {
		return this.interpolate(x, z, 0);
	}

	/** NaN off the land and the sea around it */
	private getCorner(cornerX: number, cornerZ: number): number {
		const [column, row] = [cornerZ + HalfWorld, HalfWorld - cornerX - 1];
		const value = this.tiles.get(getKey(column >> 9, row >> 9))?.[(row & 511) * Size + (column & 511)];

		return value ? value / Steps - Offset : NaN;
	}

	private interpolate(x: number, z: number, least: number): number | null {
		if (!this.tiles) {
			return null;
		}

		const [atX, atZ] = [x / FineSquare, z / FineSquare];
		const [cornerX, cornerZ] = [Math.floor(atX), Math.floor(atZ)];
		const height = getCornerWeights(cornerX, cornerZ, atX - cornerX, atZ - cornerZ).reduce((sum, weight, i) =>
			weight === 0 ? sum : sum + weight * Math.max(least, this.getCorner(cornerX + (i & 1), cornerZ + (i >> 1))), 0);

		return Number.isNaN(height) ? null : height;
	}
}
