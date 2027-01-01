import HouseHandler from '../../src/tile3d/taiwan/HouseHandler.ts';
import type {MappedLot} from '../../src/tile3d/taiwan/mappedHouses.ts';
import {GroundMaterialNames, GroundMaterialNumbers} from '../../src/tile3d/groundMaterials.ts';
import Tile3DInstance from '../../src/tile3d/features/Tile3DInstance.ts';
import Tile3DFeature from '../../src/tile3d/features/Tile3DFeature.ts';
import Tile3DTerrainMaskGeometry from '../../src/tile3d/features/Tile3DTerrainMaskGeometry.ts';
import VectorFeatureCollection from '../../src/vector/features/VectorFeatureCollection.ts';
import {House, HouseFloors, Signs} from './tin/values.ts';

// The tests of made-up houses that Tin has in town.test.ts, and those of the houses on the lots of the map
const {width: HouseWidth, depth: HouseDepth} = House;
const materialNumbers = <GroundMaterialNumbers>Object.fromEntries(GroundMaterialNames.map((name, i) => [name, i]));
const settings = {ground: {materialNumbers}, size: House, floors: HouseFloors, signs: Signs.count};
const Size = 611;
const nodes = (points: number[][]): any => points.map(([x, y]) => ({type: 'node', x, y}));
const road = (id: number, points: number[][], roadClass = 'residential'): any => ({
	type: 'polyline', osmReference: {type: 1, id}, nodes: nodes(points),
	descriptor: {type: 'path', pathType: 'roadway', roadClass, width: 6}
});
const grid = Array.from({length: 8}, (_, i) => 40 + i * 75).flatMap((v, i) => [
	road(i * 2 + 1, [[v, 0], [v, Size]]), road(i * 2 + 2, [[0, v], [Size, v]])
]);
const field = [[200, 200], [330, 200], [330, 330], [200, 330], [200, 200]];

const building = (x: number, z: number, size = 6): any => ({
	type: 'area', osmReference: null, descriptor: {type: 'building'},
	rings: [{type: 0, nodes: nodes([[x, z], [x + size, z], [x + size, z + size], [x, z + size], [x, z]])}]
});
/** One small building in the middle of every block: the whole town counts as built-up */
const town = Array.from({length: 64}, (_, i) => building(74 + (i % 8) * 75, 74 + Math.floor(i / 8) * 75));

const flat = (): number => 0;

function build(polylines: any[], areas: any[] = [], getHeight: (x: number) => number = flat): Tile3DInstance[] {
	return <Tile3DInstance[]>buildAll(polylines, areas, getHeight).filter(feature => feature.type === 'instance');
}

function buildAll(polylines: any[], areas: any[] = [], getHeight: (x: number) => number = flat, lots: MappedLot[] = [], isMadeUp = true, own = settings): Tile3DFeature[] {
	const handler = new HouseHandler({nodes: [], polylines, areas} as VectorFeatureCollection, 54822, 28050, own, lots, isMadeUp);
	handler.setMercatorScale(1);
	const request = handler.getRequestedHeightPositions();
	request?.callback(Float64Array.from({length: request.positions.length / 2}, (_, i) => getHeight(request.positions[i * 2])));

	return handler.getFeatures();
}

/** Points spread over the lot, a little inside of its edges */
function getLot({x, z, rotation}: Tile3DInstance): number[][] {
	const [fx, fz] = [Math.sin(rotation), Math.cos(rotation)];

	return [-0.45, 0, 0.45].flatMap(u => [0.03, 0.25, 0.5, 0.75, 0.97].map(v => [
		x + fz * u * HouseWidth - fx * v * HouseDepth, z - fx * u * HouseWidth - fz * v * HouseDepth
	]));
}

function isInLot([px, pz]: number[], {x, z, rotation}: Tile3DInstance): boolean {
	const [fx, fz] = [Math.sin(rotation), Math.cos(rotation)];
	const [lx, lz] = [(px - x) * fz - (pz - z) * fx, (px - x) * fx + (pz - z) * fz];

	return Math.abs(lx) < HouseWidth / 2 - 0.1 && lz < -0.1 && lz > 0.1 - HouseDepth;
}

