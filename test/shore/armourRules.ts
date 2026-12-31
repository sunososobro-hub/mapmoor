import type {ArmourRules} from '../../src/tile3d/shore/breakwaterArmour.ts';

/** Those of tin-apocalypse (`ArmourOfTaiwan` in its armourOnTile.ts): the tests came with the numbers */
export const Rules: ArmourRules = {
	spacing: 2.3, jitter: 0.22, band: 7, top: 2, below: 0.3, bed: -2.5, tetrapodSize: [1.45, 2.05], rockSize: [0.22, 0.34],
	tetrapodHeight: 1.4, rockHeight: 5.71, rockShare: 0.08, basinNear: 60, basinClear: 8, openReach: 80, openStep: 6,
	openFar: 250, openFarStep: 10, fan: [-40, -20, 0, 20, 40], probeGrid: 1
};
