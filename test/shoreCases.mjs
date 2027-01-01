// The shore of a tile from its map to its buffers, for the test (built code) and for docs/d2/shore.mjs, which asks Tin's own code for the answers.
// `api` has the names of src/shore.d.ts, src/earthworks.d.ts and src/roads.d.ts
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Rules } from './shore/armourRules.ts';

export const Numbers = { water: 0, shore: 255, concrete: 39 };
const Size = 40075016.68 / 65536, scale = 1.1;
const node = (x, y) => ({ type: 'node', osmReference: null, descriptor: null, x, y, rotation: 0 });
const area = (descriptor, ...rings) => ({ type: 'area', osmReference: null, descriptor, rings: rings.map((points, i) => ({ type: i ? 0 : 1, nodes: [...points, points[0]].map(p => node(...p)) })) });
const line = (descriptor, ...points) => ({ type: 'polyline', osmReference: null, descriptor, nodes: points.map(p => node(...p)) });
const box = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

/** A sea in the south with a harbour, a pier, a bridge, two breakwaters, an island with a pond, a river, a brook, a ditch and a pond; and breakwaters and a groyne with no wall */
const harbour = () => ({
  areas: [
    area({ type: 'water' }, [[0, 0], [250, 0], [250, 200], [370, 200], [370, 330], [250, 330], [235, 420], [260, 500], [245, Size], [0, Size]], box(60, 480, 130, 560)),
    area({ type: 'water' }, box(80, 500, 100, 530)), area({ type: 'water' }, [[250, 80], [420, 95], [Size, 60], [Size, 85], [425, 122], [250, 105]]), area({ type: 'water' }, box(480, 400, 520, 450)),
    area({ type: 'harbour', harbourKind: 'basin' }, box(190, 200, 370, 330)), area({ type: 'harbour', harbourKind: 'land', harbourType: 'port', surface: 'asphalt' }, box(370, 200, 430, 330)),
    area({ type: 'harbour', harbourKind: 'land', harbourType: 'breakwater' }, box(150, 180, 250, 192)), area({ type: 'harbour', harbourKind: 'land', harbourType: 'breakwater', surface: 'concrete' }, box(150, 338, 250, 346)),
    area({ type: 'pavement' }, box(290, 195, 300, 260)), area({ type: 'building' }, box(440, 90, 460, 130)), area({ type: 'grass' }, box(380, 340, 420, 380))
  ],
  polylines: [
    line({ type: 'path', pathType: 'roadway', roadClass: 'service', width: 5 }, [378, 190], [380, 340]), line({ type: 'path', pathType: 'roadway', roadClass: 'primary', width: 12 }, [330, 0], [345, 150], [335, 380], [335, Size]),
    line({ type: 'path', pathType: 'footway' }, [255, 336], [325, 336], [330, 420]), line({ type: 'waterway', width: 14 }, [Size, 72], [420, 108], [250, 92]), line({ type: 'waterway', width: 2 }, [600, 300], [500, 280], [450, 120]),
    // drawn uphill
    line({ type: 'waterway', width: 6 }, [300, 560], [450, 575], [600, 560]),
    line({ type: 'waterway', width: 1.2, judged: { rule: 'waterway', type: 'ditch', confidence: 1 } }, [560, 300], [470, 330], [440, 390], [380, 400])
  ],
  seaBarriers: [
    line({ type: 'seaBarrier', barrierKind: 'breakwater', width: 9 }, [252, 440], [120, 430], [90, 380]), line({ type: 'seaBarrier', barrierKind: 'groyne' }, [262, 510], [190, 520]),
    area({ type: 'seaBarrier', barrierKind: 'breakwater' }, box(20, 100, 32, 170)), line({ type: 'seaBarrier', barrierKind: 'seawall' }, [250, 120], [250, 170])
  ]
});
const land = x => Math.max(0, x - 180) * 0.025, getHeights = async p => Float64Array.from({ length: p.length / 2 }, (_, i) => land(p[i * 2]) * 2 + Math.max(0, Math.sin(p[i * 2 + 1] / 40)));

export async function read(api, x, y) {
  const data = readFileSync(new URL(`fixtures/shore/${x}_${y}.pbf`, import.meta.url));
  const map = await api.createVectorTileReader(async (a, b) => a === x && b === y ? new Uint8Array(data).buffer : null).getCollection({ x, y, zoom: 16 });
  // as a game turns it: x to the north
  const turn = n => { [n.x, n.y] = [Size - n.y, n.x]; };
  [...map.polylines, ...map.areas, ...map.seaBarriers ?? []].forEach(f => (f.nodes ?? f.rings.flatMap(r => r.nodes)).forEach(turn));
  return map;
}
export const Places = {
  'made up': harbour, 'Kaohsiung harbour 54664/28539': api => read(api, 54664, 28539), 'Nanliao on Green Island 54881/28531': api => read(api, 54881, 28531),
  'mouth of the Tamsui 54871/28030': api => read(api, 54871, 28030), 'the Tamsui at Luzhou 54886/28054': api => read(api, 54886, 28054),
  'outer breakwater of Anping 54639/28467': api => read(api, 54639, 28467), 'breakwater drawn as a line at Wushi 54949/28092': api => read(api, 54949, 28092)
};

const digest = value => {
  const hash = createHash('sha256');
  (function walk(v) {
    if (ArrayBuffer.isView(v)) { hash.update(`${v.constructor.name}${v.length}`); hash.update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); }
    else if (v && typeof v === 'object') { for (const k of Object.keys(v).sort()) if (v[k] !== undefined) { hash.update(`${k}:`); walk(v[k]); } hash.update('}'); }
    else hash.update(`${typeof v}${Object.is(v, -0) ? '-0' : v};`);
  })(value);
  return hash.digest('hex').slice(0, 16);
};

