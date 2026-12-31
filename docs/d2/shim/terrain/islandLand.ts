import {isIslandShown, land} from '~/lib/scenery/island';
import {levelForTemple} from '~/lib/scenery/temple';

export const addIsland = (heights: Float32Array, x: number, y: number, zoom: number): any => isIslandShown() ? land.addTo(heights, x, y, zoom) : heights;
export const loadIslandLand = (): Promise<void> => land.loadFine();
export const getIslandLand = (x: number, z: number): number | null => {
	const height = land.getLand(x, z);
	return height === null ? null : levelForTemple(x, z, height);
};
export const getIslandFloor = (x: number, z: number): number | null => land.getFloor(x, z);
