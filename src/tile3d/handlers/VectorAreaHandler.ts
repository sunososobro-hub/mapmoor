import earcut from 'earcut';
import simplify from 'simplify-js';
import Handler, {RequestedHeightParams} from './Handler.ts';
import Tile3DExtrudedGeometryBuilder, {RoofType} from '../builders/Tile3DExtrudedGeometryBuilder.ts';
import Tile3DMultipolygon from '../builders/Tile3DMultipolygon.ts';
import Tile3DProjectedGeometryBuilder from '../builders/Tile3DProjectedGeometryBuilder.ts';
import Tile3DRing, {Tile3DRingType} from '../builders/Tile3DRing.ts';
import {SurfaceBuilderOrientation} from '../builders/SurfaceBuilder.ts';
import {BuildingMaterial, BuildingMaterialNumbers} from '../buildingMaterials.ts';
import Tile3DFeature from '../features/Tile3DFeature.ts';
import Tile3DInstance, {Tile3DInstanceType} from '../features/Tile3DInstance.ts';
import {ZIndexMap} from '../features/Tile3DProjectedGeometry.ts';
import {chooseGround, GroundMaterial, GroundSettings, PavementSize, SlabSize} from '../groundMaterials.ts';
import {getForestTextureIdFromType, getTreeHeightRangeFromTextureId, getTreeTextureScaling} from '../utils.ts';
import getArcade, {Arcade, ArcadeRoad} from '../taiwan/arcade.ts';
import getTaiwanBuildingStyle, {HouseLevelHeight, HouseMaxLevels, IronRoof} from '../taiwan/buildingStyle.ts';
import {planSite, Site, SitePoint, SiteRoad} from '../taiwan/constructionSite.ts';
import type {BuildingColors, ShopSignShape} from '../taiwan/gameValues.ts';
import {getOrchard, suitsGround} from '../taiwan/orchard.ts';
import {getRoofPosts, MaxPostHeight} from '../taiwan/roofPosts.ts';
import {isSanheyuan} from '../taiwan/sanheyuan.ts';
import type {OpeningRect, WallLine} from '../openings.ts';
import getShopFront, {getWallSigns, hasShopFront, hasTallShopFront, Point, WallSign} from '../taiwan/shopFront.ts';
import {getBuried, planFloor} from '../slopeFloor.ts';
import SeededRandom from '../../math/SeededRandom.ts';
import Vec2 from '../../math/Vec2.ts';
import Vec3 from '../../math/Vec3.ts';
import RoadGraph from '../../road-graph/RoadGraph.ts';
import OSMReference from '../../vector/features/OSMReference.ts';
import VectorArea, {VectorAreaRing, VectorAreaRingType} from '../../vector/features/VectorArea.ts';
import VectorNode from '../../vector/features/VectorNode.ts';
import {VectorAreaDescriptor} from '../../vector/qualifiers/descriptors.ts';

const TileSize = 611.4962158203125;
// Metres
const MinSlopeForFoundation = 0.1;
const FoundationDepth = 1.5;
/** A road behind a house ends so far below its roof. Meters */
const RoofAboveGround = 0.3;
const MaxBlankFoundation = 2.5;
const FoundationStorey = 3;
// Corrugated sheet turned on its side reads as a rolling shutter
const ShutterTextureSize = 2.4;

/** The ceiling under the upper floors, just below their soffit so the two don't flicker */
const CeilingDrop = 0.02;

/** Areas of land with a ragged edge, and how wide it is in meters. Courts, water and pavements keep their lines */
const FringeWidths: Partial<Record<GroundMaterial, number>> = {
	manicured_grass: 5, garden: 5, soil: 5, grass: 5,
	rock: 5, sand: 5, forest_floor: 5, generic_pitch: 5,
	farmland_1: 5, farmland_2: 5, farmland_3: 5,
	asphalt: 2, gravel: 3
};

/** One repeat of the picture on ground the map says nothing about: meters, or map units as the areas that have it always did */
const BareGround: Partial<Record<GroundMaterial, {meters?: number; units?: number}>> = {
	concrete: {meters: SlabSize}, paving_stones: {meters: PavementSize}, gravel: {meters: 2}, forest_floor: {units: 15}, soil: {units: 25}, grass: {units: 25},
	sand: {units: 12}, rock: {units: 32}, asphalt: {units: 20}, cobblestone: {units: 6}
};

/** The soil along the paths of a park lies on its grass, and under all the map draws: between `Quay` and `Grass` of `ZIndexMap` */
const PathsideZIndex = 0.8;

/** What the game says about its buildings */
export interface BuildingSettings {
	materialNumbers: BuildingMaterialNumbers;
	/** Those of Taiwan; a building elsewhere has the colors of the map */
	colors: BuildingColors;
	/** In Taiwan: how many levels a house-sized building gets that the map says nothing about, least and most. 2 to 4 when left out */
	houseLevels?: readonly [number, number];
	/** Of a house made of parts, in meters: a front has one shop sign for each */
	houseWidth: number;
	signShape: ShopSignShape;
	/** Walls that meet at less than this many degrees look round */
	smoothNormalsAngle?: number;
	/** A mark on a building by its use on the map (`school`…, undefined where it says none): comes back as `isFlagged` */
	flagBuilding?: (kind: string | undefined) => boolean;
	/**
	 * On a slope the ground floor is level with the ground along the wall facing the nearest road, and the ground is asked for
	 * all along the walls, not only at the corners (#69). Left out: the lowest corner, or the highest for `buildingFoundation`
	 */
	floorToRoad?: boolean;
	/** With `floorToRoad`: the ground was cut level for the houses (`houses` of `createEarthworks`), so a hill behind one never lifts its floor (#120) */
	isGroundCut?: boolean;
}

export interface AreaSettings {
	ground: GroundSettings;
	buildings: BuildingSettings;
}

