// The buildings of real tiles through the public functions, as a game asks for them. What tin-apocalypse made of the same tiles, building
// by building, is in fixtures/buildings.json (docs/d3/baseline.mjs)
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hashGeometry } from './roofCases.mjs';
import { materialNumbers } from './roadTile.mjs';

const World = 40075016.68, Size = World / 65536, hash = s => createHash('sha256').update(s).digest('hex').slice(0, 12);
export const Lands = { flat: () => 0, slope: (x, z) => 20 + x * 0.04 + 3 * Math.sin(z / 60) };
export const buildingNumbers = api => Object.fromEntries(api.getBuildingMaterials().map((name, i) => [name, i]));

/** A tile with everything in the units of the tile: nodes, and the boxes and middles that come with some areas */
export async function readTown(api, x, y) {
  const data = readFileSync(new URL(`fixtures/${x}_${y}.pbf`, import.meta.url));
  const map = await api.createVectorTileReader(async () => new Uint8Array(data).buffer).getCollection({ x, y, zoom: 16 });
  const place = ({ x: px, y: py }) => ({ x: Size - (py * World - Size * y), y: px * World - Size * x });
  for (const node of [...map.nodes, ...map.polylines.flatMap(p => p.nodes), ...map.areas.flatMap(a => a.rings.flatMap(r => r.nodes))]) [node.x, node.y] = [Size - node.y, node.x];
  for (const { descriptor } of map.areas) {
    if (descriptor.ombb) { const [a, b, c, d] = descriptor.ombb.map(place); descriptor.ombb = [a, d, c, b]; }
    if (descriptor.poi) descriptor.poi = { ...place(descriptor.poi), z: descriptor.poi.z * World };
  }
  return map;
}

/** Counted as the map code does it, to the last bit. The scale is that of the north-west corner */
const getLat = y => { const n = Math.PI - 2 * Math.PI * y / 65536; return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); };
const getScale = y => 1 / Math.cos(getLat(y) * Math.PI / 180);

/** `values`: what the game hands over (buildings/tin/values.ts) */
export async function askTown(api, x, y, land, { Colors, House, HouseFloors, Signs, AlwaysBusy }) {
  const map = await readTown(api, x, y), { random } = Math, numbers = materialNumbers(api), ground = { materialNumbers: numbers };
  const scale = getScale(y), isTaiwan = api.isInTaiwan(getLat(y + 0.5), (x + 0.5) / 65536 * 360 - 180);
  // The game has something of its own in the middle of the tile
  const isTaken = (px, pz) => Math.hypot(px - Size / 2, pz - Size / 2) < 40, mean = (nodes, k) => nodes.reduce((sum, n) => sum + n[k], 0) / nodes.length;
  let drawnAreas = map.areas, lots = [];
  if (isTaiwan) {
    let areas, polylines;
    ({ areas, polylines, drawnAreas, lots } = api.planTown({ map, x, y, scale, houseSize: House, alwaysBusy: AlwaysBusy }));
    Object.assign(map, { areas, polylines });
    const surface = api.createRoadSurface({ map, scale, materialNumbers: numbers });
    map.polylines = map.polylines.filter(line => !surface.isViaduct(line));
  }
  drawnAreas = drawnAreas.filter(({ descriptor, rings: [{ nodes }] }) => !(/^building(Part)?$/.test(descriptor.type) && isTaken(mean(nodes, 'x'), mean(nodes, 'y'))));
  lots = lots.filter(({ x, z }) => !isTaken(x, z));
  let seed = 1;
  Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  try {
    const parts = [
      api.createAreas({ map, drawnAreas, scale, ground, isTaiwan, buildings: { materialNumbers: buildingNumbers(api), colors: Colors, houseWidth: House.width, signShape: Signs, smoothNormalsAngle: 30, flagBuilding: kind => kind === 'school' } }),
      api.createHouses({ map, x, y, scale, ground, size: House, floors: HouseFloors, signs: Signs.count, lots })
    ];
    for (const part of parts) {
      const asked = part.getRequestedHeightPositions();
      asked?.callback(new Float64Array(asked.positions.length / 2).map((_, i) => land(asked.positions[i * 2], asked.positions[i * 2 + 1])));
    }
    return parts.flatMap(part => part.getFeatures());
  } finally { Math.random = random; }
}

/** The same summary as docs/d3/baseline.mjs */
export function sumUp(features) {
  const extruded = features.filter(f => f.type === 'extruded'), own = features.filter(f => /^(shopSign|house)\d|^steel|^siteFence$|Crane$/.test(f.instanceType)), of = {};
  const range = b => { let [lo, hi] = [Infinity, -Infinity]; for (let i = 1; i < b.length; i += 3) { lo = Math.min(lo, b[i]); hi = Math.max(hi, b[i]); } return [lo, hi].map(v => +v.toFixed(2)); };
  for (const { instanceType } of own) { const kind = instanceType.replace(/\d+$/, ''); of[kind] = (of[kind] ?? 0) + 1; }
  return {
    buildings: extruded.length, flagged: extruded.filter(e => e.isFlagged).length, vertices: extruded.reduce((n, e) => n + e.positionBuffer.length / 3, 0),
    instances: { of, hash: hash(JSON.stringify(own)) }, rows: extruded.map(e => [e.idBuffer.join('/'), ...range(e.positionBuffer), hashGeometry(e)].join(' '))
  };
}

// `node test/buildingTile.mjs --skeletons=../tin-apocalypse` keeps what the game's skeletons are for the few hipped roofs of these tiles
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { loadSkeletonBuilder, recordSkeletons } = await import('./skeletons.mjs'), values = await import('./buildings/tin/values.ts');
  const record = recordSkeletons(await loadSkeletonBuilder(process.argv[2].slice('--skeletons='.length))), api = new Function(`${readFileSync(new URL('../dist/mapmoor.js', import.meta.url), 'utf8')}\nreturn Mapmoor;`)();
  api.setSkeletonBuilder(record.build);
  for (const at of Object.keys(JSON.parse(readFileSync(new URL('fixtures/buildings.json', import.meta.url), 'utf8')).tiles)) await askTown(api, ...at.split('_').map(Number), Lands.slope, values);
  record.write('tiles');
}