/** What each step says of a place, as hashes, and how much there is of it */
export async function run(api, place) {
  const map = await Places[place](api), out = {}, say = (name, value, count = value?.length ?? 0) => { out[name] = `${count} ${digest(value)}`; };
  const own = api.getShoreOnTile(map), far = api.moveShore(own, -Size, 0), isDitch = l => l.descriptor.judged?.type === 'ditch', polylines = map.polylines.filter(l => !isDitch(l));
  // the walls against the sea came later (#119): test/seaWalls.test.ts
  const plain = ({ seaWalls: _, ...shore }) => shore;
  say('shore', [plain(own), plain(far)], own.water.length);
  say('names of barriers', api.getBarrierTypes());
  const areas = api.layQuays({ map, scale });
  say('quays', areas.map(a => [a.descriptor.type, a.descriptor.surface, a.descriptor.quayEdge, a.rings.map(r => [r.type, r.nodes.map(n => [n.x, n.y])])]));
  const getNatural = x => land(x) * scale, coast = api.createTileCoast({ map: { areas, polylines }, own, around: [far], getNatural, scale });
  const points = Array.from({ length: 1600 }, (_, i) => [(i % 40 + 0.5) * Size / 40, (Math.floor(i / 40) + 0.5) * Size / 40]);
  say('coast', coast && points.map(([x, z]) => [coast.getSea(x, z), coast.getHeight(x, z), coast.isAtWall(x, z), coast.isBelowWall(x, z)]));
  const water = {
    lines: polylines.filter(p => p.descriptor.type === 'waterway').map(({ nodes, descriptor }, i) => ({ id: `${i}`, points: nodes.map(n => [n.x, n.y]), halfWidth: descriptor.width / 2 * scale })),
    areas: areas.filter(a => a.descriptor.type === 'water').map(({ rings }) => rings.map(({ nodes }) => nodes.map(n => [n.x, n.y])))
  };
  const flow = await api.createWaterFlow({ own: water, loadAround: async () => [], getHeights, scale });
  say('flow', flow && points.map(p => flow.getAt(...p)));
  const roads = polylines.filter(p => p.descriptor.pathType === 'roadway').map(({ nodes, descriptor }) => ({ points: nodes.map(n => [n.x, n.y]), halfWidth: (descriptor.width || 6) / 2 * scale }));
  const getHeight = coast ? (x, z) => coast.getHeight(x, z) : getNatural;
  const earthworks = api.createEarthworks({ strips: api.getRoadStrips(roads, Size, getHeight, coast), getNatural, coast });
  const settings = { scale, materialNumbers: Numbers }, laid = { areas, polylines };
  const projected = api.useEarthworks(earthworks, () => api.createShoreGround({ map: laid, flow, ...settings }).getFeatures());
  say('ground', projected, projected.reduce((n, g) => n + g.textureIdBuffer.length, 0));
  say('still ground', api.createShoreGround({ map: laid, ...settings }).getFeatures());
  const ditches = api.useEarthworks(earthworks, () => api.createDitches({ lines: map.polylines.filter(isDitch), flow, ...settings }).getFeatures());
  say('ditches', [ditches, projected.map(ground => api.isDitchGround({ ground, materialNumbers: Numbers })), ditches.map(ground => api.isDitchGround({ ground, materialNumbers: Numbers }))], ditches.length);
  if (coast) {
    const walls = api.getQuayWalls({ coast, roads: roads.map(r => r.points), ...settings });
    say('walls', walls, walls?.textureIdBuffer.length);
    say('fittings', await api.getQuayFittings({ coast, getHeights, isClear: ([, z]) => z < 320, scale }));
    api.levelSea({ projected, coast, materialNumbers: Numbers });
    say('level sea', projected);
  }
  const wet = api.getWaterMap({ projected: [...projected, ...ditches], isBelowWall: coast && ((x, z) => coast.isBelowWall(x, z)), materialNumbers: Numbers });
  say('water', wet);
  const shores = [own, far], toShape = outline => outline.map(({ points: p }) => p), mounds = shores.flatMap(s => s.barriers ?? []).map(({ kind, width, line: l, outline }) =>
    ({ ...(outline ? { shape: toShape(outline) } : { line: l, halfWidth: (width ?? (kind === 'groyne' ? 5 : 8)) / 2 * scale }), bothSides: kind === 'groyne' }));
  const heap = coast ? api.stackArmour({
    breakwaters: shores.flatMap(s => s.breakwaters).map(toShape), mounds, basins: shores.flatMap(s => s.basins).map(toShape), isWater: (x, z) => coast.isWater(x, z),
    isClear: (x, z) => z < 480 || z > 484, from: [0, 0], to: [Size, Size], origin: [-7 * Size, 3 * Size], unit: scale, grid: 2.3 * 1.09
  }, Rules) : [];
  say('armour', heap);
  const stamped = wet?.slice() ?? null, marked = api.stampArmour(stamped, heap.map(({ kind, x, z, scale: s }) => ({ x, z, radius: (kind === 'rock' ? 3.24 : 0.71) * s * scale })), Size);
  say('water under armour', [stamped, marked], marked);
  if (coast) {
    // the open sea is an area of the map and none of the shore
    if (wet) say('where water is', points.map(([x, z]) => [api.readWaterMap(wet, x, z), api.readWallWater(wet, x, z)]));
    api.extendSeaToWalls({ projected, coast, materialNumbers: Numbers });
    say('sea behind walls', projected);
  }
  return out;
}
