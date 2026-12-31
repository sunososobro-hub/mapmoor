import Handler, {RequestedHeightParams} from './Handler.ts';
import VectorNode from '../../vector/features/VectorNode.ts';
import OSMReference from '../../vector/features/OSMReference.ts';
import Tile3DInstance, {Tile3DInstanceType} from '../features/Tile3DInstance.ts';
import SeededRandom from '../../math/SeededRandom.ts';
import RoadGraph from '../../road-graph/RoadGraph.ts';
import Vec2 from '../../math/Vec2.ts';
import {VectorNodeDescriptor} from '../../vector/qualifiers/descriptors.ts';
import {
	getTreeHeightRangeFromTextureId,
	getTreeTextureIdFromType,
	getTreeTextureScaling
} from '../utils.ts';
import MathUtils from '../../math/MathUtils.ts';
import Tile3DFeature from '../features/Tile3DFeature.ts';

const TileSize = 611.4962158203125;

export default class VectorNodeHandler implements Handler {
	private readonly osmReference: OSMReference;
	private readonly descriptor: VectorNodeDescriptor;
	private readonly x: number;
	private readonly y: number;
	private mercatorScale: number = 1;
	private terrainHeight: number = 0;
	private graph: RoadGraph = null;
	/** Kept: drawing the roads cuts them back where they meet, and with that moves the lines of the graph */
	private nearest: {road: Vec2} = null;

	public constructor(feature: VectorNode) {
		this.osmReference = feature.osmReference;
		this.descriptor = feature.descriptor;
		this.x = feature.x;
		this.y = feature.y;
	}

	public setRoadGraph(graph: RoadGraph): void {
		this.graph = graph;
	}

	public setMercatorScale(scale: number): void {
		this.mercatorScale = scale;
	}

	public getFeatures(): Tile3DFeature[] {
		if (this.isOutOfBounds()) {
			return [];
		}

		if (this.descriptor.type === 'tree') {
			return [this.getTreeInstanceFeature({
				height: this.descriptor.height,
				minHeight: this.descriptor.minHeight
			})];
		}

		if (this.descriptor.type === 'adColumn') {
			return [this.getGenericInstanceFeature({
				type: 'adColumn',
				rotateToNearestPath: false
			})];
		}

		if (this.descriptor.type === 'hydrant') {
			return [this.getGenericInstanceFeature({
				type: 'hydrant',
				minHeight: this.descriptor.minHeight,
				rotateToNearestPath: false
			})];
		}

		if (this.descriptor.type === 'windTurbine') {
			return [this.getGenericInstanceFeature({
				type: 'windTurbine',
				rotateToNearestPath: false,
				height: this.descriptor.height,
				minHeight: this.descriptor.minHeight,
				rotation: 0
			})];
		}

		if (this.descriptor.type === 'bench') {
			return [this.getGenericInstanceFeature({
				type: 'bench',
				rotateToNearestPath: true,
				rotation: this.descriptor.direction
			})];
		}

		if (this.descriptor.type === 'picnicTable') {
			return [this.getGenericInstanceFeature({
				type: 'picnicTable',
				rotateToNearestPath: true
			})];
		}

		if (this.descriptor.type === 'busStop') {
			return [this.getGenericInstanceFeature({
				type: 'busStop',
				rotateToNearestPath: true,
				pathGroupId: 0
			})];
		}

		if (this.descriptor.type === 'memorial') {
			return [this.getGenericInstanceFeature({
				type: 'memorial',
				minHeight: this.descriptor.minHeight,
				rotateToNearestPath: true
			})];
		}

		if (this.descriptor.type === 'statue') {
			const rnd = new SeededRandom(Math.floor(this.x + this.y));
			return [this.getGenericInstanceFeature({
				type: rnd.generate() > 0.5 ? 'statueSmall' : 'statueBig',
				minHeight: this.descriptor.minHeight,
				rotateToNearestPath: true
			})];
		}

		if (this.descriptor.type === 'sculpture') {
			return [this.getGenericInstanceFeature({
				type: 'sculpture',
				minHeight: this.descriptor.minHeight,
				rotateToNearestPath: true
			})];
		}

		return [];
	}

	private getGenericInstanceFeature(
		{
			type,
			rotateToNearestPath = false,
			pathGroupId,
			height = 1,
			minHeight,
			rotation,
		}: {
			type: Tile3DInstanceType;
			rotateToNearestPath?: boolean;
			pathGroupId?: number;
			height?: number;
			minHeight?: number;
			rotation?: number;
		}
	): Tile3DInstance {
		let rotationAngle: number = 0;

		if (rotation !== undefined) {
			rotationAngle = -MathUtils.toRad(rotation) + Math.PI * 0.5;
		} else if (rotateToNearestPath && this.graph) {
			const selfPosition = new Vec2(this.x, this.y);
			const {road: projection} = this.nearest ??= {road: this.graph.getClosestProjection(selfPosition, pathGroupId)};

			if (projection) {
				rotationAngle = -Vec2.sub(projection, selfPosition).getAngle() + Math.PI * 0.5;
			}
		} else {
			const rnd = new SeededRandom(Math.floor(this.x + this.y));
			rotationAngle = rnd.generate() * Math.PI * 2;
		}

		const verticalOffset = minHeight ?? 0;

		return {
			type: 'instance',
			instanceType: type,
			x: this.x,
			y: this.terrainHeight + verticalOffset * this.mercatorScale,
			z: this.y,
			scale: height * this.mercatorScale,
			rotation: rotationAngle
		};
	}

	private getTreeInstanceFeature(
		{
			height,
			minHeight,
		}: {
			height?: number;
			minHeight?: number;
		}
	): Tile3DInstance {
		const rnd = new SeededRandom(Math.floor(this.x + this.y));
		const rotationAngle = rnd.generate() * Math.PI * 2;

		const textureIdList = getTreeTextureIdFromType(this.descriptor.treeType);
		const textureId = textureIdList[Math.floor(rnd.generate() * textureIdList.length)];
		const textureScale = getTreeTextureScaling(textureId);

		if (height === undefined) {
			const range = getTreeHeightRangeFromTextureId(textureId);
			height = range[0] + rnd.generate() * (range[1] - range[0]);
		}

		const verticalOffset = minHeight ?? 0;

		return {
			type: 'instance',
			instanceType: 'tree',
			x: this.x,
			y: this.terrainHeight + verticalOffset * this.mercatorScale,
			z: this.y,
			scale: height * textureScale * this.mercatorScale,
			rotation: rotationAngle,
			textureId: textureId,
			seed: rnd.generate()
		};
	}

	public getRequestedHeightPositions(): RequestedHeightParams {
		if (this.isOutOfBounds()) {
			return null;
		}

		if (this.descriptor.type) {
			return {
				positions: new Float64Array([this.x, this.y]),
				callback: (heights: Float64Array): void => {
					this.terrainHeight = heights[0] * this.mercatorScale;
				}
			};
		}

		return null;
	}

	private isOutOfBounds(): boolean {
		return this.x < 0 || this.x > TileSize || this.y < 0 || this.y > TileSize;
	}
}