export default class VectorAreaHandler implements Handler {
	private readonly osmReference: OSMReference;
	private descriptor: VectorAreaDescriptor;
	/** Those of the area it was made for: told apart by them */
	public readonly rings: VectorAreaRing[];
	private mercatorScale: number = 1;
	private terrainMinHeight: number = 0;
	private terrainMaxHeight: number = 0;
	private multipolygon: Tile3DMultipolygon = null;
	private isInTaiwan: boolean = false;
	private instances: Tile3DInstance[] = [];
	private ironRoof: IronRoof | null = null;
	/** Nobody knows how many storeys it has, and its kind does not say so either */
	private isHeightFree: boolean = false;
	private shopFrontRoads: Point[][] | null = null;
	private arcadeRoads: ArcadeRoad[] = [];
	private isHouse: (x: number, y: number) => boolean;
	private readonly groundHeights: Map<string, number> = new Map();
	/** The highest ground along the front, with `floorToRoad`; -Infinity where no road is near */
	private frontHeight: number = -Infinity;
	private floorRoads: Point[][] | null = null;
	private templeRidge: boolean = false;
	private site: Site = null;
	private schoolCorridors: boolean = false;

	public constructor(feature: VectorArea, private readonly settings: AreaSettings) {
		this.osmReference = feature.osmReference;
		this.descriptor = feature.descriptor;
		this.rings = feature.rings;

		this.simplify();
	}

	private simplify(): void {
		if (this.descriptor.type === 'roadwayIntersection' || this.descriptor.type === 'building') {
			return;
		}

		const multipolygon = this.getMultipolygon();
		const initialArea = multipolygon.getArea();

		if (initialArea < 5) {
			return;
		}

		for (const ring of this.rings) {
			ring.nodes = VectorAreaHandler.simplifyNodes(ring.nodes);
		}

		this.multipolygon = null;
	}

	public setRoadGraph(graph: RoadGraph): void {

	}

	public setMercatorScale(scale: number): void {
		this.mercatorScale = scale;
	}

	/** Must be called after the mercator scale is set */
	public applyTaiwanStyle(): void {
		this.isInTaiwan = true;

		if (this.descriptor.type !== 'building') {
			return;
		}

		const multipolygon = this.getMultipolygon();
		const builder = this.createBuilder(multipolygon);
		const {descriptor, ironRoof, templeRidge, schoolCorridors} = getTaiwanBuildingStyle(this.descriptor, {
			id: this.osmReference.id || 0,
			area: multipolygon.getArea() / (this.mercatorScale ** 2),
			rectangularity: builder.getAreaToOMBBRatio(),
			isCourtyard: this.rings.length === 1 && isSanheyuan(
				this.rings[0].nodes.slice(1).map(n => [n.x / this.mercatorScale, n.y / this.mercatorScale])
			)
		}, this.settings.buildings.colors, this.settings.buildings.houseLevels);

		this.isHeightFree = this.descriptor.buildingFoundation && this.descriptor.buildingWindows && !templeRidge && !schoolCorridors &&
			!(this.descriptor.buildingRoofHeight > 0) && !(descriptor.buildingRoofHeight > 0);
		this.descriptor = descriptor;
		this.ironRoof = ironRoof;
		this.templeRidge = templeRidge === true;
		this.schoolCorridors = schoolCorridors === true;
	}

	/** Orchards on farmland leave out the plants which would stand in a house */
	public keepClearOfHouses(isHouse: (x: number, y: number) => boolean): void {
		this.isHouse = isHouse;
	}

	/** Gives this house a shutter front towards these roads, if it is that kind of house */
	public addShopFront(roads: Point[][], arcadeRoads: ArcadeRoad[] = []): void {
		this.shopFrontRoads = roads;
		this.arcadeRoads = arcadeRoads;
	}

	/** The roads the ground floor is level with, for `floorToRoad`; without them those of the shop front */
	public setFloorRoads(roads: Point[][]): void {
		this.floorRoads = roads;
	}

	/** A half-built high-rise on this construction site, if there is room between these houses and roads (#199) */
	public planConstruction(buildings: SitePoint[][], roads: SiteRoad[]): SitePoint[][] {
		const isFootprint = this.descriptor.type === 'buildingConstruction';

		if (!isFootprint && this.descriptor.type !== 'construction') {
			return [];
		}

		const outer = this.rings.find(ring => ring.type !== VectorAreaRingType.Inner);

		if (!outer) {
			return [];
		}

		const toPoints = (nodes: VectorNode[]): SitePoint[] => nodes.map(n => [n.x, n.y]);
		const outline = toPoints(outer.nodes);
		const poi = this.getMultipolygon().getPoleOfInaccessibility();

		// One tile builds it: the one its middle is in
		if (poi.x < 0 || poi.y < 0 || poi.x >= TileSize || poi.y >= TileSize) {
			return [];
		}

		this.site = planSite({
			outline,
			holes: this.rings.filter(ring => ring.type === VectorAreaRingType.Inner).map(ring => toPoints(ring.nodes)),
			center: [poi.x, poi.y],
			isFootprint,
			buildings,
			roads,
			seed: this.osmReference.id || 0,
			levels: this.descriptor.buildingLevels,
			scale: this.mercatorScale
		});

		return this.site?.taken ?? [];
	}

	public isBuildingConstruction(): boolean {
		return this.descriptor.type === 'buildingConstruction';
	}

	private createBuilder(multipolygon: Tile3DMultipolygon): Tile3DExtrudedGeometryBuilder {
		const {materialNumbers, smoothNormalsAngle} = this.settings.buildings;

		return new Tile3DExtrudedGeometryBuilder(this.osmReference, multipolygon, materialNumbers, smoothNormalsAngle);
	}

	private getMultipolygon(): Tile3DMultipolygon {
		if (this.multipolygon === null) {
			this.multipolygon = new Tile3DMultipolygon();

			for (const ring of this.rings) {
				const type = ring.type === VectorAreaRingType.Inner ? Tile3DRingType.Inner : Tile3DRingType.Outer;
				const nodes = ring.nodes.map(node => new Vec2(node.x, node.y));

				this.multipolygon.addRing(new Tile3DRing(type, nodes));
			}

			if (this.descriptor.ombb) {
				const [a, b, c, d] = this.descriptor.ombb.map(({x, y}) => new Vec2(x, y));

				this.multipolygon.setOMBB([a, b, c, d]);
			}

			if (this.descriptor.poi) {
				this.multipolygon.setPoleOfInaccessibility(this.descriptor.poi);
			}
		}

		return this.multipolygon;
	}

