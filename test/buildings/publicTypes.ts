// Nothing runs here: the types of buildings.d.ts are written by hand, and this does not compile when the code behind them has others
import type * as Public from '../../src/buildings.d.ts';
import type {BuildingMaterial as InCode} from '../../src/tile3d/buildingMaterials.ts';
import type {BuildSkeleton} from '../../src/tile3d/builders/skeleton.ts';
import type Tile3DExtrudedGeometry from '../../src/tile3d/features/Tile3DExtrudedGeometry.ts';
import type {BuildingSettings} from '../../src/tile3d/handlers/VectorAreaHandler.ts';
import type {BuildingColors} from '../../src/tile3d/taiwan/gameValues.ts';
import * as parts from '../../src/tile3d/buildingParts.ts';
import type * as Places from '../../src/places.d.ts';
import type {createParks, ParkRules} from '../../src/tile3d/parks.ts';
import type {TempleRules} from '../../src/tile3d/temples.ts';

type Same<A, B> = [A] extends [B] ? [B] extends [A] ? true : false : false;
export const names: Same<InCode, Public.BuildingMaterial> = true;
export const colors: Same<Required<BuildingColors>, Required<Public.BuildingColors>> = true;
export const settings: Same<Required<BuildingSettings>, Required<Public.BuildingSettings>> = true;
export const skeletons: Same<BuildSkeleton, Public.BuildSkeleton> = true;
export const piece: Tile3DExtrudedGeometry extends Public.BuildingPiece ? true : false = true;

/** What goes in is what the code takes; `map` and `drawnAreas` are of vector.d.ts. What comes out is told in fewer words: the kinds of features are not in the types behind */
type Takes<Name extends keyof typeof parts> = Omit<Parameters<(typeof Public)[Name]>[0], 'map' | 'drawnAreas'> extends Omit<Parameters<(typeof parts)[Name]>[0], 'map' | 'drawnAreas'> ? true : false;
export const takes: {[Name in keyof typeof parts]: Takes<Name>} = {planTown: true, createAreas: true, createJunctions: true, createHouses: true};
export const lots: ReturnType<typeof parts.planTown>['lots'] extends Public.HouseLot[] ? true : false = true;

export const temples: Same<TempleRules, Places.TempleRules> = true;
export const parks: Places.ParkRules extends ParkRules ? true : false = true;
export const parkNames: Same<keyof ParkRules, keyof Places.ParkRules> = true;
export const parkGives: Same<keyof ReturnType<typeof createParks>, keyof Places.Parks> = true;
