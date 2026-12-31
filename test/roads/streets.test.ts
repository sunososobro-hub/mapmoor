import StreetHandler from '../../src/tile3d/taiwan/StreetHandler.ts';
import {GroundMaterialNames, GroundMaterialNumbers} from '../../src/tile3d/groundMaterials.ts';
import Tile3DInstance from '../../src/tile3d/features/Tile3DInstance.ts';
import Tile3DFeature from '../../src/tile3d/features/Tile3DFeature.ts';
import VectorFeatureCollection from '../../src/vector/features/VectorFeatureCollection.ts';

const materialNumbers = <GroundMaterialNumbers>Object.fromEntries(GroundMaterialNames.map((name, i) => [name, i]));
const settings = {ground: {materialNumbers}, scooterColors: 6, houseWidth: 4.5};
const Size = 611;
const nodes = (points: number[][]): any => points.map(([x, y]) => ({type: 'node', x, y}));
const road = (id: number, points: number[][], roadClass = 'residential'): any => ({
	type: 'polyline', osmReference: {type: 1, id}, nodes: nodes(points),
	descriptor: {type: 'path', pathType: 'roadway', roadClass, width: 6}
});
const grid = Array.from({length: 8}, (_, i) => 40 + i * 75).flatMap((v, i) => [
	road(i * 2 + 1, [[v, 0], [v, Size]]), road(i * 2 + 2, [[0, v], [Size, v]])
]);

const building = (x: number, z: number, size = 6): any => ({
	type: 'area', osmReference: null, descriptor: {type: 'building'},
	rings: [{type: 0, nodes: nodes([[x, z], [x + size, z], [x + size, z + size], [x, z + size], [x, z]])}]
});
/** One small building in the middle of every block: the whole town counts as built-up */
const town = Array.from({length: 64}, (_, i) => building(74 + (i % 8) * 75, 74 + Math.floor(i / 8) * 75));

const flat = (): number => 0;

function buildAll(polylines: any[], areas: any[] = [], getHeight: (x: number) => number = flat, [tileX, tileY] = [54822, 28050]): Tile3DFeature[] {
	const handler = new StreetHandler({nodes: [], polylines, areas} as VectorFeatureCollection, tileX, tileY, settings);
	handler.setMercatorScale(1);
	const request = handler.getRequestedHeightPositions();
	request?.callback(Float64Array.from({length: request.positions.length / 2}, (_, i) => getHeight(request.positions[i * 2])));

	return handler.getFeatures();
}

describe('streets of a town', () => {
	it('should add nothing but instances and paint', () => {
		const features = buildAll(grid, town, flat);

		// drain covers and manholes are projected onto the road, the paving beside it tints the ground
		expect(features.filter(feature => !['instance', 'projected', 'mask'].includes(feature.type)).map(feature => feature.type))
			.toEqual([]);
		expect((<Tile3DInstance[]>features.filter(feature => feature.type === 'instance'))
			.every(instance => ['utilityPole', 'flowerPot', 'wire', 'tree', 'shrubbery', 'trafficCone', 'litter_bricks', 'litter_glass', 'litter_paper', 'trash_bags'].includes(instance.instanceType) ||
				instance.instanceType.startsWith('scooter'))).toBe(true);
	});
	it('should put utility poles beside town roads, off every road and clear of walls', () => {
		// A wall right beside one road: its arcade must stay clear
		const shop = building(115 + 3.5, 130, 6);
		const poles = (<Tile3DInstance[]>buildAll(grid, [...town, shop], x => x))
			.filter(f => f.instanceType === 'utilityPole');
		const lines = Array.from({length: 8}, (_, i) => 40 + i * 75);

		expect(poles.length).toBeGreaterThan(50);

		for (const {x, y, z} of poles) {
			expect(y).toBe(x);
			expect(Math.min(x, z)).toBeGreaterThanOrEqual(0);
			expect(Math.max(x, z)).toBeLessThan(Size);
			expect(Math.min(...lines.map(v => Math.abs(x - v)), ...lines.map(v => Math.abs(z - v)))).toBeGreaterThan(3.2);
			expect(Math.hypot(Math.max(118.5 - x, 0, x - 124.5), Math.max(130 - z, 0, z - 136))).toBeGreaterThanOrEqual(1.2);
		}

		expect(buildAll(grid, [], flat)).toHaveLength(0);
	});
	it('should string wires between neighboring poles', () => {
		const all = <Tile3DInstance[]>buildAll(grid, town, flat, [54821, 28082]).filter(f => f.type === 'instance');
		const poles = all.filter(f => f.instanceType === 'utilityPole');
		const wires = all.filter(f => f.instanceType === 'wire');

		expect(wires.length).toBeGreaterThan(8);
		expect(wires.length % 4).toBe(0);

		for (const {x, y, z, scaleX} of wires) {
			// Up at the crossarm, and no longer than a span and a half
			expect(y).toBeCloseTo(9.01, 1);
			expect(scaleX * 50).toBeLessThan(47);
			expect(poles.some(pole => Math.hypot(pole.x - x, pole.z - z) < 24)).toBe(true);
		}
	});
	it('should leave no wire behind when its pole is left out for being at the road', () => {
		// Paving wider than the road as drawn, over part of the town: the poles there are left out
		const shape: any = {getDepth: (x: number): number => x < 300 ? 1 : -10};
		const handler = new StreetHandler(
			{nodes: [], polylines: grid, areas: town} as VectorFeatureCollection, 54821, 28082, settings, [], shape
		);
		handler.setMercatorScale(1);
		const request = handler.getRequestedHeightPositions();
		// Ground well above sea level
		request.callback(new Float64Array(request.positions.length / 2).fill(10));
		const wires = (<Tile3DInstance[]>handler.getFeatures()).filter(f => f.instanceType === 'wire');

		expect(wires.length).toBeGreaterThan(0);

		for (const {y} of wires) {
			expect(y).toBeCloseTo(19.01, 1);
		}
	});
	it('should park scooters by houses, off roads, out of walls and in mixed colors', () => {
		const shops = Array.from({length: 64}, (_, i) => building(40 + (i % 8) * 75 + 4.5, 40 + Math.floor(i / 8) * 75 + 6, 60));
		const all = <Tile3DInstance[]>buildAll(grid, shops, x => x, [54821, 28082]).filter(f => f.type === 'instance');
		const scooters = all.filter(f => f.instanceType.startsWith('scooter'));
		const lines = Array.from({length: 8}, (_, i) => 40 + i * 75);

		expect(scooters.length).toBeGreaterThan(10);

		for (const scooter of scooters) {
			const {x, y, z, rotation, instanceType} = scooter;
			expect(y).toBe(x);

			// Square to the road
			expect(Math.abs(Math.sin(rotation * 2))).toBeLessThan(0.11);

			for (const t of [-0.86, 0, 0.86]) {
				const [px, pz] = [x + Math.sin(rotation) * t, z + Math.cos(rotation) * t];
				expect(Math.min(...lines.map(v => Math.abs(px - v)), ...lines.map(v => Math.abs(pz - v)))).toBeGreaterThan(3.2);

				for (const {rings} of shops) {
					const [a, , c] = rings[0].nodes;
					expect(Math.hypot(Math.max(a.x - px, 0, px - c.x), Math.max(a.y - pz, 0, pz - c.y))).toBeGreaterThan(0.4);
				}
			}

			expect(scooters.some(other => other !== scooter && other.instanceType === instanceType &&
				Math.hypot(other.x - x, other.z - z) < 5.9)).toBe(false);
		}
	});
});