	public getRequestedHeightPositions(): RequestedHeightParams {
		if (this.descriptor.type === 'farmland' && this.isInTaiwan) {
			const rings = this.rings.slice()
				.sort((a, b) => Number(a.type === VectorAreaRingType.Inner) - Number(b.type === VectorAreaRingType.Inner))
				.map(ring => ring.nodes.map(node => new Vec2(node.x, node.y)));
			const orchard = getOrchard(this.osmReference.id, rings, this.mercatorScale, TileSize, this.isHouse);

			if (!orchard) {
				return null;
			}

			return {
				positions: new Float64Array(orchard.plants.flatMap(p => [p.x, p.y])),
				callback: (heights: Float64Array): void => {
					if (!suitsGround(orchard.type, heights)) {
						return;
					}

					orchard.plants.forEach(({x, y, scale}, i) => {
						const instance = this.createGenericInstance(x, heights[i], y, orchard.type);

						instance.scale *= scale;

						// The rows of a paddy are square to each other: turned any other way the patches leave gaps
						if (orchard.type === 'rice') {
							instance.rotation = Math.floor(instance.rotation / (Math.PI / 2)) * Math.PI / 2;
						}

						this.instances.push(instance);
					});
				}
			};
		}

		if (this.descriptor.type === 'building' || this.descriptor.type === 'buildingPart') {
			const positions: number[] = [];

			for (const ring of this.rings) {
				for (const vertex of ring.nodes) {
					positions.push(vertex.x, vertex.y);
				}
			}

			const corners = positions.length / 2;
			const outer = this.settings.buildings?.floorToRoad ? this.rings.find(ring => ring.type !== VectorAreaRingType.Inner) : null;
			const plan = outer ? planFloor(
				outer.nodes.map(node => <Point>[node.x, node.y]), this.floorRoads ?? this.shopFrontRoads ?? [], this.mercatorScale
			) : null;

			for (const [x, z] of plan?.samples ?? []) {
				positions.push(x, z);
			}

			return {
				positions: new Float64Array(positions),
				callback: (heights: Float64Array): void => {
					let minHeight = Infinity;
					let maxHeight = -Infinity;

					for (let i = 0; i < heights.length; i++) {
						if (i < corners) {
							this.groundHeights.set(`${positions[i * 2]},${positions[i * 2 + 1]}`, heights[i]);
						} else if (plan.isFront[i - corners]) {
							this.frontHeight = Math.max(this.frontHeight, heights[i]);
						}

						minHeight = Math.min(minHeight, heights[i]);
						maxHeight = Math.max(maxHeight, heights[i]);
					}

					this.terrainMinHeight = minHeight;
					this.terrainMaxHeight = maxHeight;
				}
			};
		}

		if (this.descriptor.type === 'forest') {
			const points2D = this.getMultipolygon().populateWithPoints(
				Math.floor(40 / this.mercatorScale),
				TileSize
			);
			const points3D: Vec3[] = [];
			const positions: number[] = [];

			for (const point of points2D) {
				if (point.x < 0 || point.y < 0 || point.x > TileSize || point.y > TileSize) {
					continue;
				}

				positions.push(point.x, point.y);
				points3D.push(new Vec3(point.x, 0, point.y));
			}

			return {
				positions: new Float64Array(positions),
				callback: (heights: Float64Array): void => {
					for (let i = 0; i < points3D.length; i++) {
						const x = points3D[i].x;
						const y = heights[i];
						const z = points3D[i].z;

						this.instances.push(this.createTree(x, y, z));
					}
				}
			};
		}

		if (this.descriptor.type === 'shrubbery') {
			const points2D = this.getMultipolygon().populateWithPoints(
				Math.floor(80 / this.mercatorScale),
				TileSize
			);
			const points3D: Vec3[] = [];
			const positions: number[] = [];

			for (const point of points2D) {
				if (point.x < 0 || point.y < 0 || point.x > TileSize || point.y > TileSize) {
					continue;
				}

				positions.push(point.x, point.y);
				points3D.push(new Vec3(point.x, 0, point.y));
			}

			return {
				positions: new Float64Array(positions),
				callback: (heights: Float64Array): void => {
					for (let i = 0; i < points3D.length; i++) {
						const x = points3D[i].x;
						const y = heights[i];
						const z = points3D[i].z;

						this.instances.push(this.createShrub(x, y, z));
					}
				}
			};
		}

		if (this.site) {
			const {parts, corners} = this.site;
			// The building stands on its highest corner, the crane and the fence with it
			const positions = corners.flat();

			return {
				positions: new Float64Array(positions),
				callback: (heights: Float64Array): void => {
					const ground = Math.max(...heights) * this.mercatorScale;

					for (const {type, x, z, dy, rotation, scale} of parts) {
						this.instances.push({type: 'instance', instanceType: type, x, y: ground + dy, z, scale, rotation});
					}
				}
			};
		}

		if (this.descriptor.type === 'construction') {
			const center = this.getMultipolygon().getPoleOfInaccessibility();

			if (center.x < 0 || center.y < 0 || center.x > TileSize || center.y > TileSize) {
				return null;
			}

			let instanceType: Tile3DInstanceType = null;

			if (center.z > 12 * this.mercatorScale) {
				instanceType = 'trackedCrane';
			}

			if (center.z > 32 * this.mercatorScale) {
				instanceType = 'towerCrane';
			}

			if (instanceType) {
				return {
					positions: new Float64Array([center.x, center.y]),
					callback: (heights: Float64Array): void => {
						const instance = this.createGenericInstance(center.x, heights[0], center.y, instanceType);
						this.instances.push(instance);
					}
				};
			}
		}

		return null;
	}

