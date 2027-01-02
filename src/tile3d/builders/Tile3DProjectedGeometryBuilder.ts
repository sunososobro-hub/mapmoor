import Vec2 from '../../math/Vec2.ts';
import Tile3DProjectedGeometry, {FarGeometry} from '../features/Tile3DProjectedGeometry.ts';
import Tile3DMultipolygon from './Tile3DMultipolygon.ts';
import Tile3DRing, {Tile3DRingType} from './Tile3DRing.ts';
import AABB3D from '../../math/AABB3D.ts';
import Vec3 from '../../math/Vec3.ts';
import SurfaceBuilder, {SurfaceBuilderOrientation} from './SurfaceBuilder.ts';
import RoadBuilder, {RoadSide} from './RoadBuilder.ts';
import {projectGeometryOnTerrain, projectLineOnTerrain} from './utils.ts';
import FenceBuilder from './FenceBuilder.ts';
import Tile3DTerrainMaskGeometry from '../features/Tile3DTerrainMaskGeometry.ts';
import {type FinerMaterial, FringeFlag, getMaterialNumber, GroundMaterial, GroundMaterialNumbers} from '../groundMaterials.ts';
import {appendArrayInPlace} from '../arrays.ts';

const SoftGrounds: GroundMaterial[] = [
	'water', 'shore', 'manicured_grass', 'rock',
	'sand', 'garden', 'soil', 'grass',
	'forest_floor', 'farmland_1', 'farmland_2', 'farmland_3'
];

/** Plants, soil and water end where a road is cut into the land; what is paved goes on */
const isWater = (material: GroundMaterial | FinerMaterial): boolean => material === 'water' || material === 'shore';

const isSoftGround = (material: GroundMaterial | FinerMaterial): boolean => SoftGrounds.includes(<GroundMaterial>material);

interface GeometryArrays {
	position: number[];
	uv: number[];
	normal: number[];
	textureId: number[];
}

export default class Tile3DProjectedGeometryBuilder {
	private readonly arrays: GeometryArrays = {position: [], uv: [], normal: [], textureId: []};
	/** As it looks in the distance, see `FarGeometry`. Null as long as that is the same */
	private far: GeometryArrays = null;
	private readonly terrainMaskPositions: number[] = [];
	private readonly boundingBox: AABB3D = new AABB3D();
	private readonly multipolygon: Tile3DMultipolygon = new Tile3DMultipolygon();
	private zIndex: number = 0;

	public constructor(
		/** Which number the game gives each material */
		private readonly materialNumbers: GroundMaterialNumbers,
		multipolygon?: Tile3DMultipolygon
	) {
		if (multipolygon) {
			this.multipolygon = multipolygon;
		}
	}

	public addRing(type: Tile3DRingType, nodes: Vec2[]): void {
		const ring = new Tile3DRing(type, nodes);
		this.multipolygon.addRing(ring);
	}

	public setZIndex(value: number): void {
		this.zIndex = value;
	}

	public addPolygon(
		{
			material,
			height,
			uvScale = 1,
			isOriented = false,
			stretch = false,
			orientation = SurfaceBuilderOrientation.Along,
			addUsageMask,
			isPlanted = false
		}: {
			height: number;
			material: GroundMaterial | FinerMaterial;
			uvScale?: number;
			isOriented?: boolean;
			stretch?: boolean;
			orientation?: SurfaceBuilderOrientation;
			addUsageMask?: boolean;
			/** Grass that somebody put on the road itself: it does not end where the ground is made */
			isPlanted?: boolean;
		}
	): void {
		const surface = SurfaceBuilder.build({
			multipolygon: this.multipolygon,
			isOriented: isOriented,
			orientation: orientation,
			stretch: stretch,
			uvScale: uvScale
		});

		this.projectAndAddGeometry({
			position: surface.position,
			uv: surface.uv,
			material,
			height: height,
			isSoft: !isPlanted && isSoftGround(material)
		});

		if (addUsageMask) {
			this.addMaskGeometry(surface.position);
		}
	}

