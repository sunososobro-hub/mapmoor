import Handler, {RequestedHeightParams} from '../handlers/Handler.ts';
import Tile3DFeature from '../features/Tile3DFeature.ts';
import Tile3DHuggingGeometry from '../features/Tile3DHuggingGeometry.ts';
import {ZIndexMap} from '../features/Tile3DProjectedGeometry.ts';
import Tile3DProjectedGeometryBuilder from '../builders/Tile3DProjectedGeometryBuilder.ts';
import {Tile3DRingType} from '../builders/Tile3DRing.ts';
import {getMaterialNumber, GroundMaterial, GroundMaterialNumbers, isPartOfGround} from '../groundMaterials.ts';
import VectorFeatureCollection from '../../vector/features/VectorFeatureCollection.ts';
import VectorPolyline from '../../vector/features/VectorPolyline.ts';
import Vec2 from '../../math/Vec2.ts';
import AABB3D from '../../math/AABB3D.ts';
import Vec3 from '../../math/Vec3.ts';
import Grid from './Grid.ts';
import getDividers from './dividers.ts';
import getRoadShape, {Piece, RoadShape} from './roadShape.ts';
import {getNetworkRoads, getSignals, TileSize} from './networkRoads.ts';
import {getRank, NetworkRoad, Point} from './roadNetwork.ts';
import {close, getArea, getPieces, getRings, grow, round} from './polygons.ts';
import {Paint} from './junctionPaint.ts';
import {CrossingRules, getCrossingInput} from './mappedCrossings.ts';
import {getKerbMesh, getWallMesh, getWantedLines, KerbHeight, KerbMesh, KerbWidth} from './kerbs.ts';

// The surface of the roads of a tile as one: corners, junctions, paint, dividers and kerbs (issue #197).
// The rules are explained in docs/map-rules.md. All sizes are in meters

/** A big road has a kerb where buildings stand this near */
const TownReach = 45;
const TramHalfWidth = 1.5;
/** Tracks that stay on a road for longer than this do not cross it: they lie on a viaduct above it */
const LevelCrossing = 40;
/** Two dividers with a gap up to twice this between them are one */
const IslandJoint = 1.2;
/** Grass between the edge of a divider and its hedge; a narrow divider has none */
const HedgeMargin = 0.5;
const HedgeCorner = 0.15;
const HedgeHeight = 0.75;
const HedgeTextureSize = 3;

export default class RoadSurfaceHandler implements Handler {
	public readonly shape: RoadShape;
	private readonly islands: Point[][];
	private readonly roads: NetworkRoad[];
	private readonly size: number;
	private paint: Paint[];

	public constructor(
		private readonly collection: VectorFeatureCollection,
		private readonly scale: number,
		private readonly materialNumbers: GroundMaterialNumbers,
		mappedCrossings: boolean | Partial<CrossingRules> = false
	) {
		const toMeters = ({x, y}: {x: number; y: number}): Point => [x / scale, y / scale];

		this.size = TileSize / scale;
		this.roads = getNetworkRoads(collection, scale);

		const {fills, islands} = getDividers([
			...this.roads.filter(({roadClass}) => getRank(roadClass) > 1).map(road => ({
				...road, oneway: road.lanesBackward === 0 ? 1 : road.lanesForward === 0 ? -1 : 0
			})),
			// Trams run where the divider would be
			...collection.polylines.filter(({descriptor}) => descriptor.pathType === 'tramway').map(({nodes}) => ({
				points: nodes.map(toMeters), halfWidth: TramHalfWidth, roadClass: 'tramway'
			}))
		], this.size);

		this.islands = islands;
		this.shape = getRoadShape({
			roads: this.roads,
			walls: collection.areas
				.filter(({descriptor}) => descriptor.type === 'building')
				.map(({rings}) => rings[0].nodes.map(toMeters)),
			signals: getSignals(collection, scale),
			middles: fills,
			size: this.size,
			crossings: getCrossingInput(collection, scale, mappedCrossings)
		});
		this.paint = this.shape.paint;
	}

