// Reading map tiles and OpenStreetMap tags into feature descriptions. Moved from tin-apocalypse (streets.gl, see NOTICE).
// Plain JavaScript on purpose: its types are vector.d.ts, and the code behind it is checked by vector/tsconfig.json.
import PBF from './vector/providers/PBFVectorFeatureProvider.ts';
import Overpass from './vector/providers/OverpassVectorFeatureProvider.ts';
import Mapbox from './vector/providers/MapboxVectorFeatureProvider.ts';
import KeptSource from './vector/providers/KeptSource.ts';
import Decoder from './vector/providers/pbf/PBFTileDecoder.ts';
import Geometry from './vector/providers/pbf/PBFGeometryParser.ts';
import {Tile} from './vector/providers/pbf/vector_tile.cjs';
import AreaQualifiers from './vector/qualifiers/factories/vector-tile/VectorTileAreaQualifierFactory.ts';
import Pbf from 'pbf';

export {default as createVectorTileSource} from './vector/providers/fetchVectorTile.ts';
export {default as getBuildingParams} from './vector/qualifiers/factories/vector-tile/helpers/getBuildingParams.ts';
import {PBFTagTypesMap} from './vector/providers/PBFVectorFeatureProvider.ts';

export const createVectorTileReader = (fetchTile, options) => new PBF(fetchTile, options);
export const createOverpassReader = url => new Overpass(url);
export const createMapboxReader = template => new Mapbox(template);
export const createKeptSource = (url, cacheName) => new KeptSource(url, cacheName);
export const readVectorTileLayers = data => Tile.read(new Pbf(data));
export const decodeVectorTile = (data, size, tagTypes = PBFTagTypesMap) => Decoder.decode(readVectorTileLayers(data), tagTypes, size);
export const convertCommandsToPolygon = (commands, extent, size) => Geometry.convertCommandsToPolygon(commands, extent, size);
export const decodeVectorTileLayers = (tile, tagTypes, size) => Decoder.decode(tile, tagTypes, size);
export const vectorTileTagTypes = PBFTagTypesMap;
export const convertCommandsToPoints = (commands, extent, size) => Geometry.convertCommandsToPoints(commands, extent, size);
export const convertCommandsToLineString = (commands, extent, size) => Geometry.convertCommandsToLineString(commands, extent, size);
export const getAreaQualifiers = tags => new AreaQualifiers().fromTags(tags);
