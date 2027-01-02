import Handler, {RequestedHeightParams} from './Handler.ts';
import Tile3DFeature from '../features/Tile3DFeature.ts';
import VectorPolyline from '../../vector/features/VectorPolyline.ts';
import OSMReference from '../../vector/features/OSMReference.ts';
import {GroundSource, ZIndexMap} from '../features/Tile3DProjectedGeometry.ts';
import Vec2 from '../../math/Vec2.ts';
import Tile3DProjectedGeometryBuilder from '../builders/Tile3DProjectedGeometryBuilder.ts';
import {Tile3DRingType} from '../builders/Tile3DRing.ts';
import Tile3DHuggingGeometry from '../features/Tile3DHuggingGeometry.ts';
import {RoadSide} from '../builders/RoadBuilder.ts';
import {getRoadUV, isMotorway} from '../utils.ts';
import RoadGraph from '../../road-graph/RoadGraph.ts';
import Road from '../../road-graph/Road.ts';
import Intersection, {IntersectionDirection} from '../../road-graph/Intersection.ts';
import {VectorAreaDescriptor, VectorPolylineDescriptor} from '../../vector/qualifiers/descriptors.ts';
import {getRank} from '../taiwan/roadNetwork.ts';
import {chooseGround, GroundMaterial, GroundSettings, isPartOfGround, PavementSize, SlabSize} from '../groundMaterials.ts';

/** By rank: a driveway lies under a street, a street under a big road */
const AsphaltLevels = [ZIndexMap.AsphaltRoadway, ZIndexMap.AsphaltDriveway, ZIndexMap.AsphaltLane, ZIndexMap.AsphaltRoadway];

/** A way that is a part of the quay around it lies below the streets it leads into, and over all that is no road */
const WharfLevel = 19.2;

export default class VectorPolylineHandler implements Handler {
	private readonly osmReference: OSMReference;
	private readonly descriptor: VectorPolylineDescriptor;
	private readonly vertices: Vec2[];
	private mercatorScale: number = 1;
	private graph: RoadGraph = null;
	private graphRoad: Road = null;
	private graphGroup: number = -1;

	/**
	 * @param isOnBreakwater see `handleWharf`
	 * @param markMotorways their U says that they are, see `getRoadUV`
	 */
	public constructor(
		feature: VectorPolyline, private readonly ground: GroundSettings, private readonly isOnBreakwater: boolean = false,
		private readonly markMotorways: boolean = false
	) {
		this.osmReference = feature.osmReference;
		this.descriptor = feature.descriptor;
		this.vertices = feature.nodes.map(node => new Vec2(node.x, node.y));
	}

	public getRequestedHeightPositions(): RequestedHeightParams {
		return null;
	}

	public setMercatorScale(scale: number): void {
		this.mercatorScale = scale;
	}

	public getFeatures(): Tile3DFeature[] {
		switch (this.descriptor.type) {
			case 'path': {
				return this.handlePath();
			}
			case 'fence': {
				return [this.handleFence()];
			}
			case 'wall': {
				return [this.handleWall()];
			}
		}

		return [];
	}

	public setRoadGraph(graph: RoadGraph): void {
		if (this.descriptor.type === 'path') {
			let type = -1;

			switch (this.descriptor.pathType) {
				case 'roadway':
					type = 0;
					break;
				case 'footway':
					type = 1;
					break;
				case 'cycleway':
					type = 2;
					break;
				case 'railway':
					type = 3;
					break;
				case 'tramway':
					type = 4;
					break;
			}

			if (type !== -1) {
				this.graph = graph;
				this.graphGroup = type;
				this.graphRoad = graph.addRoad(this.vertices, this.descriptor.width * this.mercatorScale, type);
			}
		}
	}

	public getGraphRoad(): Road {
		return this.graphRoad;
	}