	/**
	 * A strip along every ring, half inside and half outside, to be drawn in ragged patches: the area
	 * then does not end in a straight line. material: that of the area. No usage mask: it is not built-up land
	 */
	public addFringe({width, material}: {width: number; material: GroundMaterial | FinerMaterial}): void {
		for (const ring of this.multipolygon.rings) {
			const road = RoadBuilder.build({
				vertices: ring.nodes,
				width,
				// U runs across the strip, 0 to 1
				uvFollowRoad: true,
				uvMinX: 0,
				uvMaxX: 1
			});

			this.projectAndAddGeometry({
				position: road.position,
				uv: road.uv,
				material,
				isFringe: true,
				height: 0
			});
		}
	}

	public addPath(
		{
			vertexAdjacentToStart = null,
			vertexAdjacentToEnd = null,
			width,
			uvFollowRoad,
			uvScale = 1,
			uvScaleY = 1,
			side = RoadSide.Both,
			uvMinX = 0,
			uvMaxX = 1,
			uvStartY = 0,
			height = 0,
			material
		}: {
			vertexAdjacentToStart?: Vec2;
			vertexAdjacentToEnd?: Vec2;
			width: number;
			uvFollowRoad: boolean;
			uvScale?: number;
			uvScaleY?: number;
			side?: RoadSide;
			uvMinX?: number;
			uvMaxX?: number;
			/** V where the path begins */
			uvStartY?: number;
			height?: number;
			material: GroundMaterial | FinerMaterial;
		}
	): void {
		const road = RoadBuilder.build({
			vertices: this.multipolygon.rings[0].nodes,
			vertexAdjacentToStart,
			vertexAdjacentToEnd,
			width,
			uvFollowRoad,
			uvScale,
			uvScaleY,
			side,
			uvMinX,
			uvMaxX
		});

		if (uvStartY !== 0) {
			for (let i = 1; i < road.uv.length; i += 2) {
				road.uv[i] += uvStartY;
			}
		}

		this.projectAndAddGeometry({
			position: road.position,
			uv: road.uv,
			material,
			height
		});

		this.addMaskGeometry(road.position);
	}

	public addFence(
		{
			minHeight,
			height,
			width,
			material
		}: {
			minHeight: number;
			height: number;
			width: number;
			material: GroundMaterial | FinerMaterial;
		}
	): void {
		const ring = this.multipolygon.rings[0];

		this.addFenceAlong(ring.nodes, {
			minHeight: minHeight,
			height: height,
			uvWidth: width,
			uvHeight: 1
		}, material);
	}

	private addFenceAlong(
		nodes: Vec2[],
		size: {minHeight: number; height: number; uvWidth: number; uvHeight: number},
		material: GroundMaterial | FinerMaterial
	): void {
		const build = (isFar: boolean): Pick<GeometryArrays, 'position' | 'normal' | 'uv'>[] =>
			projectLineOnTerrain(nodes, isFar).map(({vertices, startProgress}) =>
				FenceBuilder.build({vertices, ...size, uvHorizontalOffset: startProgress})
			);
		const count = (fences: {position: number[]}[]): number => fences.reduce((sum, {position}) => sum + position.length, 0);
		const textureId = getMaterialNumber(this.materialNumbers, material);
		const near = build(false);
		const far = build(true);

		if (count(far) !== count(near)) {
			this.startFar();
		}

		for (const {position, normal, uv} of near) {
			appendVertices(this.arrays, position, normal, uv, textureId);
			this.addVerticesToBoundingBox(position);
		}

		if (this.far) {
			for (const {position, normal, uv} of far) {
				appendVertices(this.far, position, normal, uv, textureId);
			}
		}
	}

