// What stays in the game: the numbers of its island, and when it is shown
import Config from '~/app/Config';

export const land = Mapmoor.createExtraLand({
	origin: {x: 60, z: -950, lat: 22.36, lon: 120.44}, box: {x0: -1690, x1: 1380, z0: -2380, z1: 652},
	heightUrl: `${Config.OwnMapEndpoint}/${Config.IslandHeightFile}`, mapFile: Config.IslandMapFile, cacheName: 'tiecuo-map'
});
let shown = false;
export const showIsland = (value: boolean): void => { shown = value; };
export const isIslandShown = (): boolean => shown;
export const hasIslandMap = (x: number, y: number, zoom: number): boolean => shown && land.hasMap(x, y, zoom);
export const IslandScale = land.scale;
export const toMap = (x: number, z: number): any => land.toMap(x, z);
export const toIsland = (x: number, z: number): any => land.toOwn(x, z);