	/** A way over a quay is the same slabs as all around it: no lanes, no paint */
	private handleWharf(): Tile3DFeature[] {
		const builder = new Tile3DProjectedGeometryBuilder(this.ground.materialNumbers);

		builder.setZIndex(WharfLevel);
		builder.addRing(Tile3DRingType.Outer, this.vertices);
		builder.addPath({
			width: this.descriptor.width * this.mercatorScale, material: this.isOnBreakwater ? 'breakwater_concrete' : 'quay_concrete',
			uvFollowRoad: false, uvScale: SlabSize * this.mercatorScale
		});

		const {source} = chooseGround(this.osmReference, {kind: this.descriptor.pathType}, this.mercatorScale, this.ground.choices);

		return [{...builder.getGeometry(), ground: source} as Tile3DFeature, builder.getTerrainMaskGeometry()];
	}

	private handlePath(): Tile3DFeature[] {
		if (isPartOfGround(this.descriptor)) {
			return this.handleWharf();
		}

		const features: Tile3DFeature[] = [];
		const side = VectorPolylineHandler.getRoadSideFromDescriptor(this.descriptor.side);
		const params = VectorPolylineHandler.getPathParams(
			this.descriptor.pathType,
			this.descriptor.pathMaterial,
			this.descriptor.roadClass,
			this.descriptor.isRoadwayMarked,
			this.descriptor.lanesForward,
			this.descriptor.lanesBackward,
			this.descriptor.width,
			this.mercatorScale,
			this.osmReference?.id ?? 0,
			this.descriptor.hasCenterLine !== false,
			this.markMotorways && isMotorway(this.descriptor)
		);
		const {vertices, vertexAdjacentToStart, vertexAdjacentToEnd} = this.getPathBuilderVertices();

		if (vertices.length < 2) {
			return features;
		}

		const ground = this.chooseGround(params[0]);

		for (const path of params) {
			const builder = new Tile3DProjectedGeometryBuilder(this.ground.materialNumbers);
			builder.setZIndex(path.zIndex);
			builder.addRing(Tile3DRingType.Outer, vertices);

			builder.addPath({
				width: this.descriptor.width * this.mercatorScale * path.widthScale,
				uvMinX: path.uvMinX,
				uvMaxX: path.uvMaxX,
				material: path.material,
				uvFollowRoad: path.uvFollowRoad,
				uvScale: path.uvScale,
				uvScaleY: path.uvScaleY,
				side,
				vertexAdjacentToStart,
				vertexAdjacentToEnd
			});

			features.push({...builder.getGeometry(), ground} as Tile3DFeature);

			if (path.needsUsageMask) {
				features.push(builder.getTerrainMaskGeometry());
			}
		}

		return features;
	}

	/**
	 * A material of its own, or what the surface tag asks for (groundMaterials.ts). A road of asphalt or concrete
	 * already has that, with its lanes; a cycleway keeps its colour
	 */
	private chooseGround(path: {material: GroundMaterial; uvScale: number; uvScaleY: number; uvMinX: number; uvMaxX: number; uvFollowRoad: boolean}): GroundSource {
		const {pathType: kind, surface, pathMaterial} = this.descriptor;
		const {chosen, source} = chooseGround(this.osmReference, {kind, surface, pathMaterial, judged: this.descriptor.judged?.material}, this.mercatorScale, this.ground.choices);

		if (chosen && chosen.material !== path.material) {
			Object.assign(path, chosen, {uvScaleY: 1, uvMinX: 0, uvMaxX: 1, uvFollowRoad: false});
		}

		return source;
	}

