// Heights of the land: fetching, decoding, asking. Moved from tin-apocalypse (streets.gl, see NOTICE and docs/ground.md). Nothing here draws.
// Plain JavaScript on purpose: its types are terrain.d.ts, and the code behind it is checked by terrain/tsconfig.json.
import ExtraLand from './terrain/ExtraLand.ts';
import HeightLoader from './terrain/TerrainHeightLoader.ts';
import HeightProvider from './terrain/TerrainHeightProvider.ts';

export {default as createHeightSource, decodeHeightTile} from './terrain/HeightSource.ts';
export {default as createTerrariumSource, decodeTerrarium} from './terrain/terrariumSource.ts';
export const createHeightLoader = params => new HeightLoader(params);
export const createHeightProvider = (requestZoom, bitmapZoom, params) => new HeightProvider(requestZoom, bitmapZoom, params);
export const createExtraLand = options => new ExtraLand(options);
