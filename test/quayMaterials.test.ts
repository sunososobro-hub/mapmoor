// A quay, the top of a breakwater, a wall against the sea and the concrete in front of houses can be told apart (#119), and whoever does not
// ask for that gets the numbers and the pieces as they always were
import { test } from 'node:test';
import { load } from './built.ts';
import expect from './expect.ts';

const Mapmoor = load(), scale = 1.1;
const names: string[] = Mapmoor.getGroundMaterials(), plain = Object.fromEntries(names.map((name, i) => [name, i]));
const finer = { ...plain, quay_concrete: 90, breakwater_concrete: 91, sea_wall: 92 };
// no building is built here, but the table is looked at
const colors = Object.fromEntries(['iron', 'tile', 'brick', 'cement', 'factoryWall', 'schoolWall', 'shutter'].map(name => [name, [0]]).concat(['templeWall', 'templeRoof', 'templeRidge', 'courtyardWall',
	'courtyardRoof', 'arcadePillar', 'arcadeCeiling'].map(name => [name, 0] as any)));
const node = (x: number, y: number) => ({ type: 'node', osmReference: null, descriptor: null, x, y, rotation: 0 });
const box = (descriptor: object, x0: number, z0: number, x1: number, z1: number): any => ({
	type: 'area', osmReference: null, descriptor, rings: [{ type: 1, nodes: [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]].map(([x, z]) => node(x, z)) }]
});
const way = (descriptor: object, ...points: [number, number][]): any => ({ type: 'polyline', osmReference: null, descriptor, nodes: points.map(p => node(...p)) });
const wharf = { type: 'path', pathType: 'roadway', roadClass: 'service', width: 5, judged: { rule: 'harbourRoad', type: 'wharf', confidence: 1, partOf: 'quay' } };
const areas = [
	box({ type: 'harbour', harbourKind: 'basin' }, 100, 100, 200, 300), box({ type: 'harbour', harbourKind: 'land', harbourType: 'port' }, 200, 100, 260, 300),
	box({ type: 'harbour', harbourKind: 'land', harbourType: 'breakwater' }, 60, 100, 90, 400), box({ type: 'ground', material: 'concrete' }, 400, 100, 440, 140)
];
const polylines = [way(wharf, [230, 110], [230, 290]), way(wharf, [75, 110], [75, 390])];

function build(materialNumbers: object, keepBreakwaters?: boolean) {
	const map = { nodes: [], polylines, areas: Mapmoor.layQuays({ map: { areas, polylines }, scale, breakwater: 'quay', ...(keepBreakwaters !== undefined && { keepBreakwaters }) }) };
	const ground = { materialNumbers }, count = new Map<string, number>();
	const features = [
		...Mapmoor.createMapObjects({ map, scale, ground }).lines.getFeatures(),
		...Mapmoor.createAreas({ map, drawnAreas: map.areas, scale, ground, isTaiwan: true, buildings: { materialNumbers: {}, colors, houseWidth: 4.5, signShape: {} } }).getFeatures()
	].filter((f: any) => f.type === 'projected');
	// how much ground each number has, by where it lies: square units
	for (const { positionBuffer: p, textureIdBuffer: t } of features) {
		for (let i = 0; i < t.length; i += 3) {
			const [a, b, c] = [0, 3, 6].map(k => [p[i * 3 + k], p[i * 3 + k + 2]]), x = (a[0] + b[0] + c[0]) / 3, z = (a[1] + b[1] + c[1]) / 3;
			const key = `${t[i]} ${x < 90 && z > 100 ? 'breakwater' : x < 300 ? 'quay' : 'yard'}`;

			count.set(key, (count.get(key) ?? 0) + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2);
		}
	}
	return { features, places: Object.fromEntries([...count].map(([key, size]) => [key, Math.round(size)]).sort()) };
}

test('a game with a number for each gets quay, breakwater and yard apart, the ways on them too', () => {
	const { places } = build(finer, true);

	expect(Object.keys(places).sort()).toEqual(['90 quay', '91 breakwater', `${plain.concrete} yard`].sort());
	// nothing is lost or laid twice: the same ground as in one piece
	const sum = (all: object): number => Object.values(all).reduce((total, size) => total + size, 0);

	// in a thousandth: the outlines are rounded to the centimeter
	expect(Math.abs(sum(places) / sum(build(plain).places) - 1)).toBeLessThan(0.001);
});

test('without numbers for them all is the concrete it was, to the last corner', () => {
	const [old, named] = [build(plain), build(finer)];

	expect(Object.keys(old.places).every(key => key.startsWith(`${plain.concrete} `))).toBe(true);
	expect(old.features.map((f: any) => f.positionBuffer)).toEqual(named.features.map((f: any) => f.positionBuffer));
	// a number for the quay alone: the tops of breakwaters go with it, as they are one piece
	expect(Object.keys(named.places).sort()).toEqual(['90 breakwater', '90 quay', `${plain.concrete} yard`].sort());
});

test('the finer codes name what stands in for them, and the list of all codes stays', () => {
	expect(Mapmoor.getFinerMaterials()).toEqual({ quay_concrete: 'concrete', breakwater_concrete: 'concrete', sea_wall: 'concrete_wall', yellow_paint: 'red_paint', drain_cover: 'drain_grate', drain_inlet: 'drain_grate' });
	expect(names.includes('quay_concrete')).toBe(false);
	expect(Object.values(Mapmoor.getFinerMaterials()).every((name: any) => names.includes(name))).toBe(true);
});