	private getPathBuilderVertices(): {
		vertices: Vec2[];
		vertexAdjacentToStart: Vec2;
		vertexAdjacentToEnd: Vec2;
	} {
		const vertices: Vec2[] = [...this.vertices];
		const pointStart = vertices[0];
		const pointEnd = vertices[vertices.length - 1];

		let vertexAdjacentToStart: Vec2 = null;
		let vertexAdjacentToEnd: Vec2 = null;

		if (!pointStart.equals(pointEnd) && this.graphRoad) {
			const intersectionStart = this.graphRoad.start.getIntersection();
			const intersectionEnd = this.graphRoad.end.getIntersection();

			if (intersectionStart && vertices.length > 1) {
				vertexAdjacentToStart = this.processPathEnd(vertices, intersectionStart, 'first');
			}
			if (intersectionEnd && vertices.length > 1) {
				vertexAdjacentToEnd = this.processPathEnd(vertices, intersectionEnd, 'last');
			}
		}

		return {
			vertices,
			vertexAdjacentToStart,
			vertexAdjacentToEnd
		};
	}

	private processPathEnd(vertices: Vec2[], intersection: Intersection, type: 'first' | 'last'): Vec2 {
		let adjacentVertex: Vec2 = null;

		if (intersection.directions.length === 2) {
			for (const {road, vertex} of intersection.directions) {
				const prevVertexIndex = type === 'first' ? 1 : vertices.length - 2;

				if (
					road !== this.graphRoad &&
					!vertex.vector.equals(vertices[prevVertexIndex])
				) {
					adjacentVertex = vertex.vector;
				}
			}
		} else if (intersection.directions.length > 2 && !intersection.userData.skip) {
			const dir = intersection.directions.find((dir: IntersectionDirection) => dir.road === this.graphRoad);

			if (dir && dir.trimmedEnd && vertices.length > 1) {
				const prevVertexIndex = type === 'first' ? 1 : vertices.length - 2;

				if (dir.trimmedEnd.equals(vertices[prevVertexIndex])) {
					if (type === 'first') {
						adjacentVertex = vertices[0];
						vertices.shift();
					} else {
						adjacentVertex = vertices[vertices.length - 1];
						vertices.pop();
					}
				} else {
					const vertexIndex = type === 'first' ? 0 : vertices.length - 1;

					vertices[vertexIndex].set(dir.trimmedEnd.x, dir.trimmedEnd.y);
				}
			}
		}

		return adjacentVertex;
	}

	private handleFence(): Tile3DHuggingGeometry {
		const builder = new Tile3DProjectedGeometryBuilder(this.ground.materialNumbers);
		builder.addRing(Tile3DRingType.Outer, this.vertices);

		const {width, material} = VectorPolylineHandler.getFenceParams(
			this.descriptor.fenceMaterial,
			this.descriptor.height
		);

		builder.addFence({
			minHeight: (this.descriptor.minHeight ?? 0) * this.mercatorScale,
			height: this.descriptor.height * this.mercatorScale,
			width: width,
			material: material
		});

		const result = builder.getGeometry();
		return {...result, type: 'hugging'};
	}

	private handleWall(): Tile3DHuggingGeometry {
		const builder = new Tile3DProjectedGeometryBuilder(this.ground.materialNumbers);
		builder.addRing(Tile3DRingType.Outer, this.vertices);

		const params = VectorPolylineHandler.getWallParams(this.descriptor.wallType);

		builder.addExtrudedPath({
			width: (this.descriptor.width ?? 0.8) * this.mercatorScale,
			height: this.descriptor.height * this.mercatorScale,
			material: params.material,
			textureScaleX: params.uvScaleX,
			textureScaleY: params.uvScaleY
		});

		const result = builder.getGeometry();
		return {...result, type: 'hugging'};
	}

	public getIntersectionMaterial(): VectorAreaDescriptor['intersectionMaterial'] {
		if (this.descriptor.pathMaterial === 'concrete') {
			return 'concrete';
		}

		if (this.descriptor.pathMaterial === 'asphalt') {
			return 'asphalt';
		}

		if (this.descriptor.pathMaterial === 'cobblestone') {
			return 'cobblestone';
		}

		return null;
	}

