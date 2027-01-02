// Which buildings are temples by the places of worship on the map (#173), from the public functions
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { buildingNumbers } from './buildingTile.mjs';
// @ts-ignore no types
import { box, building, cut, Row, scale, Side, Size } from './places.mjs';
// @ts-ignore no types
import { materialNumbers } from './roadTile.mjs';

const api: any = load(), { values } = inside("export * as values from '../test/buildings/tin/values.ts';");
type Mark = { religion?: string, name?: string };
const Taoist: Mark = { religion: 'taoist' };
const yes = (id: number, points: number[][], more: object = {}, kind = 'yes') => ({ id, points, descriptor: building(kind, more) });
const point = (at: number[], descriptor: Mark = Taoist) => ({ id: 900, at, descriptor: { type: 'placeOfWorship', ...descriptor } });
const grounds = (points: number[][], descriptor: Mark = Taoist, id = 901) => ({ id, points, descriptor });
/** The ids of the temples there are then */
const find = (world: object, rules?: object): number[] => {
	const map = cut(world), areas = api.markTemples({ map, y: Row, rules });
	return areas.filter((a: any) => a.descriptor.buildingKind === 'temple').map((a: any) => a.osmReference.id);
};
const House = yes(1, box(100, 100, 20, 12));

describe('a point', () => {
	test('in a building that says nothing else makes it a temple, and only that one', () => {
		assert.deepEqual(find({ areas: [House, yes(2, box(121, 100, 20, 12))], worship: [point([110, 106])] }), [1]);
		assert.deepEqual(find({ areas: [House] }), []);
	});

	test('beside a building counts, far from it or between two it does not', () => {
		const near = (x: number, more: object[] = [], rules?: object) => find({ areas: [House, ...more], worship: [point([x, 106])] }, rules);
		assert.deepEqual(near(124), [1]);
		assert.deepEqual(near(128), []);
		assert.deepEqual(near(128, [], { reach: 10 }), [1]);
		assert.deepEqual(near(124, [yes(2, box(129, 100, 20, 12))]), []);
		assert.deepEqual(near(122, [yes(2, box(129, 100, 20, 12))]), [1]);
		assert.deepEqual(find({ areas: [yes(1, box(100, 100, 40, 20))], worship: [point([142, 110])] }), [], 'beside a whole block it says little');
	});

	test('in the smallest of two that lie over each other, and in none where one of them is something else', () => {
		const inner = yes(2, box(105, 102, 8));
		assert.deepEqual(find({ areas: [House, inner], worship: [point([108, 105])] }), [2]);
		assert.deepEqual(find({ areas: [House, { ...inner, descriptor: building('church') }], worship: [point([108, 105])] }), []);
	});

	test('in the yard of a building does not lie in the building', () => {
		const around = { ...yes(1, box(100, 100, 60)), holes: [box(110, 110, 40)] };
		assert.deepEqual(find({ areas: [around, yes(2, box(122, 122, 10))], worship: [point([127, 127])] }), [2]);
		assert.deepEqual(find({ areas: [around], worship: [point([130, 130])] }), []);
	});
});

describe('the grounds of a temple', () => {
	const Halls = [yes(1, box(100, 100, 12)), yes(2, box(100, 120, 30, 20)), yes(3, box(140, 100, 6)), yes(4, box(300, 300, 40))];

	test('of several buildings only the largest is the temple', () => assert.deepEqual(find({ areas: Halls, worship: [grounds(box(95, 95, 60))] }), [2]));
	test('where one is mapped as the temple, the others stay what they are', () => {
		assert.deepEqual(find({ areas: [...Halls, yes(5, box(120, 100, 8), {}, 'temple')], worship: [grounds(box(95, 95, 60))] }), [5]);
	});
	test('a school or a block of flats on them is not taken for it, however large', () => {
		assert.deepEqual(find({ areas: [...Halls, yes(5, box(130, 112, 25, 40), {}, 'school')], worship: [grounds(box(95, 95, 60))] }), [2]);
	});
	test('drawn over the building itself', () => assert.deepEqual(find({ areas: Halls, worship: [grounds(Halls[0].points, Taoist, 1)] }), [1]));
	test('a block that only reaches into them, or goes around them, is not on them', () => {
		assert.deepEqual(find({ areas: [yes(1, box(140, 95, 40))], worship: [grounds(box(95, 95, 60))] }), []);
		assert.deepEqual(find({ areas: [{ ...yes(1, box(90, 90, 40)), holes: [box(100, 100, 20)] }], worship: [grounds(box(100, 100, 20))] }), []);
	});
});

