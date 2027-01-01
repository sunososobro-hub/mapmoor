// The tests that came from tin-apocalypse with the grid (#68), and the numbers a game writes a second time
import test from 'node:test';
import assert from 'node:assert/strict';
import type * as ForestRoom from '../src/forestRoom.d.ts';
import { load } from './built.ts';

const { getForestRoom, getForestRoomGrid, readForestRoom }: typeof ForestRoom = load();
// ZIndexMap of the ground: grass and the concrete in front of houses
const Grass = 1, ConcreteArea = 25;

const Size = 611.4962158203125;
const node = (x: number, y: number) => ({ x, y, descriptor: {} });
const area = (type: string, ...rings: [number, number][][]) => ({ descriptor: { type }, rings: rings.map(ring => ({ nodes: ring.map(([x, y]) => node(x, y)) })) });
const square = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const line = (descriptor: object, ...points: [number, number][]) => ({ descriptor, nodes: points.map(([x, y]) => node(x, y)) });
const everywhere = area('forest', square(-12, -12, Size + 12, Size + 12));
const at = (room: Uint8Array, x: number, y: number) => readForestRoom(room, x / Size, y / Size);
const close = (value: number, wanted: number) => assert.ok(Math.abs(value - wanted) < 0.05, `${value} is not ${wanted}`);

test('the format of the grid', () => {
  assert.deepEqual(getForestRoomGrid(), { size: 256, padding: 1, reach: 16, lowest: -4 });
  assert.equal(getForestRoom({ map: { areas: [everywhere], polylines: [], nodes: [] }, scale: 1 })!.length, 256 * 256);
});

test('nowhere without a wood', () => {
  assert.equal(getForestRoom({ map: { areas: [area('grass', square(0, 0, 99, 99))], polylines: [], nodes: [] }, scale: 1 }), null);
});

test('the wood reaches over the seam to the next tile', () => {
  const room = getForestRoom({ map: { areas: [everywhere], polylines: [], nodes: [] }, scale: 1 })!;
  for (const [x, y] of [[0, 0], [Size, Size], [0, 300], [300, 300]]) close(at(room, x, y), 16);
});

test('off sidewalks and the concrete in front of houses, but beside grass painted on the map', () => {
  const triangle = new Float32Array([100, 0, 100, 160, 0, 100, 100, 0, 160]);
  const room = getForestRoom({
    map: { areas: [everywhere], polylines: [], nodes: [] }, scale: 1,
    laid: [{ zIndex: ConcreteArea, positionBuffer: triangle }, { zIndex: Grass, positionBuffer: triangle.map(v => v && v + 200) }]
  })!;
  assert.ok(at(room, 115, 115) < 0);
  close(at(room, 315, 315), 16);
});

test('meters from the edge of a road, a trail and a house', () => {
  const room = getForestRoom({
    map: {
      areas: [everywhere, area('building', square(300, 400, 312, 410))],
      polylines: [line({ type: 'path', pathType: 'roadway', width: 6 }, [0, 300], [Size, 300]), line({ type: 'path', pathType: 'footway', width: 2 }, [0, 200], [Size, 200])],
      nodes: []
    },
    scale: 1
  })!;
  assert.ok(at(room, 200, 300) < 0);
  assert.ok(at(room, 200, 200) < 0.8);
  assert.ok(at(room, 306, 405) < 0);
  assert.ok(at(room, 200, 308) > at(room, 200, 304));
  close(at(room, 200, 250), 16);
});

test('holes of the wood, water, wires and pylons', () => {
  const room = getForestRoom({
    map: {
      areas: [area('forest', square(-12, -12, Size + 12, Size + 12), square(100, 100, 160, 160)), area('water', square(400, 0, 440, 200))],
      polylines: [line({ type: 'powerLine' }, [500, 0], [500, Size])],
      nodes: [{ ...node(500, 300), descriptor: { type: 'transmissionTower' } }]
    },
    scale: 1
  })!;
  assert.ok(at(room, 130, 130) < 0);
  assert.ok(at(room, 420, 100) < 0);
  close(at(room, 500, 100), 1.8);
  assert.ok(at(room, 500, 300) < 0);
});