	private static getPathParams(
		pathType: VectorPolylineDescriptor['pathType'],
		pathMaterial: VectorPolylineDescriptor['pathMaterial'],
		roadClass: string,
		isRoadwayMarked: boolean,
		lanesForward: number,
		lanesBackward: number,
		width: number,
		mercatorScale: number,
		seed: number,
		hasCenterLine: boolean,
		isMarkedMotorway: boolean
	): {
		material: GroundMaterial;
		widthScale: number;
		uvScale: number;
		uvScaleY: number;
		uvMinX: number;
		uvMaxX: number;
		uvFollowRoad: boolean;
		zIndex: number;
		needsUsageMask: boolean;
	}[] {
		const params: ReturnType<typeof VectorPolylineHandler.getPathParams> = [{
			// what a road of a material that is not listed below has always been drawn with
			material: 'water',
			widthScale: 1,
			uvScale: 1,
			uvScaleY: 1,
			uvMinX: 0,
			uvMaxX: 1,
			zIndex: 0,
			uvFollowRoad: false,
			needsUsageMask: false
		}];

		switch (pathType) {
			case 'footway': {
				switch (pathMaterial) {
					case 'wood': {
						params[0].material = 'wood_road';
						params[0].zIndex = ZIndexMap.WoodFootway;
						params[0].uvFollowRoad = true;
						params[0].uvScaleY = 4;
						params[0].uvMaxX = width / 4;
						break;
					}
					case 'asphalt': {
						params[0].material = 'asphalt';
						params[0].zIndex = ZIndexMap.AsphaltFootway;
						params[0].uvScale = 20;
						break;
					}
					default: {
						params[0].material = 'paving_stones';
						params[0].zIndex = ZIndexMap.Footway;
						params[0].uvScale = PavementSize * mercatorScale;
					}
				}
				break;
			}
			case 'roadway': {
				const uvXParams = getRoadUV(lanesForward, lanesBackward, seed, hasCenterLine, isMarkedMotorway);
				params[0].uvMinX = uvXParams.minX;
				params[0].uvMaxX = uvXParams.maxX;
				params[0].uvFollowRoad = true;

				switch (pathMaterial) {
					case 'asphalt': {
						params[0].material = isRoadwayMarked ? 'asphalt_road' : 'asphalt_unmarked_road';
						params[0].zIndex = AsphaltLevels[getRank(roadClass)];
						params[0].uvScaleY = 12;
						params[0].needsUsageMask = true;
						break;
					}
					case 'concrete': {
						params[0].material = isRoadwayMarked ? 'concrete_road' : 'concrete_unmarked_road';
						params[0].zIndex = ZIndexMap.ConcreteRoadway;
						params[0].uvScaleY = 12;
						params[0].needsUsageMask = true;
						break;
					}
					case 'wood': {
						params[0].material = 'wood_road';
						params[0].zIndex = ZIndexMap.WoodRoadway;
						params[0].uvScaleY = 4;
						params[0].uvMinX = 0;
						params[0].uvMaxX = width * mercatorScale / 4;
						params[0].needsUsageMask = true;
						break;
					}
					case 'cobblestone': {
						params[0].material = 'cobblestone';
						params[0].zIndex = ZIndexMap.CobblestoneRoadway;
						params[0].uvMinX = 0;
						params[0].uvMaxX = width * mercatorScale / 6;
						params[0].uvScaleY = 6;
						params[0].needsUsageMask = true;
						break;
					}
					case 'dirt': {
						params[0].uvFollowRoad = true;
						params[0].material = 'dirt_road';
						params[0].zIndex = ZIndexMap.DirtRoadway;
						params[0].widthScale = 1.7;
						params[0].uvMinX = 0;
						params[0].uvMaxX = 1;
						params[0].uvScaleY = width * mercatorScale;
						break;
					}
					case 'sand': {
						params[0].uvFollowRoad = true;
						params[0].material = 'sand_road';
						params[0].zIndex = ZIndexMap.SandRoadway;
						params[0].widthScale = 1.7;
						params[0].uvMinX = 0;
						params[0].uvMaxX = 1;
						params[0].uvScaleY = width * mercatorScale;
						break;
					}
				}
				break;
			}
			case 'cycleway': {
				params[0].material = 'cycleway';
				params[0].zIndex = ZIndexMap.Cycleway;
				params[0].uvFollowRoad = false;
				params[0].uvScale = 8;
				break;
			}
			case 'tramway': {
				params[0].material = 'rail';
				params[0].zIndex = ZIndexMap.Rail;
				params[0].widthScale = 2;
				params[0].uvFollowRoad = true;
				params[0].uvMinX = 0;
				params[0].uvMaxX = 1;
				params[0].uvScaleY = width * mercatorScale * 4;
				break;
			}
			case 'railway': {
				params[0].material = 'railway';
				params[0].zIndex = ZIndexMap.Railway;
				params[0].widthScale = 2;
				params[0].uvFollowRoad = true;
				params[0].uvMinX = 0;
				params[0].uvMaxX = 1;
				params[0].uvScaleY = width * mercatorScale * 4;

				params.push({
					material: 'railway_top',
					zIndex: ZIndexMap.RailwayOverlay,
					widthScale: 2,
					uvFollowRoad: true,
					uvMinX: 0,
					uvMaxX: 1,
					uvScaleY: width * mercatorScale * 4,
					uvScale: 1,
					needsUsageMask: false
				});
				params.push({
					material: 'rail',
					zIndex: ZIndexMap.Rail,
					widthScale: 2,
					uvFollowRoad: true,
					uvMinX: 0,
					uvMaxX: 1,
					uvScaleY: width * mercatorScale * 4,
					uvScale: 1,
					needsUsageMask: false
				});
				break;
			}
			case 'runway': {
				params[0].uvFollowRoad = false;
				params[0].material = 'asphalt';
				params[0].zIndex = ZIndexMap.Runway;
				params[0].uvScale = 10;
				break;
			}
		}

		return params;
	}

