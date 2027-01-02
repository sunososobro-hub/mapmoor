import VectorFeatureCollection from '../features/VectorFeatureCollection.ts';
import Pbf from 'pbf';
import type {FeatureProvider} from '../types.ts';
import PBFTile from './pbf/PBFTile.ts';
import PBFTileDecoder, {TagTypes, TagTypesMap} from './pbf/PBFTileDecoder.ts';
import {VectorTile} from './pbf/VectorTile.ts';
import VectorTileHandler from '../handlers/VectorTileHandler.ts';
import VectorTilePolygonHandler from '../handlers/VectorTilePolygonHandler.ts';
import VectorTileLineStringHandler from '../handlers/VectorTileLineStringHandler.ts';
import VectorTilePointHandler from '../handlers/VectorTilePointHandler.ts';
import {VectorFeature} from '../features/VectorFeature.ts';
import {getCollectionFromVectorFeatures} from '../utils.ts';
import type {FetchVectorTile} from './fetchVectorTile.ts';
import {ExtraLayers, ExtraName} from '../extraLayers.ts';
import {createForestTypes} from '../../forestTypes.ts';
import {readKerbPaint} from '../../kerbPaint.ts';

import {Tile as proto} from './pbf/vector_tile.cjs';

export const PBFTagTypesMap: TagTypesMap = {
	"@ombb00": TagTypes.Double,
	"@ombb01": TagTypes.Double,
	"@ombb10": TagTypes.Double,
	"@ombb11": TagTypes.Double,
	"@ombb20": TagTypes.Double,
	"@ombb21": TagTypes.Double,
	"@ombb30": TagTypes.Double,
	"@ombb31": TagTypes.Double,
	"@poiX": TagTypes.Double,
	"@poiY": TagTypes.Double,
	"@poiR": TagTypes.Double,
	type: TagTypes.String,
	osmId: TagTypes.SInt,
	osmType: TagTypes.SInt,
	name: TagTypes.String,
	width: TagTypes.Double,
	height: TagTypes.Double,
	minHeight: TagTypes.Double,
	roofHeight: TagTypes.Double,
	buildingType: TagTypes.String,
	wallType: TagTypes.String,
	pathType: TagTypes.String,
	cyclewaySide: TagTypes.SInt,
	sidewalkSide: TagTypes.SInt,
	surface: TagTypes.String,
	harbourType: TagTypes.String,
	layer: TagTypes.SInt,
	"bridge:structure": TagTypes.String,
	step_count: TagTypes.SInt,
	tunnel: TagTypes.String,
	indoor: TagTypes.String,
	level: TagTypes.String,
	lanes: TagTypes.SInt,
	lanesForward: TagTypes.SInt,
	lanesBackward: TagTypes.SInt,
	oneway: TagTypes.Bool,
	levels: TagTypes.SInt,
	minLevel: TagTypes.SInt,
	roofLevels: TagTypes.SInt,
	roofShape: TagTypes.String,
	windows: TagTypes.Bool,
	defaultRoof: TagTypes.Bool,
	color: TagTypes.SInt,
	material: TagTypes.String,
	roofMaterial: TagTypes.String,
	roofColor: TagTypes.SInt,
	roofType: TagTypes.String,
	roofAngle: TagTypes.Double,
	roofOrientation: TagTypes.String,
	roofDirection: TagTypes.Double,
	laneMarkings: TagTypes.String,
	gauge: TagTypes.String,
	fenceType: TagTypes.String,
	leafType: TagTypes.String,
	genus: TagTypes.String,
	direction: TagTypes.Double,
	waterwayType: TagTypes.String,
	sport: TagTypes.String,
	hoops: TagTypes.SInt,
	railwayType: TagTypes.String,
	crop: TagTypes.String,
	country: TagTypes.String,
	wikidata: TagTypes.String,
	isPart: TagTypes.Bool,
	lampSupport: TagTypes.String,
	ref: TagTypes.String,
	sidewalk: TagTypes.String,
	"sidewalk:both": TagTypes.String,
	"sidewalk:left": TagTypes.String,
	"sidewalk:right": TagTypes.String,
	landuse: TagTypes.String,
	religion: TagTypes.String,
	tourism: TagTypes.String,
	"name:en": TagTypes.String,
	brand: TagTypes.String,
	"brand:en": TagTypes.String,
	operator: TagTypes.String,
	crossing: TagTypes.String,
	"crossing:markings": TagTypes.String,
	barrier: TagTypes.String
} as const;

/** Woods that are not in OpenStreetMap (docs/woods.md). Older tiles have no such layer */
const WoodFill = 'woodFill';
/** What kind of wood grows where (docs/forest-types.md). Older tiles have no such layer */
const WoodType = 'woodType';
/** Lines cities have painted along their roads (docs/kerb-paint.md). Older tiles have no such layer */
const KerbPaint = 'kerbPaint';