describe('what is no temple', () => {
	const at = (descriptor: Mark, more: object = {}, kind = 'yes') => find({ areas: [yes(1, House.points, more, kind)], worship: [point([110, 106], descriptor)] });
	const over = (descriptor: Mark, more: object = {}) => find({ areas: [yes(1, House.points, more)], worship: [grounds(House.points, descriptor, 1)] });

	test('churches, mosques and other faiths, whatever they are called', () => {
		for (const religion of ['christian', 'muslim', 'hindu', 'jewish', 'shinto', 'confucian', 'taoist;christian']) for (const name of [undefined, '某某宮', '某某寺']) {
			assert.deepEqual([at({ religion, name }), over({ religion }, { label: name ?? null })], [[], []], `${religion} ${name}`);
		}
	});
	test('only with one of our religions, or several of them', () => {
		for (const religion of ['taoist', 'buddhist', 'chinese_folk', 'chinese_folk;buddhist', 'taoist; buddhist']) assert.deepEqual(at({ religion }), [1], religion);
		assert.deepEqual(at({ religion: 'taoist' }, {}, 'church'), []);
	});
	test('without a religion the name says it, that of the place or that of the building', () => {
		for (const name of ['馬公廟', '北天宮', '清水寺', '代府殿', '林家祠堂', '天壇']) assert.deepEqual([at({ name }), over({}, { label: name })], [[1], [1]], name);
		for (const name of ['忠澤堂', '基督長老教會', '某某教堂', '東港清真寺', '末世聖徒聖殿', '天主堂', '神召會', '拿撒勒人會聖殿教會', undefined]) assert.deepEqual([at({ name }), over({}, { label: name ?? null })], [[], []], name);
	});
	test('a building with the name of a church is never one, though the point says so', () => assert.deepEqual(at(Taoist, { label: '台灣基督長老教會' }), []));
	test('shops, flats, schools, roofs, and what is too large or too high', () => {
		for (const kind of ['retail', 'commercial', 'apartments', 'school', 'industrial', 'hospital', 'church', 'mosque', 'roof', 'garage']) assert.deepEqual(at(Taoist, {}, kind), [], kind);
		assert.deepEqual([at(Taoist, {}, 'house'), at(Taoist, { buildingFoundation: false, buildingLevels: 3 }), at(Taoist, { buildingFoundation: false, buildingLevels: 9 })], [[1], [1], []]);
		const large = { areas: [yes(1, box(100, 100, 60, 40))], worship: [point([110, 106])] };
		assert.deepEqual([find(large), find(large, { mostArea: 3000 })], [[], [1]]);
	});
});

test('without places of worship the areas are the same list, and nothing of the map is changed', () => {
	const bare = cut({ areas: [House] });
	assert.equal(api.markTemples({ map: bare, y: Row }), bare.areas);
	const other = cut({ areas: [House], worship: [point([110, 106], { religion: 'christian' })] });
	assert.equal(api.markTemples({ map: other, y: Row }), other.areas);
	const map = cut({ areas: [House, yes(2, box(300, 300, 20))], worship: [point([110, 106])] }), before = structuredClone(map);
	const areas = api.markTemples({ map, y: Row });
	assert.deepEqual(map, before);
	assert.equal(areas[1], map.areas[1]);
	assert.deepEqual(areas[0], { ...map.areas[0], descriptor: { ...map.areas[0].descriptor, buildingKind: 'temple' } });
	api.getTempleRules().names.length = 0;
	assert.ok(api.getTempleRules().names.includes('廟'), 'the rules are a copy');
});

test('it is built as one that is mapped as a temple: no shop, no sign, no arcade', () => {
	const road = { id: 50, points: [[60, 118], [200, 118]], descriptor: { type: 'path', pathType: 'roadway', roadClass: 'secondary', width: 8, lanesForward: 1, lanesBackward: 1 } };
	const world = (kind: string) => ({ areas: [yes(1, box(100, 100, 12, 10), {}, kind), ...[0, 1, 2, 3].map(i => yes(10 + i, box(118 + i * 14, 100, 12, 10)))], lines: [road] });
	api.setSkeletonBuilder(() => null);
	const build = (map: any): any[] => {
		const town = api.planTown({ map, x: 54000, y: Row, scale, houseSize: values.House }), ground = { materialNumbers: materialNumbers(api) };
		const part = api.createAreas({
			map: { ...map, areas: town.areas, polylines: town.polylines }, drawnAreas: town.drawnAreas, scale, ground, isTaiwan: true,
			buildings: { materialNumbers: buildingNumbers(api), colors: values.Colors, houseWidth: values.House.width, signShape: values.Signs }
		});
		const asked = part.getRequestedHeightPositions();
		asked.callback(new Float64Array(asked.positions.length / 2));
		return [part.getFeatures(), town.lots];
	};
	const plain = cut({ ...world('yes'), worship: [point([106, 105])] }), marked = { ...plain, areas: api.markTemples({ map: plain, y: Row }) };
	assert.deepEqual(build(marked), build(cut(world('temple'))));
	assert.notDeepEqual(build(marked), build(plain));
	// What a shop or a home has: a rolling shutter on its wall, or a house of the game's parts in its place
	const [shutters, metal] = [values.Colors.shutter, api.getBuildingMaterials().indexOf('roof_metal')];
	const isShop = ([features, lots]: any[]) => lots.some(({ id }: any) => id === 1) || features.some((f: any) => f.idBuffer?.[0] === 1 && Array.from(f.textureIdBuffer).some((t, i) =>
		t === metal && shutters.includes(f.colorBuffer[i * 3] << 16 | f.colorBuffer[i * 3 + 1] << 8 | f.colorBuffer[i * 3 + 2])));
	assert.deepEqual([isShop(build(plain)), isShop(build(marked))], [true, false]);
});

