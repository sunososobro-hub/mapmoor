import Handler, {RequestedHeightParams} from '../handlers/Handler.ts';
import {MaxBuried} from '../slopeFloor.ts';
import Tile3DFeature from '../features/Tile3DFeature.ts';
import Tile3DInstance from '../features/Tile3DInstance.ts';
import Tile3DTerrainMaskGeometry from '../features/Tile3DTerrainMaskGeometry.ts';
import {ZIndexMap} from '../features/Tile3DProjectedGeometry.ts';
import Tile3DProjectedGeometryBuilder from '../builders/Tile3DProjectedGeometryBuilder.ts';
import {Tile3DRingType} from '../builders/Tile3DRing.ts';
import {GroundSettings, SlabSize} from '../groundMaterials.ts';
import VectorFeatureCollection from '../../vector/features/VectorFeatureCollection.ts';
import SeededRandom from '../../math/SeededRandom.ts';
import Vec2 from '../../math/Vec2.ts';
import Grid from './Grid.ts';
import type {PartHouseSize} from './gameValues.ts';
import {isInsidePolygon, segmentTouchesBox} from './geometry.ts';
import type {MappedLot} from './mappedHouses.ts';
import {getBuildingTest, getDensityMap} from './townDensity.ts';

// Townhouses made of the game's parts, on the lots of the map, with their signs and the concrete under them; and, only when asked for,
// rows of made-up ones where the map has no buildings. What stands in the streets around them is made in StreetHandler.ts.
// The rules are explained in docs/map-rules.md of tin-apocalypse. All sizes are in meters

const TileSize = 611.4962158203125;

/** Roads that get houses, and the share of tall houses (three upper floors) along them */
const RoadClasses: Record<string, number> = {
	primary: 0.6, secondary: 0.5, tertiary: 0.35, unclassified: 0.1, residential: 0.15, living_street: 0.15
};

const Setback = 0.6;
const RoadClearance = 0.35;
const RailwayClearance = 4;
const CornerClearance = 5;
const RowLength: [number, number] = [4, 11];
const AlleyWidth: [number, number] = [2.2, 4.5];
const RepeatProbability = 0.35;
const MaxSlope = 3.5;
const RetryStep = 1.5;

/** Concrete around a house: up to the road, and a yard behind it */
const FrontSlab = 0.6;
const YardDepth: [number, number] = [1.2, 4.5];
/** Rows along a street: the share of houses with three upper floors, and of those with a shop */
const StreetTallShare = 0.7;
const SignProbability = 0.85;

interface Path {
	points: [number, number][];
	halfWidth: number;
	clearance: number;
	roadClass: string | null;
	id: number;
}

interface House {
	x: number;
	z: number;
	/** Direction the front faces */
	fx: number;
	fz: number;
	recipe: number;
	y: number;
	/** Stands where the map draws a house: kept on any slope */
	isMapped?: boolean;
	/** In a row along a street: the paved strip between the arcade and the road, and the sign, if there is a shop */
	strip?: number;
	sign?: number;
}

export interface HouseSettings {
	ground: GroundSettings;
	size: PartHouseSize;
	/** How many upper floors each of the game's houses has: `house0`, `house1` and so on. Some have one, some two and some three */
	floors: readonly number[];
	/** How many different shop signs there are: `shopSign0`, `shopSign1` and so on */
	signs: number;
	/** The floor level with the ground along the front, not with the highest corner (#69) */
	floorToRoad?: boolean;
	/** With `floorToRoad`: the ground was cut level for the houses, so the hill behind one never lifts its floor (#120) */
	isGroundCut?: boolean;
	/** No house gets more upper floors than this. 3 when left out */
	mostUpperFloors?: number;
}

export default class HouseHandler implements Handler {
	private mercatorScale: number = 1;
	private houses: House[] = [];
	private slabs: number[] = [];

	public constructor(
		private readonly collection: VectorFeatureCollection,
		private readonly tileX: number,
		private readonly tileY: number,
		private readonly settings: HouseSettings,
		private readonly lots: MappedLot[] = [],
		/** Rows of townhouses along the roads of a town, wherever the map has nothing else */
		private readonly makeUpHouses: boolean = false
	) {
	}

	public setRoadGraph(): void {

	}

	public setMercatorScale(scale: number): void {
		this.mercatorScale = scale;
	}

