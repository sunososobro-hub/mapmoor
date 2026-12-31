// The houses and the streets around them, in the order Tin has them, so that the tiles can be compared
import type Own from '~/lib/tile-processing/tile3d/taiwan/TaiwanTownHandler';
import {getGroundChoices} from '~/lib/tile-processing/tile3d/groundMaterials';
import {HouseDepth, HouseRecipes, HouseWidth, ArcadeDepth} from '~/lib/tile-processing/tile3d/taiwan/houseRecipes';
import {ShopSignCount} from '~/lib/tile-processing/tile3d/taiwan/shopSigns';
import {ScooterColors} from '~/lib/tile-processing/tile3d/taiwan/scooterColors';
import type {RequestedHeightParams} from '../../../src/tile3d/handlers/Handler.ts';
import type Tile3DFeature from '../../../src/tile3d/features/Tile3DFeature.ts';
import HouseHandler from '../../../src/tile3d/taiwan/HouseHandler.ts';
import StreetHandler from '../../../src/tile3d/taiwan/StreetHandler.ts';
import {materialNumbers} from './numbers.ts';

type Args = ConstructorParameters<typeof Own>;

export default class TaiwanTownHandler {
	private readonly houses: HouseHandler;
	private readonly streets: StreetHandler;

	public constructor(...args: Args) {
		const [collection, x, y, makeUpHouses, lots, shape, getKerbLines, shore] = args;
		const ground = {materialNumbers, choices: getGroundChoices()};

		this.houses = new HouseHandler(<any>collection, x, y, {
			ground, size: {width: HouseWidth, depth: HouseDepth, arcadeDepth: ArcadeDepth}, floors: HouseRecipes.map(({floors}) => floors.length), signs: ShopSignCount
		}, lots, makeUpHouses);
		this.streets = new StreetHandler(
			<any>collection, x, y, {ground, scooterColors: ScooterColors.length, houseWidth: HouseWidth}, lots, <any>shape, getKerbLines, shore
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

	/** With made-up houses the streets are not those of Tin, which has only drains then */
	public getFeatures(): Tile3DFeature[] {
		const [houses, streets] = [this.houses, this.streets].map(part => <Tile3DFeature[]>part.getFeatures());
		const are = (list: Tile3DFeature[], ...types: string[]): Tile3DFeature[] => list.filter(({type}) => types.includes(type));

		return [...are(houses, 'projected'), ...are(streets, 'projected', 'mask'), ...are(houses, 'mask', 'instance'), ...are(streets, 'instance')];
	}
}