	public getFeatures(): Tile3DFeature[] {
		switch (this.descriptor.type) {
			case 'building':
			case 'buildingPart':
				return this.handleBuilding();
			case 'water': {
				return this.handleGenericSurface({
					material: 'water',
					isOriented: false,
					zIndex: ZIndexMap.Water
				});
			}
			case 'pitch': {
				const materials = <const>{
					football: 'football_pitch',
					basketball: 'basketball_pitch',
					tennis: 'tennis_court',
					generic: 'generic_pitch'
				};
				const material = materials[this.descriptor.pitchType];

				if (material === 'generic_pitch') {
					return this.handleGenericSurface({
						material,
						isOriented: false,
						uvScale: 20,
						zIndex: ZIndexMap.Pitch
					});
				}

				return this.handleGenericSurface({
					material,
					isOriented: true,
					stretch: true,
					zIndex: ZIndexMap.Pitch
				});
			}
			case 'manicuredGrass': {
				return this.handleGenericSurface({
					material: 'manicured_grass',
					isOriented: false,
					zIndex: ZIndexMap.ManicuredGrass,
					uvScale: 20,
				});
			}
			case 'garden': {
				return this.handleGenericSurface({
					material: 'garden',
					isOriented: false,
					zIndex: ZIndexMap.Garden,
					uvScale: 16,
				});
			}
			case 'construction': {
				const features: Tile3DFeature[] = this.handleGenericSurface({
					material: 'soil',
					isOriented: false,
					zIndex: ZIndexMap.Construction,
					uvScale: 25,
				});

				features.push(...this.instances);

				return features;
			}
			case 'buildingConstruction': {
				return [
					...this.handleGenericSurface({
						material: 'soil',
						isOriented: false,
						zIndex: ZIndexMap.Construction,
						uvScale: 25,
					}),
					...this.instances
				];
			}
			case 'grass': {
				return this.handleGenericSurface({
					material: 'grass',
					isOriented: false,
					zIndex: ZIndexMap.Grass,
					uvScale: 25,
				});
			}
			case 'rock': {
				return this.handleGenericSurface({
					material: 'rock',
					isOriented: false,
					zIndex: ZIndexMap.Rock,
					uvScale: 32,
				});
			}
			case 'sand': {
				return this.handleGenericSurface({
					material: 'sand',
					isOriented: false,
					zIndex: ZIndexMap.Sand,
					uvScale: 12,
				});
			}
			case 'farmland': {
				// this.instances holds the betel palms or bananas, if the plot is an orchard
				const rnd = new SeededRandom(this.osmReference.id);
				const textureCount = 3;
				const texture = Math.floor(rnd.generate() * textureCount);

				return [
					...this.instances,
					...this.handleGenericSurface({
						material: (<const>['farmland_1', 'farmland_2', 'farmland_3'])[texture],
						isOriented: true,
						stretch: false,
						orientation: SurfaceBuilderOrientation.Across,
						zIndex: ZIndexMap.Farmland,
						uvScale: 50
					})
				];
			}
			case 'asphalt': {
				return this.handleGenericSurface({
					material: 'asphalt',
					isOriented: false,
					zIndex: ZIndexMap.AsphaltArea,
					uvScale: 20,
					addUsageMask: true,
				});
			}
			case 'roadwayArea': {
				return this.handleGenericSurface({
					material: 'asphalt',
					isOriented: false,
					zIndex: ZIndexMap.RoadwayArea,
					uvScale: 20,
					addUsageMask: true,
				});
			}
			case 'roadwayIntersection': {
				return this.handleRoadIntersection();
			}
			case 'pavement': {
				return this.handleGenericSurface({
					material: 'paving_stones',
					isOriented: false,
					zIndex: ZIndexMap.FootwayArea,
					uvScale: PavementSize * this.mercatorScale,
				});
			}
			case 'quay': {
				return this.handleGenericSurface({
					material: 'concrete',
					isOriented: false,
					zIndex: ZIndexMap.Quay,
					uvScale: SlabSize * this.mercatorScale,
					addUsageMask: true,
				});
			}
			case 'ground': {
				const material = <GroundMaterial>this.descriptor.material;
				const repeat = BareGround[material];

				// A name from another version of the rules: the land is left as it is
				return repeat ? this.handleGenericSurface({
					material,
					isOriented: false,
					zIndex: this.descriptor.isPathside ? PathsideZIndex : ZIndexMap.Quay,
					uvScale: repeat.units ?? repeat.meters * this.mercatorScale,
					addUsageMask: material === 'concrete'
				}) : [];
			}
			case 'helipad': {
				return [
					...this.handleGenericSurface({
						material: 'helipad',
						isOriented: true,
						stretch: true,
						zIndex: ZIndexMap.Helipad
					}),
					...this.handleGenericSurface({
						material: 'paving_stones',
						isOriented: false,
						zIndex: ZIndexMap.FootwayArea,
						uvScale: 10,
					})
				];
			}
			case 'forest': {
				return this.instances;
			}
			case 'shrubbery': {
				return [
					...this.instances,
					...this.handleGenericSurface({
						material: 'forest_floor',
						isOriented: false,
						zIndex: ZIndexMap.ShrubberySoil,
						uvScale: 15,
					})
				];
			}
		}

		return [];
	}

	private handleRoadIntersection(): Tile3DFeature[] {
		const params: Record<
			VectorAreaDescriptor['intersectionMaterial'],
			{material: GroundMaterial; scale: number}
		> = {
			asphalt: {material: 'asphalt', scale: 20},
			concrete: {material: 'concrete_intersection', scale: 20},
			cobblestone: {material: 'cobblestone', scale: 6},
		};

		const {material, scale} = params[this.descriptor.intersectionMaterial] ?? params.asphalt;

		return this.handleGenericSurface({
			material,
			isOriented: false,
			zIndex: ZIndexMap.AsphaltArea,
			uvScale: scale,
			addUsageMask: true
		});
	}

	/**
	 * A house that stands below the road behind it has its roof above that road, or the sidewalk would lie on the roof (#120). Only where the
	 * map does not say how high it is, by whole storeys, and none at all where as many as a house here may have are not enough
	 */
	private raiseRoof(floor: number): void {
		if (!this.settings.buildings?.isGroundCut || !this.isHeightFree) {
			return;
		}

		const {buildingLevels, buildingHeight} = this.descriptor;
		const more = Math.ceil((this.terrainMaxHeight + RoofAboveGround - floor - buildingHeight) / HouseLevelHeight);

		if (more > 0 && buildingLevels + more <= (this.settings.buildings.houseLevels?.[1] ?? HouseMaxLevels)) {
			this.descriptor = {...this.descriptor, buildingLevels: buildingLevels + more, buildingHeight: buildingHeight + more * HouseLevelHeight};
		}
	}