	public getRequestedHeightPositions(): RequestedHeightParams {
		this.houses = (this.makeUpHouses ? this.createHouses() : []).concat(this.createMappedHouses());

		if (this.houses.length === 0) {
			return null;
		}

		const {width, depth} = this.settings.size;
		const positions: number[] = [];

		for (const house of this.houses) {
			for (const [x, z] of [[-1, 0], [1, 0], [1, -depth], [-1, -depth]]) {
				positions.push(...this.toWorld(house, x * width / 2, z).map(v => v * this.mercatorScale));
			}
		}

		// The middle of each wall too: the front first
		const more = this.settings.floorToRoad ? [[0, 0], [0, -depth], [-width / 2, -depth / 2], [width / 2, -depth / 2]] : [];

		for (const house of this.houses) {
			for (const [x, z] of more) {
				positions.push(...this.toWorld(house, x, z).map(v => v * this.mercatorScale));
			}
		}

		return {
			positions: new Float64Array(positions),
			callback: (heights: Float64Array): void => {
				const count = this.houses.length;

				this.houses = this.houses.filter((house, i) => {
					const corners = Array.from(heights.slice(i * 4, i * 4 + 4));
					const highest = Math.max(...corners);
					house.y = highest;

					if (more.length > 0) {
						const middles = Array.from(heights.slice(count * 4 + i * more.length, count * 4 + (i + 1) * more.length));
						// The two front corners and the middle between them
						const front = Math.max(corners[0], corners[1], middles[0]);

						house.y = this.settings.isGroundCut ? front : Math.max(front, Math.max(highest, ...middles) - MaxBuried);
					}

					return house.isMapped || highest - Math.min(...corners) < MaxSlope;
				});
			}
		};
	}

	public getFeatures(): Tile3DFeature[] {
		this.slabs = [];

		const features: Tile3DFeature[] = this.houses.map(house => this.createSlab(house));

		// The ground turns to concrete, soil and gravel around these, as around the drawn buildings (terrain.frag)
		if (this.slabs.length > 0) {
			features.push(<Tile3DTerrainMaskGeometry>{
				type: 'mask',
				positionBuffer: new Float32Array(this.slabs)
			});
		}

		features.push(...this.houses.map(house => (<Tile3DInstance>{
			type: 'instance',
			instanceType: `house${house.recipe}`,
			x: house.x * this.mercatorScale,
			y: house.y * this.mercatorScale,
			z: house.z * this.mercatorScale,
			scale: this.mercatorScale,
			rotation: Math.atan2(house.fx, house.fz)
		})));

		features.push(...this.houses.filter(house => house.sign !== undefined).map(house => (<Tile3DInstance>{
			type: 'instance',
			instanceType: `shopSign${house.sign}`,
			x: house.x * this.mercatorScale,
			y: house.y * this.mercatorScale,
			z: house.z * this.mercatorScale,
			scale: this.mercatorScale,
			rotation: Math.atan2(house.fx, house.fz)
		})));

		return features;
	}

	private createMappedHouses(): House[] {
		const lastSigns: number[] = [];

		return this.lots.map(({id, x, z, fx, fz, strip}) => {
			const rnd = new SeededRandom(id);
			const house: House = {
				x, z, fx, fz, y: 0, isMapped: true, strip,
				recipe: this.pickRecipe(rnd, strip === undefined ? RoadClasses.residential : StreetTallShare)
			};

			if (strip !== undefined && rnd.generate() < SignProbability) {
				// No two of the same shop near each other
				const free = Array.from({length: this.settings.signs}, (_, i) => i).filter(i => !lastSigns.includes(i));
				house.sign = free[Math.floor(rnd.generate() * free.length)];
				lastSigns.push(house.sign);

				if (lastSigns.length > this.settings.signs / 2) {
					lastSigns.shift();
				}
			}

			return house;
		});
	}

	private createSlab(house: House): Tile3DFeature {
		const {width, depth} = this.settings.size;
		const rnd = new SeededRandom(Math.floor(house.x * 131 + house.z * 17));
		const back = -depth - YardDepth[0] - rnd.generate() * (YardDepth[1] - YardDepth[0]);
		const half = width / 2;
		const front = house.strip ?? FrontSlab;
		const builder = new Tile3DProjectedGeometryBuilder(this.settings.ground.materialNumbers);

		const corners = [
			[-half, front], [half, front], [half, back], [-half, back], [-half, front]
		].map(([x, z]) => {
			const [worldX, worldZ] = this.toWorld(house, x, z);

			return new Vec2(worldX * this.mercatorScale, worldZ * this.mercatorScale);
		});

		builder.addRing(Tile3DRingType.Outer, corners);
		this.slabs.push(...[0, 1, 2, 0, 2, 3].flatMap(i => [corners[i].x, corners[i].y]));
		builder.setZIndex(ZIndexMap.Construction);
		builder.addPolygon({
			height: 0,
			material: 'concrete',
			uvScale: SlabSize * this.mercatorScale
		});

		return builder.getGeometry();
	}

