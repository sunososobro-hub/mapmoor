import Vec2 from '../../src/math/Vec2.ts';
import {OSMReferenceType} from '../../src/vector/features/OSMReference.ts';
import Tile3DMultipolygon from '../../src/tile3d/builders/Tile3DMultipolygon.ts';
import Tile3DRing, {Tile3DRingType} from '../../src/tile3d/builders/Tile3DRing.ts';
import Tile3DExtrudedGeometryBuilder from '../../src/tile3d/builders/Tile3DExtrudedGeometryBuilder.ts';
import {BuildingMaterialNames, BuildingMaterialNumbers} from '../../src/tile3d/buildingMaterials.ts';

const numbers = Object.fromEntries(BuildingMaterialNames.map((name, i) => [name, i])) as BuildingMaterialNumbers;

// x points north, y east
function front(north: number, east: number): Float32Array {
	const multipolygon = new Tile3DMultipolygon();
	const nodes = [[0, 0], [north, 0], [north, east], [0, east], [0, 0]].map(([x, y]) => new Vec2(x, y));

	multipolygon.addRing(new Tile3DRing(Tile3DRingType.Outer, nodes));

	const builder = new Tile3DExtrudedGeometryBuilder({type: OSMReferenceType.Way, id: 1}, multipolygon, numbers);

	builder.addTempleFront({bottom: 0, ground: 0, wallHeight: 4.2, unit: 1});

	return builder.getGeometry().positionBuffer;
}

describe('temple front', () => {
	it('should stand on the south one of the two long walls', () => {
		const xs = front(10, 16).filter((v, i) => i % 3 === 0);

		expect(xs.length).toBeGreaterThan(0);
		expect(Math.min(...xs)).toBeLessThan(-1);
		expect(Math.max(...xs)).toBeLessThan(0.01);
	});

	it('should leave a short wall alone', () => {
		expect(front(4, 4).length).toBe(0);
	});
});