	private handleBuilding(): Tile3DFeature[] {
		const multipolygon = this.getMultipolygon();
		const builder = this.createBuilder(multipolygon);

		const noDefaultRoof = builder.getAreaToOMBBRatio() < 0.75 || multipolygon.getArea() < 10;
		const roofParams = this.getRoofParams(noDefaultRoof);

		const facadeMinHeight = this.getFloorHeight();

		this.raiseRoof(facadeMinHeight);

		const foundationHeight = this.terrainMaxHeight - this.terrainMinHeight;

		// A canopy stands on posts; where none can stand it is left out, not left hanging (#949)
		const roofPosts = this.descriptor.buildingRoofOnly ? this.getPosts(multipolygon) : null;

		if (roofPosts && !roofPosts.length) {
			return [];
		}

		if (this.ironRoof) {
			this.addIronRoof(builder, facadeMinHeight);
		}

		const {skirt, facadeHeightOverride} = this.ironRoof ? {
			skirt: null,
			facadeHeightOverride: undefined
		} : builder.addRoof({
			terrainHeight: facadeMinHeight,
			type: roofParams.type,
			buildingHeight: this.descriptor.buildingHeight,
			minHeight: this.descriptor.buildingHeight - this.descriptor.buildingRoofHeight,
			height: this.descriptor.buildingRoofHeight,
			direction: this.descriptor.buildingRoofDirection,
			orientation: this.descriptor.buildingRoofOrientation,
			angle: this.descriptor.buildingRoofAngle,
			material: roofParams.material,
			color: roofParams.color,
			scaleX: roofParams.scaleX,
			scaleY: roofParams.scaleY,
			isStretched: roofParams.isStretched,
			flip: false
		});

		const facadeParams = this.getFacadeParams();

		const wallHeight = facadeHeightOverride ?? (this.descriptor.buildingHeight - this.descriptor.buildingRoofHeight);
		const isTown = this.shopFrontRoads && !this.templeRidge;
		const isTall = isTown && hasTallShopFront(this.descriptor);
		const isLow = isTown && hasShopFront(this.descriptor);
		// Not under a roof which has walls of its own along the outline
		const arcade = (isLow || isTall) && !skirt ? this.getArcade(facadeMinHeight, facadeMinHeight + wallHeight) : null;
		const room = arcade && [arcade.room.concat([arcade.room[0]]).map(([x, z]) => new Vec2(x, z))];
		const walls = {
			terrainHeight: facadeMinHeight,
			windowWidth: facadeParams.windowWidth,
			color: facadeParams.color,
			wallMaterial: facadeParams.wallMaterial,
			windowMaterial: facadeParams.windowMaterial,
			windowSeed: this.osmReference.id
		};

		if (arcade) {
			const storey = arcade.ceiling - facadeMinHeight;

			builder.addWalls({...walls, levels: 1, minHeight: 0, height: storey, skirt: null, rings: room});
			builder.addWalls({
				...walls, levels: this.descriptor.buildingLevels - 1, minHeight: storey, height: wallHeight, skirt: null
			});
			this.addArcade(builder, arcade);
		} else {
			builder.addWalls({
				...walls,
				levels: this.descriptor.buildingLevels,
				minHeight: this.descriptor.buildingMinHeight,
				height: wallHeight,
				skirt: skirt
			});
		}

		if (roofPosts) {
			const bottom = this.terrainMinHeight - FoundationDepth;

			builder.addWalls({
				terrainHeight: bottom,
				levels: 1,
				windowWidth: facadeParams.windowWidth,
				minHeight: 0,
				height: facadeMinHeight + wallHeight - bottom,
				skirt: null,
				color: facadeParams.color,
				wallMaterial: facadeParams.wallMaterial,
				windowMaterial: facadeParams.wallMaterial,
				windowSeed: this.osmReference.id,
				rings: roofPosts
			});
		}

		// A tall block without an arcade keeps its plain ground floor
		const signs: WallSign[] = [...arcade?.signs ?? []];
		const fronts = isLow || arcade ?
			this.addShutters(signs, builder, facadeMinHeight, facadeMinHeight + wallHeight, arcade) : [];

		// On a slope the walls go on down into the ground: the drawn ground can be a bit lower than
		// the heights sampled at the corners, which shows as a gap under the building
		if (this.descriptor.buildingMinHeight === 0 && foundationHeight > MinSlopeForFoundation) {
			const bottom = this.terrainMinHeight - FoundationDepth;

			// Where the low side stands this high out of the ground, the house gets more floors of
			// windows downwards instead of one tall blank wall
			const drop = facadeMinHeight - this.terrainMinHeight;
			const floors = drop > MaxBlankFoundation ? Math.ceil(drop / FoundationStorey) : 0;
			const windowsBottom = facadeMinHeight - floors * FoundationStorey;
			const addPart = (from: number, to: number, levels: number, windowMaterial: BuildingMaterial): void => {
				builder.addWalls({
					terrainHeight: from,
					levels,
					windowWidth: facadeParams.windowWidth,
					minHeight: 0,
					height: to - from,
					skirt: null,
					color: facadeParams.color,
					wallMaterial: facadeParams.wallMaterial,
					windowMaterial,
					windowSeed: this.osmReference.id,
					// Under an arcade it would close the front again
					rings: room ?? undefined
				});
			};

			if (floors > 0) {
				addPart(windowsBottom, facadeMinHeight, floors, facadeParams.windowMaterial);
			}

			if (windowsBottom > bottom) {
				addPart(bottom, windowsBottom, (windowsBottom - bottom) / 4, facadeParams.wallMaterial);
			}
		}

		if (this.templeRidge) {
			builder.addSwallowtailRidge({
				height: facadeMinHeight + this.descriptor.buildingHeight,
				unit: this.mercatorScale,
				color: this.settings.buildings.colors.templeRidge
			});
			builder.addTempleFront({
				bottom: facadeMinHeight,
				ground: this.terrainMinHeight,
				wallHeight: this.descriptor.buildingHeight - this.descriptor.buildingRoofHeight,
				unit: this.mercatorScale
			});
		}

		if (this.schoolCorridors) {
			builder.addSchoolCorridors({
				bottom: facadeMinHeight,
				ground: this.terrainMinHeight,
				height: this.descriptor.buildingHeight,
				levels: this.descriptor.buildingLevels,
				unit: this.mercatorScale
			});
		}

		// Only now: on a slope there are more windows below the floor
		builder.clearWindowsUnder(fronts);

		const geometry = builder.getGeometry();
		geometry.isFlagged = this.settings.buildings.flagBuilding?.(this.descriptor.buildingKind);
		// Only where it is not where the walls start: a game that opens the house puts its floor here (#69)
		if (this.settings.buildings?.floorToRoad) {
			geometry.floorHeight = facadeMinHeight * this.mercatorScale;
		}

		const features: Tile3DFeature[] = [
			geometry,
			builder.getTerrainMaskGeometry()
		];

		for (const {x, y, z, rotation, scale, sign} of signs) {
			features.push(<Tile3DInstance>{
				type: 'instance',
				instanceType: `shopSign${sign}`,
				x,
				y: y * this.mercatorScale,
				z,
				scale: scale * this.mercatorScale,
				rotation
			});
		}

		// No names over buildings (#187): OpenStreetMap names show brands. The label still keeps named buildings from being replaced

		return features;
	}

