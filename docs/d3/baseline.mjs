// What tin-apocalypse makes of the buildings of a few fixed tiles, and of every kind of roof. Run from this repo, with
// `npm ci` done in both:
//   node docs/d3/baseline.mjs ../tin-apocalypse           compares with test/fixtures/buildings.json, exit 1 on any difference
//   node docs/d3/baseline.mjs ../tin-apocalypse --write   writes that file
//   node docs/d3/baseline.mjs ../tin-apocalypse --time    how long the tiles take
//   node docs/d3/baseline.mjs ../tin-apocalypse --all     one hash per tile of all that comes out, streets too: run it with and without --here
// With --here what has moved is that of src/ in place of Tin's own (docs/d3/shim, docs/d1/shim, test/buildings/tin); the rest stays Tin's
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getAddedCases, getFenceCases, getRoofCases, hashFence, hashGeometry, Types } from '../../test/roofCases.mjs';
import { askAreas, Choices } from '../../test/areaCases.mjs';
import { loadSkeletonBuilder, recordSkeletons } from '../../test/skeletons.mjs';

const root = path.resolve(import.meta.dirname, '../..'), args = process.argv.slice(2);
const isHere = args.includes('--here');
const tin = path.resolve(args.find(a => !a.startsWith('--')) ?? '../tin-apocalypse');
const File = path.join(root, 'test/fixtures/buildings.json');
const Tiles = { '中壢': [54821, 28082], '蘆洲': [54882, 28049], '台北市區': [54894, 28055], '斗六': [54735, 28238], '富士河口湖（台灣以外）': [58029, 25847] };

/** Moved: the files of these names in Tin have to stay out of the bundle of --here. Those of `tin/` hand over the values of the game */
const Moved = {
  builders: { from: 'src/tile3d/builders', names: ['Tile3DMultipolygon', 'Tile3DRing', 'FenceBuilder'] },
  shim: { from: 'docs/d3/shim', names: ['Tile3DExtrudedGeometryBuilder', 'VectorAreaHandler'] },
  streets: { from: 'docs/d1/shim', names: ['TaiwanTownHandler'] },
  taiwan: { from: 'src/tile3d/taiwan', names: ['separate', 'rowHouses', 'roofPosts', 'constructionSite', 'sanheyuan'] },
  tin: { from: 'test/buildings/tin', names: ['buildingStyle', 'temple', 'arcade', 'shopFront', 'mappedHouses', 'streetRows'] }
};
const places = new Map(Object.values(Moved).flatMap(({ from, names }) => names.map(name => [name, path.join(root, from, name + '.ts')])));