	/**
	 * Draws the stop lines back from the edge of the road where something lies there already: drains, red lines (#153). The street asks for
	 * it once it knows where those are, so before `getFeatures`. Gives all the paint there is then
	 * @param isTaken of an outline
	 */
	public clearEdges(isTaken: (outline: Point[]) => boolean): Paint[] {
		this.paint = this.shape.paint.slice();

		for (const {index, count, edges: [left, right], draw} of this.shape.stops) {
			this.paint.splice(index, count, ...draw(left !== null && isTaken(left), isTaken(right)));
		}

		return this.paint;
	}

	/** The map does not tell a viaduct from tracks on the ground, but the metro does not run along the middle of a street */
	public isViaduct({descriptor, nodes}: VectorPolyline): boolean {
		if (descriptor.pathType !== 'railway') {
			return false;
		}

		let onRoad = 0;

		for (let i = 1; i < nodes.length; i++) {
			const [a, b] = [nodes[i - 1], nodes[i]].map(({x, y}): Point => [x / this.scale, y / this.scale]);
			const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5);

			for (let j = 0; j < steps; j++) {
				const t = (j + 0.5) / steps;

				onRoad = this.shape.getDepth(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) > 0 ? onRoad + 5 : 0;

				if (onRoad > LevelCrossing) {
					return true;
				}
			}
		}

