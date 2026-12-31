import Handler, {RequestedHeightParams} from './Handler.ts';
import Tile3DFeature from '../features/Tile3DFeature.ts';
import Tile3DProjectedGeometry, {ZIndexMap} from '../features/Tile3DProjectedGeometry.ts';
import Tile3DProjectedGeometryBuilder from '../builders/Tile3DProjectedGeometryBuilder.ts';
import {Tile3DRingType} from '../builders/Tile3DRing.ts';
import {RoadSide} from '../builders/RoadBuilder.ts';
import {GroundMaterialNumbers} from '../groundMaterials.ts';
import {getShoreNumber, ShoreMaterialNumbers} from '../shore/materials.ts';
import VectorPolyline from '../../vector/features/VectorPolyline.ts';
import WaterFlow from '../shore/flow.ts';
import Vec2 from '../../math/Vec2.ts';

/** The top of the concrete wall on either side. Meters */
export const DitchWall = 0.3;
/** In V, where other water has 0 to 1 for how much of a town it is: whoever draws the shore has a ditch from here on */
export const DitchFlag = 2;

/** What `DitchHandler` made */
export const isDitchGround = (
	{textureIdBuffer, uvBuffer}: Pick<Tile3DProjectedGeometry, 'textureIdBuffer' | 'uvBuffer'>, materialNumbers: Pick<ShoreMaterialNumbers, 'shore'>
): boolean =>
	textureIdBuffer[0] === getShoreNumber(materialNumbers, 'shore') && uvBuffer[1] === DitchFlag;

/** To the nearest place on a line */
function getDistance(x: number, z: number, nodes: {x: number; y: number}[]): number {
	let square = Infinity;

	for (let i = 1; i < nodes.length; i++) {
		const [a, b] = [nodes[i - 1], nodes[i]];
		const [dx, dz] = [b.x - a.x, b.y - a.y];
		const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.y) * dz) / (dx * dx + dz * dz || 1)));

		square = Math.min(square, (a.x + dx * t - x) ** 2 + (a.y + dz * t - z) ** 2);
	}

	return Math.sqrt(square);
}

/** Open concrete ditches (mapmoor#43): one strip each, U is the distance to the inside of the wall, below 0 on top of it */
export default class DitchHandler implements Handler {
	private mercatorScale: number = 1;

	/** @param flow null where all water stands still */
	public constructor(private readonly ditches: VectorPolyline[], private readonly flow: WaterFlow, private readonly materialNumbers: Pick<ShoreMaterialNumbers, 'shore'>) {
		getShoreNumber(materialNumbers, 'shore');
	}

	public setRoadGraph(): void {
	}

	public setMercatorScale(scale: number): void {
		this.mercatorScale = scale;
	}

	public getRequestedHeightPositions(): RequestedHeightParams {
		return null;
	}

	public getFeatures(): Tile3DFeature[] {
		return this.ditches.map(({nodes, descriptor}) => {
			const builder = new Tile3DProjectedGeometryBuilder(<GroundMaterialNumbers>this.materialNumbers);
			const half = descriptor.width / 2 * this.mercatorScale;

			builder.setZIndex(ZIndexMap.Waterway);
			builder.addRing(Tile3DRingType.Outer, nodes.map(({x, y}) => new Vec2(x, y)));

			// Two halves, for corners along the middle too
			for (const side of [RoadSide.Left, RoadSide.Right]) {
				builder.addPath({width: (half + DitchWall * this.mercatorScale) * 2, uvFollowRoad: true, side, material: 'shore'});
			}

			const geometry = builder.getGeometry();

			for (const part of [geometry, geometry.far]) {
				if (part) {
					for (let i = 0; i < part.uvBuffer.length / 2; i++) {
						const away = getDistance(part.positionBuffer[i * 3], part.positionBuffer[i * 3 + 2], nodes);

						// The outer corner of a bend is further away than the wall is wide
						part.uvBuffer[i * 2] = Math.max(-DitchWall, (half - away) / this.mercatorScale);
						part.uvBuffer[i * 2 + 1] = DitchFlag;
					}

					if (this.flow) {
						part.flowBuffer = this.flow.getBuffer(part.positionBuffer);
					}
				}
			}

			return geometry;
		});
	}
}