const T = '~/lib/tile-processing/tile3d', out = path.join(mkdtempSync(path.join(tmpdir(), 'd3-')), 'tin.cjs');
const { metafile } = await build({
  metafile: true,
  stdin: { contents: `
    export {default as Provider} from '${T}/providers/Tile3DFromVectorProvider';
    export {default as Builder} from '${T}/builders/Tile3DExtrudedGeometryBuilder';
    export {default as Multipolygon} from '${T}/builders/Tile3DMultipolygon';
    export {default as Ring, Tile3DRingType as RingType} from '${T}/builders/Tile3DRing';
    export {default as Vec2} from '~/lib/math/Vec2';
    export {default as AreaHandler} from '${T}/handlers/VectorAreaHandler';
    export {setGroundChoices} from '${T}/groundMaterials';
    export {default as FenceBuilder} from '${T}/builders/FenceBuilder';
    export {setMapmoor} from '~/lib/mapmoor';
    export {setSkeletons} from '${T}/builders/straightSkeleton';
    ${isHere ? `export {setSkeletonBuilder} from ${JSON.stringify(path.join(root, 'src/tile3d/builders/skeleton.ts'))};
    export {default as Own} from ${JSON.stringify(path.join(root, 'src/tile3d/builders/Tile3DExtrudedGeometryBuilder.ts'))};` : ''}`, resolveDir: tin, loader: 'ts' },
  bundle: true, format: 'cjs', platform: 'node', outfile: out, alias: { '~': path.join(tin, 'src') },
  tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } }, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'error',
  // the game calls this one as a namespace, which only its own bundler lets through
  plugins: [...isHere ? [{ name: 'here', setup: ({ onResolve }) => onResolve({ filter: /\/tile3d\/(builders|handlers|taiwan)\/\w+$/ }, ({ path: file }) => {
    const place = places.get(path.basename(file));
    return place && { path: place };
  }) }] : [], { name: 'simplify', setup: ({ onLoad }) => onLoad({ filter: /VectorAreaHandler\.ts$/ }, ({ path: file }) => ({ loader: 'ts', contents: readFileSync(file, 'utf8').replace('* as Simplify', 'Simplify') })) },
  // whatever is handed over below, so that what is asked can be kept
  { name: 'skeletons', setup: ({ onLoad }) => onLoad({ filter: /builders\/straightSkeleton\.ts$/ }, () => ({ contents: 'export let buildSkeleton = null; export const setSkeletons = own => { buildSkeleton = own; };' })) }]
});
if (isHere) {
  const left = Object.keys(metafile.inputs).filter(file => path.resolve(file).startsWith(path.join(tin, 'src')) && [...places.keys(), 'factory', 'school', 'WallsBuilder'].includes(path.basename(file, '.ts')));
  if (left.length) throw new Error(`Still from Tin: ${left.join(', ')}`);
}
const buildSkeleton = await loadSkeletonBuilder(tin), made = { exports: {} };
new Function('exports', 'module', 'require', readFileSync(out, 'utf8'))(made.exports, made, createRequire(import.meta.url));
const game = made.exports;
const Mapmoor = new Function(`${readFileSync(path.join(root, 'dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();

game.setMapmoor(Mapmoor);
const setSkeletons = own => { game.setSkeletons(own); if (isHere) game.setSkeletonBuilder(own); };
setSkeletons(buildSkeleton);
const seeded = () => { let s = 1; Math.random = () => (s = s * 16807 % 2147483647) / 2147483647; };
const hash = s => createHash('sha256').update(s).digest('hex').slice(0, 12);

// What the builder is asked for: the game's own, or the one of src/ that the area handler makes there
const asked = [];
let current = null;
for (const name of ['addRoof', 'addWalls', 'addPanel', 'addTempleFront', 'addSchoolCorridors', 'getGeometry']) {
  const watched = (game.Own ?? game.Builder).prototype, own = watched[name];
  watched[name] = function (params) {
    if (current?.builder !== this) current = { builder: this, roofs: [], calls: {} };
    current.calls[name] = (current.calls[name] ?? 0) + 1;
    if (name === 'addRoof') current.roofs.push(Types[params.type]);
    const result = own.call(this, params);
    if (name === 'getGeometry') { asked.push({ geometry: result, ...current }); current = null; }
    return result;
  };
}

/** Land that is level, or a slope with waves: walls go down to it and arcades and shutters follow it */
const Lands = { flat: () => 0, slope: (x, z) => 20 + x * 0.04 + 3 * Math.sin(z / 60) };
const tileOf = ([x, y]) => new Uint8Array(readFileSync(path.join(root, `test/fixtures/${x}_${y}.pbf`)));
function getProvider([x, y], getHeight) {
  const provider = new game.Provider({
    overpassEndpoint: '',
    smoothNormalsAngle: 30,
    heightPromise: async p => new Float64Array(p.length / 2).map((_, i) => getHeight(p[i * 2], p[i * 2 + 1])),
    // stand-ins for what a game hangs on the map: a place of its own at the middle of the tile, and a mark on schools
    hooks: { flagBuilding: kind => kind === 'school', isTaken: getTaken(x, y) }
  });
  const reader = Mapmoor.createVectorTileReader(async (tx, ty) => tx === x && ty === y ? tileOf([x, y]).buffer : null);
  // the tiles around are not here: the river goes by its own tile
  provider.vectorProvider = { getCollection: at => reader.getCollection(at), getFeaturesOfTypes: (...at) => reader.getFeaturesOfTypes(...at) };
  return provider;
}
function getTaken(x, y) {
  const size = 40075016.68 / 65536, half = 40075016.68 / 2;
  const north = half - (y + 0.5) * size, east = (x + 0.5) * size - half;
  return (n, e) => Math.hypot(n - north, e - east) < 40;
}

const range = b => { let [lo, hi] = [Infinity, -Infinity]; for (let i = 1; i < b.length; i += 3) { lo = Math.min(lo, b[i]); hi = Math.max(hi, b[i]); } return [lo, hi].map(v => +v.toFixed(2)); };
const count = list => Object.fromEntries(Object.entries(list.reduce((sum, k) => ({ ...sum, [k]: (sum[k] ?? 0) + 1 }), {})).sort(([a], [b]) => a < b ? -1 : 1));
/** Shops, signs, houses made of parts and building sites; what stands in the streets belongs to #5 */
const isOfBuildings = ({ instanceType: type }) => /^(shopSign|house)\d|^steel|^siteFence$|Crane$/.test(type);

async function readTile(at, getHeight) {
  seeded();
  asked.length = 0;
  const { extruded, instances, terrainMask } = await getProvider(at, getHeight).getCollection({ x: at[0], y: at[1], zoom: 16 });
  const calls = new Map(asked.map(a => [a.geometry, a]));
  const own = instances.filter(isOfBuildings);
  const rows = extruded.map(e => [e.idBuffer.join('/'), ...range(e.positionBuffer), calls.get(e)?.roofs.join('+') ?? '?', hashGeometry(e)].join(' '));
  const sum = name => asked.filter(a => a.calls[name]).length;
  return {
    buildings: extruded.length, flagged: extruded.filter(e => e.isFlagged).length, vertices: extruded.reduce((n, e) => n + e.positionBuffer.length / 3, 0),
    roofs: asked.length ? count(asked.flatMap(a => a.roofs)) : null,
    fronts: asked.length ? { withPanels: sum('addPanel'), temple: sum('addTempleFront'), school: sum('addSchoolCorridors') } : null,
    instances: { of: count(own.map(i => i.instanceType.replace(/\d+$/, ''))), hash: hash(JSON.stringify(own)) },
    ground: hash(Buffer.concat(terrainMask.map(m => Buffer.from(m.positionBuffer.buffer)))), rows
  };
}

const errors = new Map(), realError = console.error;
console.error = (...a) => errors.set(String(a[0]).trim(), (errors.get(String(a[0]).trim()) ?? 0) + 1);
const own = { log: console.log };

if (args.includes('--time')) {
  for (const [name, at] of Object.entries(Tiles)) {
    const times = [];
    for (let i = 0; i < 14; i++) { seeded(); const provider = getProvider(at, Lands.slope), t = performance.now(); await provider.getCollection({ x: at[0], y: at[1], zoom: 16 }); if (i >= 5) times.push(performance.now() - t); }
    times.sort((a, b) => a - b);
    own.log(`${name} ${at.join('/')}: 中位數 ${times[4].toFixed(1)} ms，最快 ${times[0].toFixed(1)} ms`);
  }
  process.exit(0);
}

if (args.includes('--all')) {
  const plain = v => ArrayBuffer.isView(v) ? hash(Buffer.from(v.buffer, v.byteOffset, v.byteLength)) : v && typeof v === 'object' ? Array.isArray(v) ? v.map(plain) : Object.fromEntries(Object.entries(v).map(([k, one]) => [k, plain(one)])) : v;
  for (const [name, at] of Object.entries(Tiles)) {
    seeded();
    const all = await getProvider(at, Lands.slope).getCollection({ x: at[0], y: at[1], zoom: 16 });
    own.log(at.join('_'), name, Object.entries(all).filter(([, v]) => v && typeof v === 'object').map(([k, v]) => `${k} ${v.length ?? ''} ${hash(JSON.stringify(plain(v)) ?? '')}`).join('，'));
  }
  process.exit(0);
}

const found = { tin: execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], { cwd: tin, encoding: 'utf8' }).trim(), node: process.version, tiles: {}, roofs: {}, added: {}, areas: {} };
for (const [name, at] of Object.entries(Tiles)) {
  const slope = await readTile(at, Lands.slope), { rows, ...flat } = await readTile(at, Lands.flat);
  found.tiles[at.join('_')] = { name, slope, flat: { ...flat, rows: hash(rows.join('\n')) } };
}
const record = recordSkeletons(buildSkeleton);
setSkeletons(record.build);
const getBuilder = rings => {
  const shape = new game.Multipolygon();
  rings.forEach((ring, i) => shape.addRing(new game.Ring(i ? game.RingType.Inner : game.RingType.Outer, ring.map(([x, y]) => new game.Vec2(x, y)))));
  return new game.Builder({ type: 1, id: 42 }, shape, 30);
};
for (const { name, rings, roof, walls } of getRoofCases()) {
  const builder = getBuilder(rings);
  const { skirt, facadeHeightOverride } = builder.addRoof({ ...roof });
  builder.addWalls({ ...walls, height: facadeHeightOverride ?? walls.height, skirt });
  found.roofs[name] = hashGeometry(builder.getGeometry(), builder.getTerrainMaskGeometry());
}
for (const { name, rings, method, params } of getAddedCases()) {
  const builder = getBuilder(rings);
  builder[method](structuredClone(params));
  found.added[name] = hashGeometry(builder.getGeometry());
}
for (const { name, vertices, params } of getFenceCases()) found.added[name] = hashFence(game.FenceBuilder.build({ vertices: vertices.map(([x, y]) => new game.Vec2(x, y)), ...params }));
game.setGroundChoices(Choices);
found.areas = askAreas(area => new game.AreaHandler(area, 30, kind => kind === 'school'));
console.error = realError;

for (const [at, { name, slope: { rows, ...slope } }] of Object.entries(found.tiles)) own.log(at, name, JSON.stringify(slope));
own.log(`屋頂 ${Object.keys(found.roofs).length} 種，${new Set(Object.values(found.roofs)).size} 個不同結果；程式報錯：${JSON.stringify(Object.fromEntries(errors))}`);

if (args.includes('--write')) {
  if (isHere) throw new Error('What Tin makes is the baseline, not what this repo makes');
  writeFileSync(File, JSON.stringify(found, null, 1) + '\n');
  record.write('roofs');
} else {
  const kept = JSON.parse(readFileSync(File, 'utf8')), bad = [];
  const compare = (a, b, at) => {
    // null: no longer to be seen from outside. The hashes of the geometry say more
    if (b === null || typeof a === 'string' && typeof b === 'string' && a.replace(/ \S+ (\w+)$/, ' ? $1') === b) return;
    if (a && b && typeof a === 'object' && typeof b === 'object') for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) compare(a[k], b[k], `${at}.${k}`);
    else if (a !== b) bad.push(`${at}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
  };
  compare(kept.tiles, found.tiles, 'tiles');
  compare(kept.roofs, found.roofs, 'roofs');
  compare(kept.added, found.added, 'added');
  compare(kept.areas, found.areas, 'areas');
  own.log(bad.length ? `跟基準（${kept.tin}）不同 ${bad.length} 處：\n${bad.slice(0, 30).join('\n')}` : `跟基準（${kept.tin}）全部相同`);
  process.exit(bad.length ? 1 : 0);
}
