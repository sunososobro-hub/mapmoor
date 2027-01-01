import test from 'node:test';
import assert from 'node:assert/strict';
import { Surfaces, getSurface, mayStand, createDitchClear, keepWeedsOffDitches } from '../src/placement.ts';

test('the surface of a picture', () => {
  assert.equal(getSurface('asphalt', 'road'), Surfaces.road);
  assert.equal(getSurface('asphalt', 'paint'), null);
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