	public addExtrudedPath(
		{
			width,
			height,
			material,
			textureScaleX,
			textureScaleY
		}: {
			width: number;
			height: number;
			material: GroundMaterial | FinerMaterial;
			textureScaleX: number;
			textureScaleY: number;
		}
	): void {
		const road = RoadBuilder.build({
			vertices: this.multipolygon.rings[0].nodes,
			width: width,
			uvFollowRoad: true,
			uvScaleY: textureScaleY,
			uvMinX: 0,
			uvMaxX: width / textureScaleX
		});

		this.projectAndAddGeometry({
			position: road.position,
			uv: road.uv,
			material,
			height: height
		});

		this.addFenceAlong(road.border, {
			minHeight: 0,
			height: height,
			uvWidth: textureScaleX,
			uvHeight: height / textureScaleY
		}, material);
	}

	private projectAndAddGeometry(
		{
			position,
			uv,
			material,
			height = 0,
			isSoft = isSoftGround(material),
			isFringe = false
		}: {
			position: number[];
			uv: number[];
			material: GroundMaterial | FinerMaterial;
			height?: number;
			isSoft?: boolean;
			isFringe?: boolean;
		}
	): void {
		const textureId = getMaterialNumber(this.materialNumbers, material) + (isFringe ? FringeFlag : 0);
		const projected = projectGeometryOnTerrain({position, uv, height, isSoft, isWater: !isFringe && isWater(material)});

		if (projected.far) {
			this.startFar();
		}

		// x: how much of the ground is made here (earthworksCutter); what grows on the land ends there
		appendVertices(this.arrays, projected.position, projected.share.flatMap(share => [share, 1, 0]), projected.uv, textureId);
		this.addVerticesToBoundingBox(projected.position);

		if (this.far) {
			const {position: farPosition, uv: farUV} = projected.far ?? projected;

			appendVertices(this.far, farPosition, new Array(farPosition.length / 3).fill([0, 1, 0]).flat(), farUV, textureId);
		}
	}

	/** From here on the distance is another picture; up to here it was the same */
	private startFar(): void {
		const {position, uv, normal, textureId} = this.arrays;

		this.far ??= {position: [...position], uv: [...uv], normal: [...normal], textureId: [...textureId]};
	}

	private addMaskGeometry(position: number[]): void {
		for (let i = 0; i < position.length; i += 3) {
			this.terrainMaskPositions.push(position[i], position[i + 2]);
		}
	}

	private addVerticesToBoundingBox(vertices: number[]): void {
		const tempVec3 = new Vec3();

		for (let i = 0; i < vertices.length; i += 3) {
			tempVec3.set(vertices[i], vertices[i + 1], vertices[i + 2]);
			this.boundingBox.includePoint(tempVec3);
		}
	}

	public getGeometry(): Tile3DProjectedGeometry {
		return {
			type: 'projected',
			zIndex: this.zIndex,
			boundingBox: this.boundingBox,
			...toBuffers(this.arrays),
			...(this.far && {far: toBuffers(this.far)})
		};
	}

	public getTerrainMaskGeometry(): Tile3DTerrainMaskGeometry {
		return {
			type: 'mask',
			positionBuffer: new Float32Array(this.terrainMaskPositions)
		};
	}
}

function appendVertices({position, normal, uv, textureId}: GeometryArrays, newPosition: number[], newNormal: number[], newUV: number[], id: number): void {
	appendArrayInPlace(position, newPosition);
	appendArrayInPlace(normal, newNormal);
	appendArrayInPlace(uv, newUV);
	appendArrayInPlace(textureId, new Array(newPosition.length / 3).fill(id));
}

function toBuffers({position, normal, uv, textureId}: GeometryArrays): FarGeometry {
	return {
		positionBuffer: new Float32Array(position),
		normalBuffer: new Float32Array(normal),
		uvBuffer: new Float32Array(uv),
		textureIdBuffer: new Uint8Array(textureId)
	};
}
