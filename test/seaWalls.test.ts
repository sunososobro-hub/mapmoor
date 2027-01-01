// The walls against the sea of a real harbour, from its tile to the built code (#119), with the tiles around its mouth
import { test } from 'node:test';
import type * as Shore from '../src/shore.d.ts';
import { load } from './built.ts';
import expect from './expect.ts';
// @ts-expect-error plain JavaScript, docs/d2/shore.mjs runs it too
import { read } from './shoreCases.mjs';

const Mapmoor = load(), api: typeof Shore = Mapmoor, scale = 1.084;

test('Nanliao on Green Island: high where the sea is, low along the inner quays, and only ways of their own', async () => {
	const map = await read(Mapmoor, 54881, 28531), own = api.getShoreOnTile(map), size = 40075016.68 / 65536;
	const around = await Promise.all([[0, -1], [-1, -1], [-1, 0]].map(async ([dx, dy]) =>
		api.moveShore(api.getShoreOnTile(await read(Mapmoor, 54881 + dx, 28531 + dy)), -dy * size, dx * size)));
	const coast = api.createTileCoast({ map, own, around, getNatural: () => 0, scale });
	const highest = (id: number): number => {
		const { faces } = api.createSeaWalls({ map, own: { ...own, seaWalls: own.seaWalls!.filter(wall => wall.id === id) }, around, coast, scale, materialNumbers: { concrete_wall: 30 } })!;

		return Math.max(...faces.filter((_, i) => i % 6 > 3)) / scale;
	};

	expect(own.seaWalls!.map(({ id }) => id).sort()).toEqual([1569033754, 1569033755, 1569033768, 1569033769]);
	expect(own.seaWalls!.every(({ height }) => height === undefined)).toBe(true);
	// the breakwater, and the spur at the mouth
	for (const id of [1569033768, 1569033769]) expect(highest(id)).toBeCloseTo(4, 3);
	// (1569033754 begins beyond the edge: the next tile builds it)
	expect(highest(1569033755)).toBeCloseTo(1.3, 3);
});

test('whoever builds them has the plain boxes left out, all others get what they always got', async () => {
	const map = await read(Mapmoor, 54881, 28531), names: string[] = Mapmoor.getGroundMaterials();
	const ground = { materialNumbers: Object.fromEntries(names.map((name, i) => [name, i])) };
	const count = (options: object): number => {
		const part = Mapmoor.createMapObjects({ map, scale, ground, ...options }).lines;

		part.setMercatorScale?.(scale);
		return part.getFeatures().filter((f: any) => f.type === 'hugging').length;
	};
	const walls = map.polylines.filter((l: any) => l.descriptor.isSeaWall);

	expect(count({}) - count({ hasSeaWalls: true })).toBe(walls.length);
	expect(walls.every((l: any) => l.descriptor.wallType === 'concrete' && l.descriptor.height === 1)).toBe(true);
	expect(Mapmoor.getSeaWallTypes()).toEqual(['wall']);
	expect(Mapmoor.getBarrierTypes()).toEqual(['seaBreakwater', 'seaGroyne']);
});
