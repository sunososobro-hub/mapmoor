import {getMaterialNumber, type GroundMaterialNumbers} from '../groundMaterials.ts';

/** The part of the game's table the shore needs. Its whole table will do */
export type ShoreMaterialNumbers = Pick<GroundMaterialNumbers, 'water' | 'shore' | 'concrete'>;

/** Throws where the game has none, see `getMaterialNumber` */
export const getShoreNumber = (numbers: Partial<ShoreMaterialNumbers>, material: keyof ShoreMaterialNumbers): number =>
	getMaterialNumber(<GroundMaterialNumbers>(numbers ?? {}), material);
