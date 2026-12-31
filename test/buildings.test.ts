// The buildings of tin-apocalypse as they were before the move (docs/d3.md), and what src/ makes of the same questions
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
// @ts-ignore no types
import { getAddedCases, getFenceCases, getRoofCases, hashFence, hashGeometry } from './roofCases.mjs';
// @ts-ignore no types
import { askAreas, Choices } from './areaCases.mjs';
// @ts-ignore no types
import { readSkeletons } from './skeletons.mjs';
import { inside } from './built.ts';

const kept = JSON.parse(readFileSync(new URL('fixtures/buildings.json', import.meta.url), 'utf8'));
const api = new Function(`${readFileSync(new URL('../dist/mapmoor.js', import.meta.url), 'utf8')}\nreturn Mapmoor;`)();
const all = inside(`
  export {default as Builder} from './tile3d/builders/Tile3DExtrudedGeometryBuilder.ts';
  export {default as Multipolygon} from './tile3d/builders/Tile3DMultipolygon.ts';
  export {default as Ring, Tile3DRingType as RingType} from './tile3d/builders/Tile3DRing.ts';
  export {default as FenceBuilder} from './tile3d/builders/FenceBuilder.ts';
  export {default as Vec2} from './math/Vec2.ts';
  export {setSkeletonBuilder} from './tile3d/builders/skeleton.ts';
  export {BuildingMaterialNames as names} from './tile3d/buildingMaterials.ts';
  export {GroundMaterialNames as grounds} from './tile3d/groundMaterials.ts';
  export {default as AreaHandler} from './tile3d/handlers/VectorAreaHandler.ts';
  export {Colors as colors, House as house, Signs as signShape} from '../test/buildings/tin/values.ts';`);
all.setSkeletonBuilder(readSkeletons('roofs'));
/** The numbers of Tin are the places of the names in the list */
const numbers = Object.fromEntries(all.names.map((name: string, i: number) => [name, i]));
const getBuilder = (rings: number[][][], table = numbers): any => {
  const shape = new all.Multipolygon();
  rings.forEach((ring, i) => shape.addRing(new all.Ring(i ? all.RingType.Inner : all.RingType.Outer, ring.map(([x, y]) => new all.Vec2(x, y)))));
  return new all.Builder({ type: 1, id: 42 }, shape, table, 30);
};
/** Runs a case with material names where Tin has numbers */
function buildRoof({ rings, roof, walls }: any, table?: Record<string, number>): any {
  const builder = getBuilder(rings, table);
  const { skirt, facadeHeightOverride } = builder.addRoof({ ...roof, material: all.names[roof.textureId] });
  builder.addWalls({ ...walls, wallMaterial: all.names[walls.textureIdWall], windowMaterial: all.names[walls.textureIdWindow], height: facadeHeightOverride ?? walls.height, skirt });
  return builder;
}

test('every roof case has an answer', () => {
  assert.deepEqual(getRoofCases().map((c: { name: string }) => c.name).sort(), Object.keys(kept.roofs).sort());
});

test('the buildings of the kept tiles go with the tiles', async () => {
  for (const [at, { slope, flat }] of Object.entries<any>(kept.tiles)) {
    const [x, y] = at.split('_').map(Number);
    const tile = new Uint8Array(readFileSync(new URL(`fixtures/${at}.pbf`, import.meta.url)));
    const { areas } = await api.createVectorTileReader(async () => tile.buffer).getCollection({ x, y, zoom: 16 });
    const ids = new Set(areas.map((a: any) => String(a.osmReference?.id)));
    assert.equal(slope.rows.length, slope.buildings, at);
    assert.equal(flat.buildings, slope.buildings, `${at}: the land changes no number of buildings`);
    // in Taiwan a long block is cut into houses with numbers of their own
    if (slope.instances.of.house) continue;
    for (const row of slope.rows) assert.ok(ids.has(row.split('/')[0]), `${at}: ${row}`);
  }
});

test('every roof, with the walls under it, is what Tin made', t => {
  const errors = t.mock.method(console, 'error', () => {});
  const made = Object.fromEntries(getRoofCases().map((c: any) => { const b = buildRoof(c); return [c.name, hashGeometry(b.getGeometry(), b.getTerrainMaskGeometry())]; }));
  assert.deepEqual(made, kept.roofs);
  // every skeleton can be built, and nothing else goes wrong
  assert.deepEqual(errors.mock.calls.map(c => c.arguments[0]), []);
});

