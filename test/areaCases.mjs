// One area of every kind the map has, and houses of every make, given to the handler that builds them (VectorAreaHandler). The
// answers of tin-apocalypse are in fixtures/buildings.json under `areas` (docs/d3.md)
import { createHash } from 'node:crypto';

/** The first ring is the outer one */
const Scale = 1.1, close = ring => [...ring, ring[0]];
const Field = [close([[100, 100], [190, 104], [186, 171], [140, 166], [97, 180]]), close([[120, 120], [120, 135], [140, 135], [140, 120]])];
/** Points closer together than what `simplify` keeps apart, on a line that is not quite straight */
const Wavy = [close([...Array.from({ length: 200 }, (_, i) => [100 + i * 0.4, 100 + Math.sin(i / 9) * 1.5]), [180, 160], [100, 160]])];
const Block = [close([[200, 200], [330, 200], [330, 330], [200, 330]])];
/** The front of a house is on the road, which runs along z at x = 100 */
const House = [close([[105, 200], [118, 200], [118, 211], [105, 211]])], Hall = [close([[105, 200], [135, 200], [135, 240], [105, 240]])];
const Plain = {
  buildingLevels: 3, buildingHeight: 12, buildingMinHeight: 0, buildingRoofHeight: 0, buildingRoofType: 'flat', buildingRoofOrientation: null, buildingRoofDirection: null, buildingRoofAngle: null,
  buildingFacadeMaterial: 'plaster', buildingFacadeColor: 0xffffff, buildingRoofMaterial: 'default', buildingRoofColor: 0xffffff, buildingWindows: true, buildingFoundation: true
};
/** Materials given to single objects, as the config of a game does */
export const Choices = { 'way/901': 'cobblestone', 'relation/902': 'grass', 'way/903': 'soil' };

/** `{name, id, kind, descriptor, rings}`; kind 2 is a way and 3 a relation */
export function getAreaCases() {
  const cases = [], add = (name, descriptor, rings = Field, id = 7, kind = 2) => cases.push({ name, id, kind, descriptor, rings });
  for (const type of ['water', 'manicuredGrass', 'garden', 'grass', 'rock', 'sand', 'asphalt', 'roadwayArea', 'pavement', 'quay', 'helipad', 'shrubbery', 'buildingConstruction']) add(type, { type });
  add('grass with a wavy edge', { type: 'grass' }, Wavy);
  for (const pitchType of ['football', 'basketball', 'tennis', 'generic']) add(`pitch ${pitchType}`, { type: 'pitch', pitchType });
  for (const intersectionMaterial of ['asphalt', 'concrete', 'cobblestone']) add(`junction ${intersectionMaterial}`, { type: 'roadwayIntersection', intersectionMaterial });
  for (const treeType of ['fir', 'genericBroadleaved']) add(`forest ${treeType}`, { type: 'forest', treeType });
  for (let id = 1; id <= 12; id++) add(`farmland ${id}`, { type: 'farmland' }, Field, id);
  for (const surface of ['paving_stones', 'concrete', 'asphalt', 'gravel']) for (const type of ['pavement', 'asphalt', 'quay', 'grass']) add(`${type} of ${surface}`, { type, surface });
  for (const type of ['pavement', 'grass', 'water']) { add(`${type}, cobblestone by its id`, { type }, Field, 901); add(`${type}, grass by its id`, { type }, Field, 902, 3); add(`${type}, soil by its id`, { type }, Field, 903); }
  add('building site', { type: 'construction' }, Block); add('building site of one storey', { type: 'construction', buildingLevels: 1 }, Block, 8); add('small site', { type: 'construction' }); add('site of a house', { type: 'construction' }, House);
  const build = (name, more, rings = House, id = 7) => add(name, { type: 'building', ...Plain, ...more }, rings, id);
  for (const buildingRoofMaterial of ['default', 'tiles', 'metal', 'concrete', 'thatch', 'eternit', 'grass', 'glass', 'tar']) build(`roof of ${buildingRoofMaterial}`, { buildingRoofMaterial, buildingRoofType: 'skillion', buildingRoofHeight: 2 });
  for (const buildingFacadeMaterial of ['plaster', 'brick', 'wood', 'glass', 'cementBlock', 'tile', 'pebble', 'stone']) build(`walls of ${buildingFacadeMaterial}`, { buildingFacadeMaterial, buildingFacadeColor: 0xaabbcc });
  for (let id = 1; id <= 12; id++) build(`house ${id}`, { buildingKind: id % 2 ? 'yes' : 'house' }, House, id);
  for (const buildingLevels of [1, 2, 5, 8, 14]) build(`${buildingLevels} floors`, { buildingLevels, buildingHeight: buildingLevels * 4, buildingKind: 'apartments' }, Hall);
  for (const buildingKind of ['temple', 'school', 'industrial', 'warehouse', 'retail']) build(buildingKind, { buildingKind }, Hall);
  build('canopy', { buildingKind: 'roof', buildingRoofOnly: true, buildingLevels: 1, buildingHeight: 5, buildingMinHeight: 4.5, buildingWindows: false }, Hall);
  build('high canopy', { buildingKind: 'roof', buildingRoofOnly: true, buildingLevels: 1, buildingHeight: 40, buildingMinHeight: 39, buildingWindows: false }, Hall);
  build('on its lowest corner', { buildingFoundation: false }); build('no windows', { buildingWindows: false }); build('with a name', { label: 'A' }); build('with a court', {}, [Block[0], close([[240, 240], [240, 280], [280, 280], [280, 240]])]);
  build('farmhouse around a yard', {}, [close([[105, 200], [109, 200], [109, 207], [118, 207], [118, 200], [122, 200], [122, 212], [105, 212]])]);
  add('part of a building', { type: 'buildingPart', ...Plain, buildingMinHeight: 6 }, House);
  return cases;
}