describe('townhouses', () => {
	it('should fill a town with houses that do not overlap each other, roads or the edge of the tile', () => {
		const houses = build(grid, town);
		expect(houses.length).toBeGreaterThan(500);

		for (const house of houses) {
			for (const point of getLot(house)) {
				expect(Math.min(...point)).toBeGreaterThanOrEqual(0);
				expect(Math.max(...point)).toBeLessThanOrEqual(Size + 0.5);
				expect(point.some(v => Math.abs((v - 40 + 37.5) % 75 - 37.5) < 3)).toBe(false);
				expect(houses.some(other => other !== house && isInLot(point, other))).toBe(false);
			}
		}
	});

	it('should be the same every time', () => {
		expect(build(grid, town)).toEqual(build(grid, town));
	});

	it('should keep out of everything that is drawn on the map', () => {
		const area: any = {type: 'area', osmReference: null, descriptor: {type: 'farmland'}, rings: [{type: 0, nodes: nodes(field)}]};

		for (const house of build(grid, [...town, area])) {
			expect(getLot(house).some(([x, z]) => x > 200 && x < 330 && z > 200 && z < 330)).toBe(false);
		}
	});

	it('should not make up houses or built-up land where the map shows no building nearby', () => {
		expect(buildAll(grid)).toHaveLength(0);

		const houses = build(grid, [building(300, 300)]);
		expect(houses.length).toBeGreaterThan(0);

		for (const {x, z} of houses) {
			expect(Math.hypot(Math.max(300 - x, 0, x - 306), Math.max(300 - z, 0, z - 306))).toBeLessThanOrEqual(40);
		}
	});

	it('should leave the countryside, motorways and steep slopes empty', () => {
		expect(build([road(1, [[0, 300], [Size, 300]])], town)).toHaveLength(0);
		expect(build(grid.map((r, i) => road(i, r.nodes.map((n: any) => [n.x, n.y]), 'motorway')), town)).toHaveLength(0);
		expect(build(grid, town, x => x)).toHaveLength(0);
	});

	it('should put concrete under every house and mark built-up land inside the tile, only in towns', () => {
		const features = buildAll(grid, town);
		const count = (type: string): number => features.filter(feature => feature.type === type).length;
		const mask = <Tile3DTerrainMaskGeometry>features.find(feature => feature.type === 'mask');

		expect(count('projected')).toBe(count('instance'));
		expect(Math.min(...mask.positionBuffer)).toBeGreaterThanOrEqual(0);
		expect(Math.max(...mask.positionBuffer)).toBeLessThanOrEqual(Size + 0.5);
		expect(buildAll([road(1, [[0, 300], [Size, 300]])], [])).toHaveLength(0);
	});

	it('should build on the lots of the map, on any slope, with a sign where there is a shop', () => {
		const lots = Array.from({length: 40}, (_, i): MappedLot => ({id: 1000 + i, x: 20 + i * 5, z: 300, fx: 0, fz: 1, strip: i < 30 ? 2 : undefined}));
		const features = buildAll(grid, town, x => x, lots, false);
		const things = <Tile3DInstance[]>features.filter(feature => feature.type === 'instance');
		const [houses, signs] = ['house', 'shopSign'].map(kind => things.filter(({instanceType}) => instanceType.startsWith(kind)));

		expect(houses.map(({x}) => x)).toEqual(lots.map(({x}) => x));
		// at the height of the highest corner, the slab of concrete under it
		expect(houses.every(({x, y}) => Math.abs(y - x - HouseWidth / 2) < 1e-9)).toBe(true);
		expect(features.filter(({type}) => type === 'projected')).toHaveLength(lots.length);
		expect(signs.length).toBeGreaterThan(15);
		expect(signs.every(({x}) => x < lots[30].x)).toBe(true);
		// no two of the same shop near each other
		expect(signs.some(({instanceType}, i) => signs.slice(i + 1, i + 8).some(other => other.instanceType === instanceType))).toBe(false);
		expect(new Set(houses.map(({instanceType}) => instanceType)).size).toBeGreaterThan(6);
	});

	it('should say so when the game has no house of that height', () => {
		let message = '';

		try {
			buildAll(grid, town, flat, [], true, {...settings, floors: [1, 2]});
		} catch (error) {
			message = error.message;
		}

		expect(message).toBe('The game has no house with 3 upper floors');
	});
});

describe('mostUpperFloors', () => {
	const floorsOf = (own: typeof settings): number[] => (buildAll(grid, town, flat, [], true, own) as Tile3DInstance[])
		.filter(feature => /^house\d+$/.test(feature.instanceType)).map(({instanceType}) => HouseFloors[+instanceType.slice(5)]);

	it('should keep every house along the streets at this many upper floors', () => {
		expect(Math.max(...floorsOf(settings))).toBe(3);

		const low = floorsOf({...settings, mostUpperFloors: 2} as typeof settings);

		expect(Math.max(...low)).toBe(2);
		expect(low.length).toBe(floorsOf(settings).length);
	});
});