	/** Where the walls start */
	private getFloorHeight(): number {
		const fallback = this.descriptor.buildingFoundation ? this.terrainMaxHeight : this.terrainMinHeight;

		if (!this.settings.buildings?.floorToRoad || this.frontHeight === -Infinity) {
			return fallback;
		}

		// What is left above it is the edge of a road that could not be cut
		if (this.settings.buildings.isGroundCut) {
			return this.frontHeight;
		}

		// Let into the hill up to its top storey (a low house no more than half its walls): the ground stays off its roof
		const walls = this.descriptor.buildingHeight - this.descriptor.buildingRoofHeight - this.descriptor.buildingMinHeight;
		const buried = getBuried(walls);

		return Math.max(this.frontHeight, this.terrainMaxHeight - buried);
	}

	/** Posts of a roof with no walls; null for one so high that it is not a canopy */
	private getPosts(multipolygon: Tile3DMultipolygon): Vec2[][] | null {
		if (this.descriptor.buildingHeight - this.descriptor.buildingRoofHeight > MaxPostHeight) {
			return null;
		}

		const roads = (this.shopFrontRoads ?? []).map(points => ({points, halfWidth: 2}));

		return multipolygon.rings.slice(0, 1).flatMap(ring => getRoofPosts(
			ring.nodes.map(node => <Point>[node.x, node.y]),
			[...roads, ...this.arcadeRoads],
			this.mercatorScale
		)).map(post => post.map(([x, z]) => new Vec2(x, z)));
	}

	private getArcade(floor: number, wallTop: number): Arcade | null {
		const rings = this.getMultipolygon().rings;

		if (rings.length !== 1 || this.descriptor.label) {
			return null;
		}

		const {nodes} = rings[0];
		const closed = nodes.length > 1 && nodes[0].equals(nodes[nodes.length - 1]);
		const ring = closed ? nodes.slice(1) : nodes;

		return getArcade({
			ring: ring.map(node => <Point>[node.x, node.y]),
			ground: ring.map(node => this.groundHeights.get(`${node.x},${node.y}`)),
			roads: this.arcadeRoads,
			scale: this.mercatorScale,
			floor,
			levels: this.descriptor.buildingLevels,
			wallTop,
			id: this.osmReference.id || 0,
			houseWidth: this.settings.buildings.houseWidth,
			signShape: this.settings.buildings.signShape
		});
	}

	/** The pillars under the upper floors, and the ceiling of the ground floor room */
	private addArcade(builder: Tile3DExtrudedGeometryBuilder, {room, pillars, ceiling}: Arcade): void {
		// Into the ground: the walls can start on the highest ground under the house, above the ground at a pillar
		const bottom = this.terrainMinHeight - FoundationDepth;

		for (const corners of pillars) {
			corners.forEach((p, i) => {
				const q = corners[(i + 1) % corners.length];
				const units = Math.hypot(q[0] - p[0], q[1] - p[1]);
				const width = units / this.mercatorScale / 4;

				builder.addPanel({
					position: [
						q[0], bottom, q[1], p[0], bottom, p[1], p[0], ceiling, p[1],
						q[0], bottom, q[1], p[0], ceiling, p[1], q[0], ceiling, q[1]
					],
					normal: [(q[1] - p[1]) / units, 0, -(q[0] - p[0]) / units],
					uv: [width, 0, 0, 0, 0, 1, width, 0, 0, 1, width, 1],
					color: this.settings.buildings.colors.arcadePillar,
					material: 'facade_plaster_wall'
				});
			});
		}

		const triangles = earcut(room.flat());

		for (let i = 0; i < triangles.length; i += 3) {
			let [a, b, c] = triangles.slice(i, i + 3).map(k => room[k]);

			// It faces down
			if ((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) > 0) {
				[b, c] = [c, b];
			}

			builder.addPanel({
				position: [a, b, c].flatMap(([x, z]) => [x, ceiling - CeilingDrop, z]),
				normal: [0, -1, 0],
				uv: [a, b, c].flatMap(([x, z]) => [x / this.mercatorScale / 10, z / this.mercatorScale / 10]),
				color: this.settings.buildings.colors.arcadeCeiling,
				material: 'roof_concrete'
			});
		}
	}

