import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Surfaces, getSurface, mayStand, createDitchClear, keepWeedsOffDitches, clearWeedClumps, createDitchLines, createOccupied, getOccupant,
  getOccupantRules, getPlacementRules, type GroundTriangles, type PlacedKind
} from '../src/placement.ts';
import { getGutters, getManholes, GutterWidth, ManholeSize } from '../src/tile3d/taiwan/gutters.ts';

test('the surface of a picture', () => {
  assert.equal(getSurface('asphalt', 'road'), Surfaces.road);
  assert.equal(getSurface('asphalt', 'paint'), null);
  assert.equal(getSurface(null, 'fixture'), null);
  assert.equal(getSurface('grass'), Surfaces.open);
  assert.equal(getSurface('forest_floor'), Surfaces.open);
  assert.equal(getSurface('concrete'), Surfaces.taken);
  assert.equal(getSurface(null), Surfaces.taken);
});

test('what may stand where', () => {
  assert.ok(mayStand('bankPlant', Surfaces.road));
  assert.ok(!mayStand('bankStone', Surfaces.road));
  assert.ok(!mayStand('bankPlant', Surfaces.built));
  assert.ok(mayStand('grass', Surfaces.taken));
  assert.ok(mayStand('weedClump', Surfaces.built));
});

test('ditches: openings with their rim, flat strips as they are', () => {
  assert.equal(createDitchClear(null, [], 1, () => true), null);
  const trench = createDitchClear(new Float32Array([0, 0, 10, 0, 0, 1]), [], 1, () => false)!;
  assert.ok(trench.isNear(1, -0.14, 0));
  assert.ok(!trench.isNear(1, -0.2, 0));
  const strip = createDitchClear(null, [{ position: new Float32Array([0, 0, 0, 10, 0, 0, 0, 0, 1]) }], 1, () => true)!;
  assert.ok(strip.isNear(1, -0.14, 0.15));
  assert.ok(!strip.isNear(1, -0.14, 0.1));
});

test('clumps of weeds keep out of ditches', () => {
  const ditch = { nodes: [{ x: 0, y: 0 }, { x: 10, y: 0 }], descriptor: { width: 1.2 } };
  const clump = (z: number) => ({ type: 'instance', instanceType: 'shrubbery', x: 5, z, scale: 0.2 });
  assert.deepEqual(keepWeedsOffDitches([clump(1), clump(2)], [ditch], 1), [clump(2)]);
});

/** Two triangles around a line, of one material */
const strip = ([[ax, az], [bx, bz]]: [number, number][], width: number, material: string): GroundTriangles & { material: string } => {
  const length = Math.hypot(bx - ax, bz - az), [nx, nz] = [-(bz - az) / length * width / 2, (bx - ax) / length * width / 2];
  const [a, b, c, d] = [[ax + nx, 0, az + nz], [bx + nx, 0, bz + nz], [bx - nx, 0, bz - nz], [ax - nx, 0, az - nz]];
  return { material, position: new Float32Array([a, b, c, a, c, d].flat()) };
};
const upright: PlacedKind[] = ['grass', 'bankPlant', 'weedClump', 'woodPlant'];
const ofMaterial = ({ material }: { material: string }) => getOccupant(material);

test('every occupant says something about every kind', () => {
  const kinds = Object.keys(getPlacementRules()).sort();
  for (const [occupant, rule] of Object.entries(getOccupantRules())) {
    assert.deepEqual(Object.keys(rule).sort(), kinds, occupant);
  }
  // meant so, not forgotten: leaves lie on covers, weeds stand along walls and kerbs
  assert.equal(getOccupantRules().manhole.mark, null);
  assert.equal(getOccupantRules().wall.grass, null);
  assert.equal(getOccupantRules().kerb.grass, null);
});

