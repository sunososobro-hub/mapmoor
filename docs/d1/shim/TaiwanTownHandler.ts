// The houses are still Tin's, the streets around them come from here; in the order Tin has them, so that the tiles can be compared
import Houses from '~/lib/tile-processing/tile3d/taiwan/TaiwanTownHandler';
import {getGroundChoices} from '~/lib/tile-processing/tile3d/groundMaterials';
import {HouseWidth} from '~/lib/tile-processing/tile3d/taiwan/houseRecipes';
import {ScooterColors} from '~/lib/tile-processing/tile3d/taiwan/scooterColors';
import type {RequestedHeightParams} from '../../../src/tile3d/handlers/Handler.ts';
import type Tile3DFeature from '../../../src/tile3d/features/Tile3DFeature.ts';
import StreetHandler from '../../../src/tile3d/taiwan/StreetHandler.ts';
import {materialNumbers} from './numbers.ts';

type Args = ConstructorParameters<typeof Houses>;

export default class TaiwanTownHandler {
	private readonly houses: Houses;
	private readonly streets: StreetHandler;

	public constructor(...args: Args) {
		const [collection, x, y, , lots, shape, getKerbLines, shore] = args;

		this.houses = Object.assign(new Houses(...args), {
			createHouses: () => [], createRedLines: () => [], parkBeforeShops: () => {}, parkAtHarbour: () => {}
		});
		this.streets = new StreetHandler(
			<any>collection, x, y, {ground: {materialNumbers, choices: getGroundChoices()}, scooterColors: ScooterColors.length, houseWidth: HouseWidth}, lots, <any>shape, getKerbLines, shore
		);
	}

	public setRoadGraph(): void {}

	public setMercatorScale(scale: number): void {
		this.houses.setMercatorScale(scale);
		this.streets.setMercatorScale(scale);
	}

	public getRequestedHeightPositions(): RequestedHeightParams {
		const asked = [this.houses, this.streets].map(part => part.getRequestedHeightPositions()).filter(Boolean);

		return asked.length === 0 ? null : {
			positions: new Float64Array(asked.flatMap(({positions}) => [...positions])),
			callback: heights => {
				let from = 0;

				for (const {positions, callback} of asked) {
					callback(heights.slice(from, from += positions.length / 2));
				}
			}
		};
	}

	public getFeatures(): Tile3DFeature[] {
		const [houses, streets] = [this.houses, this.streets].map(part => <Tile3DFeature[]>part.getFeatures());
		const are = (list: Tile3DFeature[], ...types: string[]): Tile3DFeature[] => list.filter(({type}) => types.includes(type));

		return [...are(houses, 'projected'), ...are(streets, 'projected', 'mask'), ...are(houses, 'mask', 'instance'), ...are(streets, 'instance')];
	}
}