	/** Without an arcade the shops have their signs on the wall: they are added to `signs` */
	private addShutters(
		signs: WallSign[], builder: Tile3DExtrudedGeometryBuilder, floor: number, wallTop: number, arcade: Arcade | null
	): {line: WallLine; rects: OpeningRect[]}[] {
		const {colors, houseWidth, signShape} = this.settings.buildings;
		const fronts: {line: WallLine; rects: OpeningRect[]}[] = [];

		for (const {type, nodes} of this.getMultipolygon().rings) {
			if (type !== Tile3DRingType.Outer) {
				continue;
			}

			const closed = nodes.length > 1 && nodes[0].equals(nodes[nodes.length - 1]);
			const ring = closed ? nodes.slice(1) : nodes;
			// Behind an arcade the shutters are on the wall which stepped back
			const panels = getShopFront({
				ring: arcade?.room ?? ring.map(node => <Point>[node.x, node.y]),
				ground: arcade?.ground ?? ring.map(node => this.groundHeights.get(`${node.x},${node.y}`)),
				roads: this.shopFrontRoads,
				scale: this.mercatorScale,
				floor,
				storey: (wallTop - floor) / Math.max(1, this.descriptor.buildingLevels),
				wallTop,
				id: this.osmReference.id || 0,
				colors,
				houseWidth
			});

			if (!arcade) {
				signs.push(...getWallSigns({
					panels, roads: this.arcadeRoads, scale: this.mercatorScale, wallTop, id: this.osmReference.id || 0, houseWidth, signShape
				}));
			}

			if (panels.length > 0) {
				// The panels run along one wall, from the first to the last: shutters and the bare wall beside them
				const line: WallLine = [...panels[0].a, ...panels[panels.length - 1].b];
				const [x0, z0, x1, z1] = line;
				const length = Math.hypot(x1 - x0, z1 - z0) || 1;
				const along = ([x, z]: Point): number => ((x - x0) * (x1 - x0) + (z - z0) * (z1 - z0)) / length;

				fronts.push({line, rects: panels.map(({a, b, bottomA, bottomB, top}) => ({
					from: along(a), to: along(b), bottom: Math.min(bottomA, bottomB), top
				}))});
			}

			for (const {a, b, bottomA, bottomB, top, normal, color, isPlain} of panels) {
				const width = Math.hypot(b[0] - a[0], b[1] - a[1]) / this.mercatorScale / ShutterTextureSize;
				const [bu, au, tu] = [bottomB, bottomA, top].map(y => y / ShutterTextureSize);

				builder.addPanel({
					position: [
						b[0], bottomB, b[1], a[0], bottomA, a[1], a[0], top, a[1],
						b[0], bottomB, b[1], a[0], top, a[1], b[0], top, b[1]
					],
					normal: [normal[0], 0, normal[1]],
					// The texture's ribs run along v, so u is the height
					uv: [bu, width, au, 0, tu, 0, bu, width, tu, 0, tu, width],
					color,
					material: isPlain ? 'facade_plaster_wall' : 'roof_metal'
				});
			}
		}

		return fronts;
	}

	private addIronRoof(builder: Tile3DExtrudedGeometryBuilder, terrainHeight: number): void {
		const {color, wallHeight, gableHeight} = this.ironRoof;
		const textureScale = 4;
		const wallBottom = this.descriptor.buildingHeight;
		const wallTop = wallBottom + wallHeight;

		const {skirt, facadeHeightOverride} = builder.addRoof({
			terrainHeight,
			type: RoofType.Gabled,
			buildingHeight: wallTop + gableHeight,
			minHeight: wallTop,
			height: gableHeight,
			direction: null,
			orientation: 'along',
			angle: null,
			material: 'roof_metal',
			color,
			scaleX: textureScale,
			scaleY: textureScale,
			isStretched: false,
			flip: false
		});

		builder.addWalls({
			terrainHeight,
			levels: 1,
			windowWidth: textureScale * this.mercatorScale,
			minHeight: wallBottom,
			height: facadeHeightOverride ?? wallTop,
			skirt,
			color,
			wallMaterial: 'roof_metal',
			windowMaterial: 'roof_metal',
			windowSeed: this.osmReference.id
		});
	}

	private handleGenericSurface(
		{
			material,
			isOriented,
			uvScale = 1,
			stretch = false,
			orientation = SurfaceBuilderOrientation.Along,
			zIndex,
			addUsageMask = false
		}: {
			material: GroundMaterial;
			isOriented: boolean;
			uvScale?: number;
			stretch?: boolean;
			orientation?: SurfaceBuilderOrientation;
			zIndex: number;
			addUsageMask?: boolean;
		}
	): Tile3DFeature[] {
		const {type: kind, surface, intersectionMaterial} = this.descriptor;
		const {chosen, source: ground} = chooseGround(
			this.osmReference, {kind, surface, intersectionMaterial}, this.mercatorScale, this.settings.ground.choices
		);

		// A tag that says what the area has anyway changes nothing, not even how large its picture is
		if (chosen && chosen.material !== material) {
			({material, uvScale} = chosen);
			[isOriented, stretch] = [false, false];
		}

		const isQuay = kind === 'quay' && material === 'concrete';
		const builder = new Tile3DProjectedGeometryBuilder(this.settings.ground.materialNumbers, this.getMultipolygon());
		builder.setZIndex(zIndex);

		builder.addPolygon({
			height: 0,
			material: isQuay ? this.descriptor.isBreakwater ? 'breakwater_concrete' : 'quay_concrete' : material,
			isOriented: isOriented,
			orientation: orientation,
			stretch: stretch,
			uvScale: uvScale,
			addUsageMask: addUsageMask
		});

		if (material in FringeWidths) {
			builder.addFringe({width: (kind === 'ground' && this.descriptor.fringe || FringeWidths[material]) * this.mercatorScale, material});
		}

		const features: Tile3DFeature[] = [{...builder.getGeometry(), ground} as Tile3DFeature];

		if (addUsageMask) {
			features.push(builder.getTerrainMaskGeometry());
		}

		return features;
	}

	private createTree(x: number, y: number, z: number): Tile3DInstance {
		const seed = Math.floor(x) + Math.floor(z);
		const rnd = new SeededRandom(seed);

		const rotation = rnd.generate() * Math.PI * 2;

		const textureIdList = getForestTextureIdFromType(this.descriptor.treeType);
		const textureId = textureIdList[Math.floor(rnd.generate() * textureIdList.length)];
		const textureScale = getTreeTextureScaling(textureId);

		const heightRange = getTreeHeightRangeFromTextureId(textureId);
		const height = heightRange[0] + rnd.generate() * (heightRange[1] - heightRange[0]);

		return {
			type: 'instance',
			instanceType: 'tree',
			x: x,
			y: y * this.mercatorScale,
			z: z,
			scale: height * textureScale * this.mercatorScale,
			rotation: rotation,
			seed: rnd.generate(),
			textureId: textureId
		};
	}