test('no leaf of an upright plant reaches over a drain cover, a manhole or a ditch', () => {
  const road = { points: [[0, 0], [60, 8], [110, -20]] as [number, number][], halfWidth: 3, roadClass: 'residential', id: 7 };
  const covers = [
    ...getGutters([road], () => true).map(line => strip(line, GutterWidth, 'drain_grate')),
    ...getManholes([road], () => true).map(line => strip(line, ManholeSize, 'manhole'))
  ];
  const trench = [[20, 20], [60, 20], [60, 21.2], [20, 20], [60, 21.2], [20, 21.2]];
  const occupied = createOccupied({ scale: 1, pieces: covers, getOccupant: ofMaterial, trenches: new Float32Array(trench.flat()) });
  const triangles = [...covers.flatMap(({ position: p }) => [0, 9].map(i => [0, 3, 6].map(j => [p[i + j], p[i + j + 2]]))), trench.slice(0, 3), trench.slice(3)];
  // apart from the code under test: points all over every footprint
  const points = triangles.flatMap(([a, b, c]) => Array.from({ length: 400 }, (_, i) => {
    const [u, v] = [(i % 20) / 19, Math.floor(i / 20) / 19], [s, t] = u + v > 1 ? [1 - u, 1 - v] : [u, v];
    return [a[0] + (b[0] - a[0]) * s + (c[0] - a[0]) * t, a[1] + (b[1] - a[1]) * s + (c[1] - a[1]) * t];
  }));
  let stood = 0, kept = 0;
  for (let i = 0; i < 6000; i++) {
    const [x, z, radius] = [(i * 0.618034 % 1) * 110, (i * 0.754878 % 1) * 50 - 25, 0.1 + (i * 0.569840 % 1) * 2.5];
    for (const kind of upright) {
      if (!occupied.mayStand(kind, x, z, radius)) {
        kept++;
      } else {
        stood++;
        assert.ok(!points.some(([px, pz]) => Math.hypot(px - x, pz - z) < radius), `${kind} at ${x}, ${z} reaches ${radius}`);
      }
    }
  }
  assert.ok(stood > 1000 && kept > 1000, `${stood} ${kept}`);
});

test('what was dropped or lies flat may be on a cover, and paint keeps nothing off', () => {
  const occupied = createOccupied({ scale: 1, pieces: [strip([[0, 0], [1, 0]], 1, 'manhole'), strip([[5, 0], [6, 0]], 1, 'red_paint')], getOccupant: ofMaterial });
  assert.ok(occupied.mayStand('litter', 0.5, 0, 0.3));
  assert.ok(occupied.mayStand('mark', 0.5, 0, 0.3));
  assert.ok(occupied.mayStand('spawn', 0.5, 0, 0.3));
  assert.ok(!occupied.mayStand('grass', 0.5, 0, 0));
  assert.ok(occupied.mayStand('grass', 5.5, 0, 0.3));
});

test('margins are meters, what something reaches is in map units', () => {
  const ditches = createOccupied({ scale: 2, trenches: new Float32Array([0, 0, 10, 0, 0, 1]) });
  // the rim of 0.15 m, the margin of 0.6 m, and a unit of leaves
  assert.ok(!ditches.mayStand('bankPlant', 1, -2.49, 1));
  assert.ok(ditches.mayStand('bankPlant', 1, -2.51, 1));
  // however far it reaches
  assert.ok(!ditches.mayStand('grass', 1, -30, 29.8));
});

test('a new fixture is a line in the table and its footprint: whoever scatters does not change', () => {
  const clump = (x: number) => ({ type: 'instance', instanceType: 'shrubbery', x, z: 0, scale: 0.2 });
  const scatter = (mayStand: ReturnType<typeof createOccupied>['mayStand']) => [
    ...clearWeedClumps([clump(0), clump(3)], (x, z, reach) => mayStand('weedClump', x, z, reach)).map(({ x }) => `clump ${x}`),
    ...[0, 3].filter(x => mayStand('grass', x, 0, 0.3)).map(x => `grass ${x}`),
    ...[0, 3].filter(x => mayStand('litter', x, 0, 0.3)).map(x => `litter ${x}`)
  ];
  const ask = (pieces: GroundTriangles[], more = {}) => {
    const occupied = createOccupied({ scale: 1, pieces, getOccupant: () => 'meterBox', rules: { ...getOccupantRules(), ...more } });
    return scatter((...place) => occupied.mayStand(...place));
  };
  const box = [strip([[-0.5, 0], [0.5, 0]], 1, 'meter_box')];
  assert.deepEqual(ask([]), ['clump 0', 'clump 3', 'grass 0', 'grass 3', 'litter 0', 'litter 3']);
  assert.deepEqual(ask(box, { meterBox: { ...getOccupantRules().manhole, litter: 0.1 } }), ['clump 3', 'grass 3', 'litter 3']);
  // not in the table: said aloud, nothing grows through it unnoticed
  assert.throws(() => ask(box), /meterBox/);
});

test('ditches that are lines yet, and what only the game knows, are asked as well', () => {
  const line = { nodes: [{ x: 0, y: 0 }, { x: 10, y: 0 }], descriptor: { width: 1.2 } };
  const wall = { occupant: 'floor', isNear: (x: number) => x > 8 };
  const occupied = createOccupied({ scale: 1, sources: [createDitchLines([line], 1), wall] });
  // half of the water, the rim of 0.3 and the clump
  assert.ok(!occupied.mayStand('weedClump', 5, 1.5, 0.74));
  assert.ok(occupied.mayStand('weedClump', 5, 1.7, 0.74));
  assert.ok(!occupied.mayStand('weedClump', 9, 5, 0.74));
});