test('a roof whose skeleton cannot be built is flat and says so', t => {
  const errors = t.mock.method(console, 'error', () => {}), roof = getRoofCases().find((c: { name: string }) => c.name === 'round Hipped plain');
  const heights = (): number => new Set(buildRoof(roof).getGeometry().positionBuffer.filter((_: number, i: number) => i % 3 === 1)).size, pointed = heights();
  t.after(() => all.setSkeletonBuilder(readSkeletons('roofs')));
  all.setSkeletonBuilder(() => null);
  assert.ok(heights() < pointed);
  assert.deepEqual(errors.mock.calls.map(c => c.arguments[0]), ['Straight skeleton is null']);
});

test('temple and school fronts, ridges, panels and fences are what Tin made', () => {
  const made: Record<string, string> = {};
  for (const { name, rings, method, params: { textureId, ...params } } of getAddedCases()) {
    const builder = getBuilder(rings);
    builder[method](textureId === undefined ? params : { ...params, material: all.names[textureId] });
    made[name] = hashGeometry(builder.getGeometry());
  }
  for (const { name, vertices, params } of getFenceCases()) made[name] = hashFence(all.FenceBuilder.build({ vertices: vertices.map(([x, y]: number[]) => new all.Vec2(x, y)), ...params }));
  assert.deepEqual(made, kept.added);
});

test('every kind of area, and every make of house, is what Tin made', () => {
  const ground = { materialNumbers: Object.fromEntries(all.grounds.map((name: string, i: number) => [name, i])), choices: Choices };
  const buildings = { materialNumbers: numbers, colors: all.colors, houseWidth: all.house.width, signShape: all.signShape, smoothNormalsAngle: 30, flagBuilding: (kind: string) => kind === 'school' };
  assert.deepEqual(askAreas((area: object) => new all.AreaHandler(area, { ground, buildings })), kept.areas);
});

test('the game says which number each material gets, and only that changes', () => {
  const roof = getRoofCases().find((c: { name: string }) => c.name === 'box Hipped across');
  const own = buildRoof(roof).getGeometry(), other = buildRoof(roof, Object.fromEntries(all.names.map((name: string, i: number) => [name, 200 - i]))).getGeometry();
  assert.deepEqual([...other.textureIdBuffer], [...own.textureIdBuffer].map(id => 200 - id));
  assert.deepEqual(other.positionBuffer, own.positionBuffer);
  // the roof, windows on all four walls, and the underside, which is always concrete
  assert.deepEqual([...new Set<number>(own.textureIdBuffer)].map(id => all.names[id]).sort(), ['roof_concrete', 'roof_generic_3', 'roof_metal']);
});

test('a material without a number is refused where it is used, not drawn as something else', () => {
  const roof = getRoofCases().find((c: { name: string }) => c.name === 'box Hipped across'), [used, wall, window] = [roof.roof.textureId, roof.walls.textureIdWall, roof.walls.textureIdWindow].map(id => all.names[id]);
  for (const name of [used, wall, window]) for (const wrong of [undefined, NaN, -1, 256, 1.5]) assert.throws(() => buildRoof(roof, { ...numbers, [name]: wrong as number }), new RegExp(`${name}$`));
  // a table from before a material was added keeps working
  const { roof_thatch: _, ...older } = numbers;
  assert.deepEqual(buildRoof(roof, older).getGeometry(), buildRoof(roof).getGeometry());
});

test('a color the game lacks is refused', () => {
  const { check, colors } = inside(`
    export {completeBuildingColors as check} from './tile3d/taiwan/gameValues.ts';
    export {Colors as colors} from '../test/buildings/tin/values.ts';`);
  check(colors);
  for (const name of Object.keys(colors)) {
    const { [name]: _, ...rest } = colors;
    assert.throws(() => check(rest), new RegExp(`lack ${name}$`));
    assert.throws(() => check({ ...colors, [name]: Array.isArray(colors[name]) ? [] : NaN }), new RegExp(`lack ${name}$`));
  }
  assert.throws(() => check({ ...colors, iron: [0x4F7FA8, undefined] }), /lack iron$/);
});