	private createShrub(x: number, y: number, z: number): Tile3DInstance {
		const seed = Math.floor(x) + Math.floor(z);
		const rnd = new SeededRandom(seed);

		const height = 0.9 + rnd.generate() * 0.25;
		const rotation = rnd.generate() * Math.PI * 2;

		return {
			type: 'instance',
			instanceType: 'shrubbery',
			x: x,
			y: y * this.mercatorScale,
			z: z,
			scale: height * this.mercatorScale,
			rotation: rotation
		};
	}

	private createGenericInstance(x: number, y: number, z: number, type: Tile3DInstanceType): Tile3DInstance {
		const seed = Math.floor(x) + Math.floor(z);
		const rnd = new SeededRandom(seed);

		const rotation = rnd.generate() * Math.PI * 2;

		return {
			type: 'instance',
			instanceType: type,
			x: x,
			y: y * this.mercatorScale,
			z: z,
			scale: this.mercatorScale,
			rotation: rotation
		};
	}

	private static getRoofTypeFromString(str: VectorAreaDescriptor['buildingRoofType']): RoofType {
		switch (str) {
			case 'flat':
				return RoofType.Flat;
			case 'gabled':
				return RoofType.Gabled;
			case 'gambrel':
				return RoofType.Gambrel;
			case 'hipped':
				return RoofType.Hipped;
			case 'pyramidal':
				return RoofType.Pyramidal;
			case 'onion':
				return RoofType.Onion;
			case 'dome':
				return RoofType.Dome;
			case 'round':
				return RoofType.Round;
			case 'skillion':
				return RoofType.Skillion;
			case 'mansard':
				return RoofType.Mansard;
			case 'quadrupleSaltbox':
				return RoofType.QuadrupleSaltbox;
			case 'saltbox':
				return RoofType.Saltbox;
		}

		console.error(`Roof type ${str} is not supported`);

		return RoofType.Flat;
	}

	private getRoofParams(noDefaultRoof: boolean): {
		type: RoofType;
		material: BuildingMaterial;
		color: number;
		scaleX: number;
		scaleY: number;
		isStretched: boolean;
	} {
		const roofType = VectorAreaHandler.getRoofTypeFromString(this.descriptor.buildingRoofType);
		const roofMaterial = this.descriptor.buildingRoofMaterial;
		let roofColor = this.descriptor.buildingRoofColor;

		const materials: Record<VectorAreaDescriptor['buildingRoofMaterial'], BuildingMaterial> = {
			default: 'roof_concrete',
			tiles: 'roof_tiles',
			metal: 'roof_metal',
			concrete: 'roof_concrete',
			thatch: 'roof_thatch',
			eternit: 'roof_eternit',
			grass: 'roof_grass',
			glass: 'roof_glass',
			tar: 'roof_tar'
		};
		const scales: Partial<Record<BuildingMaterial, Vec2>> = {
			roof_tiles: new Vec2(3, 3),
			roof_metal: new Vec2(4, 4),
			roof_concrete: new Vec2(10, 10),
			roof_thatch: new Vec2(8, 8),
			roof_eternit: new Vec2(5, 5),
			roof_grass: new Vec2(12, 12),
			roof_glass: new Vec2(4, 4),
			roof_tar: new Vec2(4, 4),
		};

		if (roofType === RoofType.Flat && roofMaterial === 'default' && !noDefaultRoof) {
			const defaults = <const>[
				'roof_generic_1',
				'roof_generic_2',
				'roof_generic_3',
				'roof_generic_4'
			];

			return {
				type: roofType,
				material: defaults[(this.osmReference.id || 0) % defaults.length],
				color: roofColor,
				scaleX: 1,
				scaleY: 1,
				isStretched: true
			};
		}

		if (noDefaultRoof && roofMaterial === 'default') {
			roofColor = 0xBBBBBB;
		}

		const material = materials[roofMaterial];
		const scale = scales[material] ?? new Vec2(1, 1);

		return {
			type: roofType,
			material,
			color: roofColor,
			scaleX: scale.x,
			scaleY: scale.y,
			isStretched: false
		};
	}

	private getFacadeParams(): {
		windowWidth: number;
		color: number;
		windowMaterial: BuildingMaterial;
		wallMaterial: BuildingMaterial;
	} {
		const material = this.descriptor.buildingFacadeMaterial;
		let color = this.descriptor.buildingFacadeColor;
		const hasWindows = this.descriptor.buildingWindows;

		const materials: Record<VectorAreaDescriptor['buildingFacadeMaterial'], {
			wall: BuildingMaterial;
			window: BuildingMaterial;
			width: number;
		}> = {
			plaster: {
				wall: 'facade_plaster_wall',
				window: 'facade_plaster_window',
				width: 4
			},
			glass: {
				wall: 'facade_glass',
				window: 'facade_glass',
				width: 4
			},
			brick: {
				wall: 'facade_brick_wall',
				window: 'facade_brick_window',
				width: 4
			},
			wood: {
				wall: 'facade_wood_wall',
				window: 'facade_wood_window',
				width: 4
			},
			cementBlock: {
				wall: 'facade_block_wall',
				window: 'facade_block_window',
				width: 4
			},
			tile: {
				wall: 'facade_tile_wall',
				window: 'facade_tile_window',
				width: 4
			},
			pebble: {
				wall: 'facade_pebble_wall',
				window: 'facade_pebble_window',
				width: 4
			},
			stone: {
				wall: 'facade_stone_wall',
				window: 'facade_stone_window',
				width: 4
			}
		};

		const params = materials[material] ?? materials.plaster;

		return {
			windowWidth: params.width * this.mercatorScale,
			color,
			wallMaterial: params.wall,
			windowMaterial: hasWindows ? params.window : params.wall
		};
	}

	private static simplifyNodes(nodes: VectorNode[]): VectorNode[] {
		return <VectorNode[]>simplify(nodes, 0.5, false);
	}
}
