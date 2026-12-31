// Tin's numbers of the pictures, under the names mapmoor has for what they show. Both lists are in one order; tiles.mjs checks the names
import {ProjectedTextures} from '~/lib/tile-processing/tile3d/textures';
import {GroundMaterial, GroundMaterialNames, GroundMaterialNumbers} from '../../../src/tile3d/groundMaterials.ts';

const pictures = Object.values(ProjectedTextures);

export const materialNumbers = <GroundMaterialNumbers>Object.fromEntries(GroundMaterialNames.map((name, i) => [name, pictures[i]]));
export const toMaterial = (textureId: number): GroundMaterial => GroundMaterialNames[pictures.indexOf(<typeof pictures[number]>textureId)];