describe('two tiles', () => {
	const World = {
		areas: [
			yes(1, box(Side - 12, 100, 30, 12)),                                                             // over the edge, the point 15 m on the other side of it
			yes(2, box(Side - 40, 300, 15)), yes(3, box(Side + 30, 300, 25)), yes(4, box(Side - 10, 300, 18)), // on the same grounds; the largest is further in
			yes(5, box(Side - 6, 500, 10)), yes(6, box(Side + 6, 500, 9)),                                      // a point beside the second of them
			yes(7, box(Side - 10, Side - 10, 20))
		],
		worship: [point([Side + 15, 106]), grounds(box(Side - 45, 295, 105, 40)), { ...point([Side + 17, 504]), id: 903 }, { ...point([Side + 5, Side + 5]), id: 904 }]
	};
	const ask = (dx: number, dy: number, withNeighbours = true) => {
		const map = cut(World, dx, dy), asked: [number, number][] = api.getTempleTilesToAsk({ map, y: Row + dy });
		const around = asked.map(([i, j]) => ({ dx: i, dy: j, map: cut(World, dx + i, dy + j) })), areas = api.markTemples({ map, y: Row + dy, around: withNeighbours ? around : [] });
		return new Map<number, boolean>(areas.map((a: any) => [a.osmReference.id, a.descriptor.buildingKind === 'temple']));
	};

	test('make the same of a building that both of them draw', () => {
		const tiles = [ask(0, 0), ask(1, 0), ask(0, 1), ask(1, 1)];
		const temples = new Set(tiles.flatMap(tile => [...tile].filter(([, is]) => is).map(([id]) => id)));
		assert.deepEqual([...temples].sort(), [1, 3, 6, 7]);
		for (const tile of tiles) for (const [id, is] of tile) assert.equal(is, temples.has(id), `building ${id}`);
		assert.equal(ask(0, 0, false).get(1), false, 'alone it cannot know');
	});

	test('a tile with nothing at its edges asks nobody', () => {
		assert.deepEqual(api.getTempleTilesToAsk({ map: cut({ areas: [House, yes(2, box(Side - 20, 300, 30), {}, 'school')] }), y: Row }), []);
		assert.deepEqual(api.getTempleTilesToAsk({ map: cut({ areas: [yes(1, box(Side - 20, 300, 30))] }), y: Row }), [[1, 0]]);
		assert.deepEqual(api.getTempleTilesToAsk({ map: cut({ areas: [yes(1, box(-10, -10, 30))] }), y: Row }).sort(), [[-1, -1], [-1, 0], [0, -1]]);
		assert.deepEqual(api.getTempleTileTypes(), ['building', 'placeOfWorship']);
	});
});

test('a real tile: Luzhou, with the two layers of #155', async () => {
	const data = new Uint8Array(readFileSync(new URL('fixtures/places/54881_28048.pbf', import.meta.url)));
	const map = await api.createVectorTileReader(async () => data.slice().buffer, { extras: ['worship'] }).getCollection({ x: 54881, y: 28048, zoom: 16 });
	for (const n of [...map.areas, ...map.worship.filter((w: any) => w.type === 'area')].flatMap((a: any) => a.rings.flatMap((r: any) => r.nodes)).concat(map.worship.filter((w: any) => w.type === 'node'))) [n.x, n.y] = [Size - n.y, n.x];
	const areas = api.markTemples({ map, y: 28048 });
	// 濟天宮, taoist, a point 1.6 m beside it, and 慈明宮, by its name, 4 m. The two that are mapped as temples and the church stay as they are
	assert.deepEqual(areas.filter((a: any, i: number) => a !== map.areas[i]).map((a: any) => a.osmReference.id).sort(), [4000722096, 4000727049]);
	assert.equal(areas.find((a: any) => a.descriptor.label === '蘆洲天主教堂').descriptor.buildingKind, 'church');
});
