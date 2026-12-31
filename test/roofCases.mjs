// Every kind of roof on every kind of outline, with the walls under it. The answers of tin-apocalypse are in fixtures/buildings.json (docs/d3.md)
import { createHash } from 'node:crypto';

const circle = (n, r) => Array.from({ length: n }, (_, i) => [50 + r * Math.cos(i / n * 2 * Math.PI), 50 + r * Math.sin(i / n * 2 * Math.PI)]);
/** Closed, as the map has them. The first ring is the outer one */
export const Outlines = Object.fromEntries(Object.entries({
  box: [[[10, 10], [30, 10], [30, 22], [10, 22]]],
  square: [[[10, 10], [22, 10], [22, 22], [10, 22]]],
  turned: [[[40, 10], [57.3, 20], [51.3, 30.4], [34, 20.4]]],
  L: [[[10, 10], [34, 10], [34, 20], [20, 20], [20, 32], [10, 32]]],
  U: [[[10, 10], [40, 10], [40, 34], [31, 34], [31, 19], [19, 19], [19, 34], [10, 34]]],
  uneven: [[[10, 11], [28, 9], [33, 21], [22, 30], [9, 24]]],
  round: [circle(24, 11)],
  court: [[[10, 10], [44, 10], [44, 40], [10, 40]], [[20, 18], [20, 32], [34, 32], [34, 18]]]
}).map(([name, rings]) => [name, rings.map(ring => [...ring, ring[0]])]));

export const Types = ['Flat', 'Gabled', 'Gambrel', 'Hipped', 'Pyramidal', 'Onion', 'Dome', 'Round', 'Skillion', 'Mansard', 'QuadrupleSaltbox', 'Saltbox'];
const Ways = {
  plain: {}, along: { orientation: 'along' }, across: { orientation: 'across' }, north: { direction: 0 }, turned: { direction: 127 },
  steep: { angle: 40 }, stretched: { isStretched: true, scaleX: 1, scaleY: 1 }
};

/** `{name, rings, roof, walls}`; numbers and plain objects only. The number of the kind of roof is its place in `Types` */
export function getRoofCases() {
  return Object.entries(Outlines).flatMap(([outline, rings]) => Types.flatMap((type, i) => Object.entries(Ways).map(([way, more]) => ({
    name: `${outline} ${type} ${way}`,
    rings,
    roof: { terrainHeight: 3.5, type: i, buildingHeight: 14, minHeight: 10, height: 4, direction: null, orientation: null, angle: null, textureId: 5, color: 0x8899AA, scaleX: 4, scaleY: 4, isStretched: false, flip: false, ...more },
    walls: { terrainHeight: 3.5, minHeight: way === 'across' ? 2 : 0, height: 10, levels: 3, windowWidth: 4, color: 0xCCBBAA, textureIdWall: 1, textureIdWindow: 2, windowSeed: 1234 + i }
  }))));
}

/** The numbers of a building as they are drawn, in 12 characters */
export function hashGeometry(geometry, mask) {
  const hash = createHash('sha256');
  for (const buffer of [geometry.positionBuffer, geometry.normalBuffer, geometry.uvBuffer, geometry.textureIdBuffer, geometry.colorBuffer, geometry.idBuffer, mask?.positionBuffer]) {
    if (buffer) hash.update(new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength));
    hash.update('|');
  }
  return hash.digest('hex').slice(0, 12);
}
