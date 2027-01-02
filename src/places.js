// What a tile makes of the places of worship and the parks on the map (#173, docs/temples-and-parks.md). Plain JavaScript on purpose: its types
// are places.d.ts, and the code behind it is checked by tile3d/tsconfig.json.
import {ParkDefaults} from './tile3d/parks.ts';
import {TempleDefaults} from './tile3d/temples.ts';

export {getTempleTilesToAsk, getTempleTileTypes, markTemples} from './tile3d/temples.ts';
export {createParks} from './tile3d/parks.ts';

const copy = rules => Object.fromEntries(Object.entries(rules).map(([name, value]) => [name, Array.isArray(value) ? [...value] : typeof value === 'object' ? copy(value) : value]));

export const getTempleRules = () => copy(TempleDefaults);
export const getParkRules = () => copy(ParkDefaults);
