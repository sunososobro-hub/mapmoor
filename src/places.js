// What a tile makes of the places of worship and the parks on the map (#173, docs/temples-and-parks.md). Plain JavaScript on purpose: its types
// are places.d.ts, and the code behind it is checked by tile3d/tsconfig.json.
import {TempleDefaults} from './tile3d/temples.ts';

export {getTempleTilesToAsk, getTempleTileTypes, markTemples} from './tile3d/temples.ts';
export const getTempleRules = () => Object.fromEntries(Object.entries(TempleDefaults).map(([name, value]) => [name, Array.isArray(value) ? [...value] : value]));