	private toWorld({x, z, fx, fz}: House, localX: number, localZ: number): [number, number] {
		return [x + fz * localX + fx * localZ, z - fx * localX + fz * localZ];
	}

	private toLocal({x, z, fx, fz}: House, worldX: number, worldZ: number): [number, number] {
		return [(worldX - x) * fz - (worldZ - z) * fx, (worldX - x) * fx + (worldZ - z) * fz];
	}

	private getPaths(): Path[] {
		const paths: Path[] = [];

		for (const {descriptor, nodes, osmReference} of this.collection.polylines) {
			if ((descriptor.type !== 'path' && descriptor.type !== 'waterway') || nodes.length < 2) {
				continue;
			}

			const isRoad = descriptor.pathType === 'roadway' && descriptor.roadClass in RoadClasses;

			paths.push({
				points: nodes.map(node => [node.x / this.mercatorScale, node.y / this.mercatorScale]),
				halfWidth: (descriptor.width || 2) / 2,
				clearance: descriptor.pathType === 'railway' ? RailwayClearance : RoadClearance,
				roadClass: isRoad ? descriptor.roadClass : null,
				id: osmReference?.id || 0
			});
		}

		return paths;
	}

	/** Rows of houses along the roads of a town, on whatever the map leaves empty */
	private createHouses(): House[] {
		const size = TileSize / this.mercatorScale;
		const paths = this.getPaths();
		const roads = paths.filter(path => path.roadClass !== null);
		const roadDensity = getDensityMap(roads, size);
		const isNearBuilding = getBuildingTest(this.collection.areas, this.mercatorScale);
		const density = (x: number, z: number): number => isNearBuilding(x, z) ? roadDensity(x, z) : 0;
		const {width: houseWidth, depth: houseDepth} = this.settings.size;
		const segments = new Grid<{a: [number, number]; b: [number, number]; reach: number}>();
		const areas = new Grid<[number, number][]>();
		const houseGrid = new Grid<House>();
		const houses: House[] = [];
		const maxWidths = new Map<string, number>();
		const getKey = ({points}: Path): string => [points[0], points[points.length - 1]].flat().map(Math.round).join();

		for (const path of paths) {
			// Sidewalks are separate, wider paths with the same points
			maxWidths.set(getKey(path), Math.max(maxWidths.get(getKey(path)) ?? 0, path.halfWidth));

			for (let i = 0; i < path.points.length - 1; i++) {
				const [a, b] = [path.points[i], path.points[i + 1]];
				const reach = path.halfWidth + path.clearance;

				segments.add(
					{a, b, reach},
					Math.min(a[0], b[0]) - reach, Math.min(a[1], b[1]) - reach,
					Math.max(a[0], b[0]) + reach, Math.max(a[1], b[1]) + reach
				);
			}
		}

		// Everything drawn on the map stays: buildings, water, fields, woods, parks, parking lots
		for (const area of this.collection.areas) {
			for (const ring of area.rings) {
				const polygon = ring.nodes.map(node => <[number, number]>[
					node.x / this.mercatorScale, node.y / this.mercatorScale
				]);
				const xs = polygon.map(p => p[0]);
				const zs = polygon.map(p => p[1]);

				areas.add(polygon, Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs));
			}
		}

		const fits = (house: House): boolean => {
			const corners = [[-1, 0], [1, 0], [1, -houseDepth], [-1, -houseDepth]]
				.map(([x, z]) => this.toWorld(house, x * houseWidth / 2, z));
			const xs = corners.map(c => c[0]);
			const zs = corners.map(c => c[1]);
			const box: [number, number, number, number] = [
				Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)
			];

			// A house belongs to one tile only
			if (box[0] < 0 || box[1] < 0 || box[2] > size || box[3] > size) {
				return false;
			}

			for (const {a, b, reach} of segments.find(...box)) {
				if (segmentTouchesBox(
					...this.toLocal(house, ...a), ...this.toLocal(house, ...b),
					houseWidth / 2 + reach, -houseDepth - reach, reach
				)) {
					return false;
				}
			}