export default class PBFVectorFeatureProvider implements FeatureProvider<VectorFeatureCollection> {
	/**
	 * @param fetchTileData the bytes of a tile, null when there is none
	 * @param options.filledWoods also read the woods OpenStreetMap does not have, as forests with `isFilled`. Left out: as if they were not there
	 * @param options.forestTypes also say what kind of wood grows where, in `forestTypes` of the collection. Left out: as if nobody knew
	 * @param options.kerbPaint also read the red and yellow lines a city has mapped, into `kerbPaint` of the collection. Left out: as if nobody knew
	 * @param options.extras also read these layers, see `ExtraLayers`. Left out: as if they were not there, and no work
	 */
	public constructor(
		private readonly fetchTileData: FetchVectorTile,
		private readonly options: {filledWoods?: boolean; forestTypes?: boolean; kerbPaint?: boolean; extras?: ExtraName[]} = {}
	) {
	}

	public async getCollection(
		{
			x,
			y,
			zoom
		}: {
			x: number;
			y: number;
			zoom: number;
		}
	): Promise<VectorFeatureCollection> {
		const vectorTile = await this.fetchTile(x, y, zoom);
		// Not among the areas: what is no forest there is taken for open ground
		const forestTypes = vectorTile.layers.get(WoodType);

		const kerbPaint = vectorTile.layers.get(KerbPaint);

		vectorTile.layers.delete(WoodType);
		vectorTile.layers.delete(KerbPaint);

		const handlers = PBFVectorFeatureProvider.getVectorTileHandlers(vectorTile);
		const features = PBFVectorFeatureProvider.getFeaturesFromHandlers(handlers);
		const collection = getCollectionFromVectorFeatures(features);

		if (forestTypes) {
			collection.forestTypes = PBFVectorFeatureProvider.getForestTypes(forestTypes, 40075016.68 / (1 << zoom));
		}

		if (kerbPaint) {
			const shapes = kerbPaint.features.filter(({type}) => type !== VectorTile.FeatureType.Point)
				.map(({tags, geometry}) => ({type: String(tags.type), lines: <[number, number][][]>geometry}));

			collection.kerbPaint = readKerbPaint(shapes, 40075016.68 / (1 << zoom));
		}

		return collection;
	}

	/** Only the features whose `type` is one of these: much less work than the whole tile */
	public async getFeaturesOfTypes(x: number, y: number, zoom: number, types: string[]): Promise<VectorFeatureCollection> {
		const vectorTile = await this.fetchTile(x, y, zoom, types);
		const handlers = PBFVectorFeatureProvider.getVectorTileHandlers(vectorTile);

		return getCollectionFromVectorFeatures(PBFVectorFeatureProvider.getFeaturesFromHandlers(handlers));
	}

	private static getForestTypes({features}: VectorTile.Layer, size: number): Uint8Array | null {
		return createForestTypes(features.filter(({type}) => type === VectorTile.FeatureType.Polygon).map(({tags, geometry}) => ({
			kind: <string>tags.leafType,
			rings: (<VectorTile.PolygonGeometry>geometry).map(ring => ring.map(([east, south]): [number, number] => [east / size, south / size]))
		})));
	}

	private async fetchTile(x: number, y: number, zoom: number, types?: string[]): Promise<VectorTile.Tile> {
		const size = 40075016.68 / (1 << zoom);
		const data = await this.fetchTileData(x, y, zoom);

		if (!data) {
			throw new Error(`Failed to fetch tile: ${zoom}/${x}/${y}`);
		}

		const pbf = new Pbf(data);
		const obj = proto.read(pbf) as PBFTile;

		if (!this.options.forestTypes || types) {
			obj.layers = obj.layers.filter(({name}) => name !== WoodType);
		}

		if (!this.options.kerbPaint || types) {
			obj.layers = obj.layers.filter(({name}) => name !== KerbPaint);
		}

		const unasked = (<ExtraName[]>Object.keys(ExtraLayers))
			.filter(name => types ? !types.includes(ExtraLayers[name].type) : !this.options.extras?.includes(name))
			.map(name => <string>ExtraLayers[name].layer);

		obj.layers = obj.layers.filter(({name}) => !unasked.includes(name));

		if (!this.options.filledWoods) {
			obj.layers = obj.layers.filter(({name}) => name !== WoodFill);
		} else if (types?.includes('forest')) {
			types = [...types, WoodFill];
		}

		if (types) {
			for (const layer of obj.layers) {
				const key = layer.keys.indexOf('type');

				layer.features = layer.features.filter(({tags}) =>
					tags.some((tag, i) => i % 2 === 0 && tag === key && types.includes(layer.values[tags[i + 1]].string_value)));
			}
		}

		return PBFTileDecoder.decode(obj, PBFTagTypesMap, size);
	}

	private static getVectorTileHandlers(vectorTile: VectorTile.Tile): VectorTileHandler[] {
		const handlers: VectorTileHandler[] = [];

		for (const layer of vectorTile.layers.values()) {
			for (const feature of layer.features) {
				switch (feature.type) {
					case VectorTile.FeatureType.Polygon: {
						handlers.push(new VectorTilePolygonHandler(feature));
						break;
					}
					case VectorTile.FeatureType.LineString: {
						handlers.push(new VectorTileLineStringHandler(feature));
						break;
					}
					case VectorTile.FeatureType.Point: {
						handlers.push(new VectorTilePointHandler(feature));
						break;
					}
				}
			}
		}

		return handlers;
	}

	private static getFeaturesFromHandlers(handlers: VectorTileHandler[]): VectorFeature[] {
		const features: VectorFeature[] = [];

		for (const handler of handlers) {
			features.push(...handler.getFeatures());
		}

		return features;
	}
}