	private static getRoadSideFromDescriptor(descriptorValue: VectorPolylineDescriptor['side']): RoadSide {
		if (descriptorValue === 'left') {
			return RoadSide.Left;
		}

		if (descriptorValue === 'right') {
			return RoadSide.Right;
		}

		return RoadSide.Both;
	}

	private static getFenceParams(
		fenceType: VectorPolylineDescriptor['fenceMaterial'],
		height: number
	): {
		material: GroundMaterial;
		width: number;
	} {
		const materials: Record<VectorPolylineDescriptor['fenceMaterial'], {
			material: GroundMaterial;
			widthRatio: number;
		}> = {
			wood: {material: 'wood_fence', widthRatio: 1},
			concrete: {material: 'concrete_fence', widthRatio: 2},
			chainLink: {material: 'chain_link_fence', widthRatio: 1},
			metal: {material: 'metal_fence', widthRatio: 1.64}
		};

		const entry = materials[fenceType];

		return {
			material: entry.material,
			width: height * entry.widthRatio
		};
	}

	private static getWallParams(
		type: VectorPolylineDescriptor['wallType']
	): {
		material: GroundMaterial;
		uvScaleX: number;
		uvScaleY: number;
	} {
		const materials: Record<VectorPolylineDescriptor['wallType'], {
			material: GroundMaterial;
			scaleX: number;
			scaleY: number;
		}> = {
			stone: {material: 'stone_wall', scaleX: 4, scaleY: 4},
			concrete: {material: 'concrete_wall', scaleX: 4.5, scaleY: 3},
			hedge: {material: 'hedge', scaleX: 3, scaleY: 3},
		};

		const entry = materials[type];

		return {
			material: entry.material,
			uvScaleX: entry.scaleX,
			uvScaleY: entry.scaleY
		};
	}
}
