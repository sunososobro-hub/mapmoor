import Handler, {RequestedHeightParams} from './Handler.ts';
import Tile3DFeature from '../features/Tile3DFeature.ts';
import RoadGraph from '../../road-graph/RoadGraph.ts';
import PowerlineGraph, {NodeEntity, SegmentEntity} from '../../powerline-graph/PowerlineGraph.ts';
import VectorFeatureCollection from '../../vector/features/VectorFeatureCollection.ts';
import {NodeType} from '../../powerline-graph/PowerlineNode.ts';
import Vec2 from '../../math/Vec2.ts';
import Tile3DInstance, {Tile3DInstanceType} from '../features/Tile3DInstance.ts';
import WireGroupBuilder from '../builders/WireGroupBuilder.ts';

export default class PowerlineHandler implements Handler {
	private readonly graph: PowerlineGraph = new PowerlineGraph();
	private mercatorScale: number = 1;
	private heightMap: Map<string, number> = null;

	/** @param getPlain the pole that stands there in the place of the usual one, null for that (#162). Map units */
	public constructor(
		features: VectorFeatureCollection,
		private readonly getPlain: ((x: number, z: number) => {type: Tile3DInstanceType; rotation: number} | null) | null = null
	) {
		for (const feature of features.nodes) {
			if (feature.descriptor.type === 'utilityPole') {
				this.graph.addPowerlineNode(NodeType.Pole, new Vec2(feature.x, feature.y));
			} else if (feature.descriptor.type === 'transmissionTower') {
				this.graph.addPowerlineNode(NodeType.Tower, new Vec2(feature.x, feature.y));
			}
		}

		for (const feature of features.polylines) {
			if (feature.descriptor.type === 'powerLine') {
				const nodes = feature.nodes.map(node => new Vec2(node.x, node.y));
				this.graph.addPowerlinePolyline(nodes);
			}
		}

		this.graph.processGraph();
		this.graph.createEntities();
	}

	private buildInstances(): Tile3DInstance[] {
		const instances: Tile3DInstance[] = [];

		for (const node of this.graph.entities.nodes) {
			const instance = this.getInstanceFromGraphNode(node);

			if (instance) {
				instances.push(instance);
			}
		}

		for (const segment of this.graph.entities.segments) {
			const segments = this.getInstancesFromGraphSegment(segment);

			instances.push(...segments);
		}

		return instances;
	}

	public getFeatures(): Tile3DFeature[] {
		return this.buildInstances();
	}

	public getRequestedHeightPositions(): RequestedHeightParams {
		const positionsMap: Map<string, Vec2> = new Map();

		for (const segment of this.graph.entities.segments) {
			for (const {position} of [segment.end, segment.start]) {
				const key = `${position.x},${position.y}`;

				if (!positionsMap.has(key)) {
					positionsMap.set(key, position);
				}
			}
		}

		for (const {position} of this.graph.entities.nodes) {
			const key = `${position.x},${position.y}`;

			if (!positionsMap.has(key)) {
				positionsMap.set(key, position);
			}
		}

		const positions: number[] = [];

		for (const position of positionsMap.values()) {
			positions.push(position.x, position.y);
		}

		return {
			positions: new Float64Array(positions),
			callback: (heights: Float64Array): void => {
				const heightMap: Map<string, number> = new Map();

				for (let i = 0; i < heights.length; i++) {
					const x = positions[i * 2];
					const y = positions[i * 2 + 1];
					const key = `${x},${y}`;

					heightMap.set(key, heights[i]);
				}

				this.heightMap = heightMap;
			}
		};
	}

	public setMercatorScale(scale: number): void {
		this.mercatorScale = scale;
	}

	public setRoadGraph(graph: RoadGraph): void {
	}

	private getInstanceFromGraphNode(node: NodeEntity): Tile3DInstance {
		if (PowerlineHandler.isOutOfBounds(node.position.x, node.position.y)) {
			return null;
		}

		const plain = node.type === NodeType.Tower ? null : this.getPlain?.(node.position.x, node.position.y);
		const instanceType: Tile3DInstanceType = node.type === NodeType.Tower ? 'transmissionTower' : plain?.type ?? 'utilityPole';
		const height = this.heightMap.get(`${node.position.x},${node.position.y}`);

		return {
			type: 'instance',
			instanceType: instanceType,
			x: node.position.x,
			y: height * this.mercatorScale,
			z: node.position.y,
			scale: this.mercatorScale,
			rotation: node.rotation + (plain?.rotation ?? 0)
		};
	}

	private getInstancesFromGraphSegment(segment: SegmentEntity): Tile3DInstance[] {
		const startPosition = segment.start.position;
		const endPosition = segment.end.position;
		const startHeight = this.heightMap.get(`${startPosition.x},${startPosition.y}`);
		const endHeight = this.heightMap.get(`${endPosition.x},${endPosition.y}`);

		const instances = new WireGroupBuilder().build(
			segment,
			startHeight * this.mercatorScale,
			endHeight * this.mercatorScale,
			this.mercatorScale
		);

		return instances.filter(instance => !PowerlineHandler.isOutOfBounds(instance.x, instance.z));
	}

	private static isOutOfBounds(x: number, y: number): boolean {
		const TileSize = 611.4962158203125;
		return x < 0 || x > TileSize || y < 0 || y > TileSize;
	}
}