const digest = value => createHash('sha256').update(JSON.stringify(value, (_, v) => ArrayBuffer.isView(v) ? [v.constructor.name, createHash('sha256').update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).digest('hex')] : Object.is(v, -0) ? '-0' : v)).digest('hex').slice(0, 12);

/** What `make(feature)`, a handler, builds of each: how many pieces, and a hash of all of them. In Taiwan and elsewhere, on a slope */
export function askAreas(make) {
  const answers = {}, { random } = Math;
  for (const { name, id, kind, descriptor, rings } of getAreaCases()) for (const place of ['Taiwan', 'elsewhere']) {
    let seed = 1;
    Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const node = ([x, y]) => ({ type: 'node', x, y, rotation: 0, descriptor: null, osmReference: null });
    const handler = make({ type: 'area', osmReference: { type: kind, id }, descriptor: { ...descriptor }, rings: rings.map((ring, i) => ({ type: i === 0 ? 1 : 0, nodes: ring.map(node) })) });
    const road = [[100, 0], [100, 600]], lane = [[90, 190], [140, 190]];
    handler.setMercatorScale(Scale);
    if (place === 'Taiwan') handler.applyTaiwanStyle(null);
    if (descriptor.type === 'building') handler.addShopFront([road, lane], [{ points: road, halfWidth: 2.5 }]);
    handler.keepClearOfHouses((x, y) => Math.hypot(x - 170, y - 150) < 8);
    if (place === 'Taiwan') handler.planConstruction([House[0]], [{ points: road, halfWidth: 3 }]);
    const asked = handler.getRequestedHeightPositions();
    asked?.callback(new Float64Array(asked.positions.length / 2).map((_, i) => 20 + asked.positions[i * 2] * 0.12 + 2 * Math.sin(asked.positions[i * 2 + 1] / 30)));
    const made = handler.getFeatures();
    answers[`${name}, ${place}`] = `${made.length} ${digest(made)}`;
  }
  Math.random = random;
  return answers;
}
