import Handler, {RequestedHeightParams} from './Handler.ts';
import Tile3DFeature from '../features/Tile3DFeature.ts';
import Tile3DInstance from '../features/Tile3DInstance.ts';
import VectorPolyline from '../../vector/features/VectorPolyline.ts';
import Vec2 from '../../math/Vec2.ts';
import {TileSize} from '../tileGrid.ts';
import {BankThing, getBankThings, suitsBank} from '../taiwan/banks.ts';

/** Boulders and giant taro along the waterways of a tile, see `banks.ts` */
export default class BankHandler implements Handler {
	private readonly waterways: VectorPolyline[];
	private mercatorScale: number = 1;
	private instances: Tile3DInstance[] = [];
	private isHouse: (x: number, y: number) => boolean = (): boolean => false;

	public constructor(polylines: VectorPolyline[]) {
		this.waterways = polylines.filter(line => line.descriptor.type === 'waterway');
	}

	public keepClearOfHouses(isHouse: (x: number, y: number) => boolean): void {
		this.isHouse = isHouse;
	}

	public setRoadGraph(): void {}

	public setMercatorScale(scale: number): void {
		this.mercatorScale = scale;
	}

	public getRequestedHeightPositions(): RequestedHeightParams {
		const things: BankThing[] = this.waterways.flatMap(line => getBankThings(
			line.osmReference?.id ?? 0,
			line.nodes.map(node => new Vec2(node.x, node.y)),
			line.descriptor.width,
			this.mercatorScale,
			TileSize
		)).filter(({x, y}) => !this.isHouse(x, y));

		if (things.length === 0) {
			return null;
		}

		return {
			positions: new Float64Array(things.flatMap(({x, y}) => [x, y])),
			callback: (heights: Float64Array): void => {
				this.instances = things
					.map((thing, i): Tile3DInstance => ({
						type: 'instance',
						instanceType: thing.type,
						x: thing.x,
						y: heights[i] * this.mercatorScale,
						z: thing.y,
						scale: thing.scale * this.mercatorScale,
						rotation: thing.rotation
					}))
					.filter((_, i) => suitsBank(things[i].type, heights[i]));
			}
		};
	}

	public getFeatures(): Tile3DFeature[] {
		return this.instances;
	}
}