			for (const polygon of areas.find(...box)) {
				for (const x of [-0.5, 0, 0.5]) {
					for (const z of [0, 0.25, 0.5, 0.75, 1]) {
						if (isInsidePolygon(...this.toWorld(house, x * houseWidth, -z * houseDepth), polygon)) {
							return false;
						}
					}
				}

				for (let i = 0; i < polygon.length - 1; i++) {
					if (segmentTouchesBox(
						...this.toLocal(house, ...polygon[i]), ...this.toLocal(house, ...polygon[i + 1]),
						houseWidth / 2, -houseDepth, 0
					)) {
						return false;
					}
				}
			}

			for (const other of houseGrid.find(...box)) {
				// Shrunk a little: neighbors share a wall
				const e = 0.05;
				const ring = [[-1, 0], [1, 0], [1, -1], [-1, -1], [-1, 0]].map(([x, z]) => this.toLocal(
					house, ...this.toWorld(other, x * (houseWidth / 2 - e), z === 0 ? -e : e - houseDepth)
				));

				if (Math.max(Math.abs(ring[0][0] + ring[2][0]) / 2 / (houseWidth / 2), Math.abs((ring[0][1] + ring[2][1]) / 2 + houseDepth / 2) / (houseDepth / 2)) < 0.9) {
					return false;
				}

				for (let i = 0; i < 4; i++) {
					if (segmentTouchesBox(
						ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1],
						houseWidth / 2 - e, -houseDepth + e, -e
					)) {
						return false;
					}
				}
			}

			houseGrid.add(house, ...box);

			return true;
		};

		// Wide roads first: they get the corners
		roads.sort((a, b) => b.halfWidth - a.halfWidth || a.id - b.id);

		for (const road of roads) {
			const setback = (maxWidths.get(getKey(road)) ?? road.halfWidth) + Setback;

			for (const side of [-1, 1]) {
				const [startX, startZ] = road.points[0];
				const rnd = new SeededRandom(Math.floor(
					(road.id % 1e6) * 7 + side * 3 + startX * 13 + startZ * 29 + this.tileX * 31 + this.tileY * 17
				));
				const between = ([min, max]: [number, number]): number => min + rnd.generate() * (max - min);
				let rowLeft = Math.round(between(RowLength));
				let previous = -1;

				for (let i = 0; i < road.points.length - 1; i++) {
					const [ax, az] = road.points[i];
					const [bx, bz] = road.points[i + 1];
					const length = Math.hypot(bx - ax, bz - az);
					const dx = (bx - ax) / length;
					const dz = (bz - az) / length;
					const nx = -dz * side;
					const nz = dx * side;
					let position = i === 0 ? CornerClearance : 0;

					while (position + houseWidth <= length) {
						if (rowLeft === 0) {
							position += between(AlleyWidth);
							rowLeft = Math.round(between(RowLength));
							previous = -1;
							continue;
						}

						const center = position + houseWidth / 2;
						const x = ax + dx * center + nx * setback;
						const z = az + dz * center + nz * setback;

						if (rnd.generate() > density(x, z)) {
							position += houseWidth * (1 + Math.floor(rnd.generate() * 4));
							previous = -1;
							continue;
						}

						const isRepeated = previous !== -1 && rnd.generate() < RepeatProbability;
						const recipe = isRepeated ? previous : this.pickRecipe(rnd, RoadClasses[road.roadClass]);
						const house: House = {x, z, fx: -nx, fz: -nz, recipe, y: 0};

						if (fits(house)) {
							houses.push(house);
							position += houseWidth;
							previous = recipe;
							--rowLeft;
						} else {
							position += RetryStep;
							previous = -1;
						}
					}
				}
			}
		}

		return houses;
	}

	private pickRecipe(rnd: SeededRandom, tallShare: number): number {
		const random = rnd.generate();
		const drawn = random < tallShare ? 3 : (random < tallShare + (1 - tallShare) * 0.65 ? 2 : 1);
		const floors = Math.min(drawn, this.settings.mostUpperFloors ?? 3);
		const candidates = this.settings.floors.map((_, i) => i).filter(i => this.settings.floors[i] === floors);

		if (candidates.length === 0) {
			throw new Error(`The game has no house with ${floors} upper floors`);
		}

		return candidates[Math.floor(rnd.generate() * candidates.length)];
	}
}
