import Earthworks from '../../src/earthworks/Earthworks.ts';
import getRoadStrips, {RoadLine} from '../../src/earthworks/roadStrips.ts';
import {CellSize, TileCells} from '../../src/earthworks/grid.ts';
import {useEarthworks} from '../../src/earthworks/earthworksCutter.ts';
import Tile3DProjectedGeometryBuilder from '../../src/tile3d/builders/Tile3DProjectedGeometryBuilder.ts';
import {Tile3DRingType} from '../../src/tile3d/builders/Tile3DRing.ts';
import Tile3DProjectedGeometry from '../../src/tile3d/features/Tile3DProjectedGeometry.ts';
import {GroundMaterialNames, GroundMaterialNumbers} from '../../src/tile3d/groundMaterials.ts';
import Vec2 from '../../src/math/Vec2.ts';

const materialNumbers = <GroundMaterialNumbers>Object.fromEntries(GroundMaterialNames.map((name, i) => [name, i]));

const hillside = (x: number, z: number): number => x * 0.6 + z * 0.05;
const build = (roads: RoadLine[], land: typeof hillside): Earthworks => new Earthworks(getRoadStrips(roads, CellSize * TileCells, land), land);

test('in the distance the same ground is there without the cuts (#948)', () => {
	const works = build([{points: [[300, 0], [300, 611]], halfWidth: 3}], hillside);
	const getSize = (position: ArrayLike<number>): number => {
		let area = 0;

		for (let i = 0; i < position.length; i += 9) {
			area += Math.abs(
				(position[i + 3] - position[i]) * (position[i + 8] - position[i + 2]) - (position[i + 5] - position[i + 2]) * (position[i + 6] - position[i])
			) / 2;
		}

		return area;
	};
	const make = (nodes: [number, number][], add: (builder: Tile3DProjectedGeometryBuilder) => void): Tile3DProjectedGeometry => useEarthworks(works, () => {
		const builder = new Tile3DProjectedGeometryBuilder(materialNumbers);

		builder.addRing(Tile3DRingType.Outer, nodes.map(([x, z]) => new Vec2(x, z)));
		add(builder);

		return builder.getGeometry();
	});
	const addRoad = (builder: Tile3DProjectedGeometryBuilder): void => builder.addPath({width: 6, uvFollowRoad: true, material: 'asphalt'});
	const road = make([[300, 20], [300, 590]], addRoad);

	expect(road.far.positionBuffer.length).toBeLessThan(road.positionBuffer.length / 4);
	expect(getSize(road.far.positionBuffer) / getSize(road.positionBuffer)).toBeCloseTo(1, 2);
	expect(road.far.textureIdBuffer.length).toBe(road.far.positionBuffer.length / 3);
	expect(road.far.uvBuffer.length).toBe(road.far.textureIdBuffer.length * 2);

	const fence = make([[300, 20], [300, 590]], builder => builder.addFence({minHeight: 0, height: 2, width: 3, material: 'metal_fence'}));

	expect(fence.far.positionBuffer.length).toBeLessThan(fence.positionBuffer.length / 4);
	// away from any road there is only one of it
	expect(make([[60, 20], [60, 590]], addRoad).far).toBeUndefined();
});

test('a material the game has no number for is an error, not another material; one that is not used does not matter', () => {
	const make = (numbers: Partial<GroundMaterialNumbers>): number[] => {
		const builder = new Tile3DProjectedGeometryBuilder(<GroundMaterialNumbers>numbers);

		builder.addRing(Tile3DRingType.Outer, [new Vec2(60, 20), new Vec2(60, 90)]);
		builder.addPath({width: 6, uvFollowRoad: true, material: 'cobblestone'});

		return Array.from(new Set(builder.getGeometry().textureIdBuffer));
	};
	let error = '';

	try {
		make({asphalt: 2});
	} catch (e) {
		error = e.message;
	}

	expect(error.endsWith('for cobblestone')).toBe(true);
	expect(make({cobblestone: 3})).toEqual([3]);
});