		return false;
	}

	public setRoadGraph(): void {
	}

	public setMercatorScale(): void {
	}

	public getRequestedHeightPositions(): RequestedHeightParams {
		return null;
	}

	public getFeatures(): Tile3DFeature[] {
		const features: Tile3DFeature[] = [];

		for (const piece of this.shape.bare) {
			const builder = this.createBuilder(piece, ZIndexMap.AsphaltArea);

			builder.addPolygon({height: 0, material: 'asphalt', uvScale: 20, addUsageMask: true});
			features.push(builder.getGeometry(), builder.getTerrainMaskGeometry());
		}

		for (const {points, width} of this.paint) {
			const builder = this.createBuilder({outer: points, holes: []}, ZIndexMap.RoadPaint, width !== null);

			if (width === null) {
				builder.addPolygon({height: 0, material: 'road_paint'});
			} else {
				builder.addPath({width: width * this.scale, uvFollowRoad: true, material: 'road_paint'});
			}

			features.push(builder.getGeometry());
		}

		features.push(...this.createDividers(), this.createMesh(getKerbMesh(this.getKerbLines())));

		return features.filter(feature => (<Tile3DHuggingGeometry>feature).positionBuffer.length > 0);
	}

	private createBuilder({outer, holes}: Piece, zIndex: number, isLine: boolean = false): Tile3DProjectedGeometryBuilder {
		const builder = new Tile3DProjectedGeometryBuilder(this.materialNumbers);
		const toRing = (points: Point[]): Vec2[] => (isLine ? points : [...points, points[0]])
			.map(([x, z]) => new Vec2(x * this.scale, z * this.scale));

		builder.setZIndex(zIndex);
		builder.addRing(Tile3DRingType.Outer, toRing(outer));
		holes.forEach(hole => builder.addRing(Tile3DRingType.Inner, toRing(hole)));

		return builder;
	}

	private createDividers(): Tile3DFeature[] {
		const features: Tile3DFeature[] = [];
		// Pieces of one divider, along the pieces of road the map has, become one
		const islands = close(getArea(this.islands), IslandJoint);
		const hedges = round(grow(islands, -HedgeMargin), HedgeCorner);
		const isInTile = (point: Point): boolean => this.isInTile(point);

		features.push(this.createMesh(getKerbMesh(getWantedLines(getRings(islands), isInTile), true)));

		for (const piece of getPieces(grow(islands, -KerbWidth))) {
			features.push(this.createTop(piece, KerbHeight * 0.9, 'manicured_grass', 4));
		}

		features.push(this.createMesh(
			getWallMesh(getWantedLines(getRings(hedges), isInTile), HedgeHeight, HedgeTextureSize), 'hedge'
		));

		for (const piece of getPieces(hedges)) {
			features.push(this.createTop(piece, HedgeHeight, 'hedge', HedgeTextureSize));
		}

		return features;
	}

	private createTop(piece: Piece, height: number, material: GroundMaterial, textureSize: number): Tile3DHuggingGeometry {
		const builder = this.createBuilder(piece, 0);

		builder.addPolygon({height: height * this.scale, material, uvScale: textureSize * this.scale, isPlanted: true});

		return {...builder.getGeometry(), type: 'hugging'};
	}

	private isInTile([x, z]: Point): boolean {
		return x >= 0 && z >= 0 && x < this.size && z < this.size;
	}

	private isKerbWanted: ((x: number, z: number) => boolean) | null = null;

	/**
	 * No kerb where this says no (#162): the street knows which stretches go through a village, where the asphalt just ends. So before `getFeatures`.
	 * Meters
	 */
	public keepKerbs(isWanted: (x: number, z: number) => boolean): void {
		this.isKerbWanted = isWanted;
	}

	/** Edges of the big roads and the corners beside them, in town. Not along a side street or a driveway */
	public getKerbLines(): Point[][] {
		const segments = new Grid<{a: Point; b: Point; half: number; isBig: boolean}>();
		const houses = new Grid<true>();

		for (const {points, halfWidth, roadClass} of this.roads) {
			points.slice(1).forEach((b, i) => segments.addAround(
				{a: points[i], b, half: halfWidth, isBig: getRank(roadClass) === 3}, [points[i], b], halfWidth + 8
			));
		}

		// The kerb of a street leaves room for a way over the quay, as for any other that joins it
		for (const {descriptor, nodes} of this.collection.polylines.filter(({descriptor}) => isPartOfGround(descriptor))) {
			const half = (descriptor.width || 2) / 2;
			const points = nodes.map(({x, y}): Point => [x / this.scale, y / this.scale]);

			points.slice(1).forEach((b, i) => segments.addAround({a: points[i], b, half, isBig: false}, [points[i], b], half + 8));
		}

		for (const {descriptor, rings} of this.collection.areas) {
			if (descriptor.type === 'building') {
				rings[0].nodes.forEach(({x, y}) => houses.add(true, x / this.scale, y / this.scale, x / this.scale, y / this.scale));
			}
		}

		return getWantedLines(this.shape.outlines, point => {
			if (!this.isInTile(point) || this.isKerbWanted?.(...point) === false) {
				return false;
			}

			const [x, z] = point;
			let [big, other] = [Infinity, Infinity];

			for (const {a, b, half, isBig} of segments.find(x, z, x, z)) {
				const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
				const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
				const distance = Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) - half;

				if (isBig) {
					big = Math.min(big, distance);
				} else {
					other = Math.min(other, distance);
				}
			}

			return big < 7 && !(other < 0.1 && big > 0.1) &&
				houses.find(x - TownReach, z - TownReach, x + TownReach, z + TownReach).size > 0;
		});
	}

	private createMesh({position, uv, normal}: KerbMesh, material: GroundMaterial = 'concrete'): Tile3DHuggingGeometry {
		const positionBuffer = new Float32Array(position.map(v => v * this.scale));
		const boundingBox = new AABB3D();

		for (let i = 0; i < positionBuffer.length; i += 3) {
			boundingBox.includePoint(new Vec3(positionBuffer[i], positionBuffer[i + 1], positionBuffer[i + 2]));
		}

		return {
			type: 'hugging',
			boundingBox,
			positionBuffer,
			normalBuffer: new Float32Array(normal),
			uvBuffer: new Float32Array(uv),
			textureIdBuffer: new Uint8Array(position.length / 3).fill(getMaterialNumber(this.materialNumbers, material))
		};
	}
}
