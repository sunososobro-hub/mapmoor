// The shared geometry code, run on made-up numbers and on real map tiles. The same recipe goes through the code of
// tin-apocalypse (docs/d1/compare.mjs) and through src/ (geometry.test.ts): the answers have to be equal to the last digit.
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

/** Modules, by the name they have in the recipe */
export const Modules = {
	Vec2: 'math/Vec2', Vec3: 'math/Vec3', AABB2D: 'math/AABB2D', AABB3D: 'math/AABB3D', MathUtils: 'math/MathUtils', SeededRandom: 'math/SeededRandom',
	OMBB: 'math/OMBB', Ring: 'tile3d/builders/Tile3DRing', Multipolygon: 'tile3d/builders/Tile3DMultipolygon', builderUtils: 'tile3d/builders/utils',
	utils: 'tile3d/utils', tileGrid: 'tile3d/tileGrid', typedArrays: 'tile3d/typedArrays', projected: 'tile3d/features/Tile3DProjectedGeometry',
	Grid: 'tile3d/taiwan/Grid', geometry: 'tile3d/taiwan/geometry', polygons: 'tile3d/taiwan/polygons', region: 'tile3d/taiwan/region', earthGrid: 'earthworks/grid',
	RoadGraph: 'road-graph/RoadGraph', Earthworks: 'earthworks/Earthworks', roadStrips: 'earthworks/roadStrips', cutter: 'earthworks/earthworksCutter',
	RoadBuilder: 'tile3d/builders/RoadBuilder', SurfaceBuilder: 'tile3d/builders/SurfaceBuilder', FenceBuilder: 'tile3d/builders/FenceBuilder', arrays: 'tile3d/arrays',
	...Object.fromEntries(['roadNetwork', 'roadShape', 'kerbs', 'redLines', 'dividers', 'gutters', 'sidewalks', 'forecourts', 'bayPad', 'roadSpace', 'keepOffRoads', 'trafficLights',
		'roadside', 'streetTrees', 'pots', 'weeds', 'harbourScooters', 'banks', 'orchard'].map(name => [name, `tile3d/taiwan/${name}`])),
	ProjectedBuilder: 'tile3d/builders/Tile3DProjectedGeometryBuilder', PolylineHandler: 'tile3d/handlers/VectorPolylineHandler', BankHandler: 'tile3d/handlers/BankHandler', NodeHandler: 'tile3d/handlers/VectorNodeHandler', PowerlineHandler: 'tile3d/handlers/PowerlineHandler', RoadSurface: 'tile3d/taiwan/RoadSurfaceHandler'
};
/** What has another name here than in Tin */
const OnlyHere = {skeleton: 'tile3d/builders/skeleton', ground: 'tile3d/groundMaterials', Streets: 'tile3d/taiwan/StreetHandler'};

/** Bundles the modules and runs them; `where` turns a name above into what is imported, `skeletons` is the package of that name */
export async function load(where, options = {}, modules = Modules, skeletons = null) {
	const contents = Object.entries(modules).map(([name, path]) => `export * as ${name} from ${JSON.stringify(where(path))};`).join('\n');
	const {outputFiles} = await build({stdin: {contents, resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'ts'}, bundle: true, external: ['straight-skeleton'], write: false, format: 'iife', globalName: 'All', target: 'es2020', logLevel: 'error', ...options});
	return new Function('require', `${outputFiles[0].text}\nreturn All;`)(() => skeletons);
}
/** `buildSkeleton`: what a game hands over, see skeletons.mjs */
export async function loadHere(buildSkeleton) {
	const all = await load(path => `./src/${path}.${path === 'math/OMBB' ? 'js' : 'ts'}`, {}, {...Modules, ...OnlyHere});
	all.skeleton.setSkeletonBuilder(buildSkeleton);
	return all;
}

/** Whole numbers of doubles, so that nothing is rounded; -0 and 0 are told apart */
const digest = value => createHash('sha256').update(JSON.stringify(value, (_, v) =>
	typeof v === 'number' && (!Number.isFinite(v) || Object.is(v, -0)) ? (Object.is(v, -0) ? '-0' : String(v)) :
		v instanceof Set ? [...v] : ArrayBuffer.isView(v) ? [v.constructor.name, ...v] : v)).digest('hex').slice(0, 16);

const lehmer = seed => () => (seed = seed * 16807 % 2147483647) / 2147483647;

function withRandom(run) {
	const real = Math.random;
	Math.random = lehmer(1);
	try { return run(); } finally { Math.random = real; }
}

/** Answers on made-up numbers, by name */
export function askMath(all) {
	const Vec2 = all.Vec2.default, Vec3 = all.Vec3.default, U = all.MathUtils.default, A2 = all.AABB2D.default, A3 = all.AABB3D.default;
	const out = {}, next = lehmer(7), n = () => (next() - 0.5) * 200, times = f => Array.from({length: 200}, f);
	const v2 = () => new Vec2(n(), n()), v3 = () => new Vec3(n(), n(), n()), pair = () => [n(), n()], tri = () => [pair(), pair(), pair()];
	const poly = () => { const c = v2(); return Array.from({length: 7}, (_, i) => new Vec2(c.x + Math.cos(i) * (20 + n() / 10), c.y + Math.sin(i) * (20 + n() / 10))); };
	const ask = (name, f) => { out[name] = digest(times(f)); };

	ask('Vec2', () => { const [a, b, t] = [v2(), v2(), next()]; return [Vec2.add(a, b), Vec2.sub(a, b), Vec2.multiplyScalar(a, t), Vec2.normalize(a), Vec2.getLength(a), Vec2.dot(a, b), Vec2.dot(Vec2.normalize(a), Vec2.normalize(b)), Vec2.distance(a, b), Vec2.angleClockwise(a, b), a.getAngle(), Vec2.rotate(a, t), Vec2.rotateLeft(a), Vec2.rotateRight(a), Vec2.lerp(a, b, t), Vec2.clone(a), Vec2.toArray(a), a.equals(b), a.equals(Vec2.clone(a))]; });
	ask('Vec3', () => { const [a, b, t] = [v3(), v3(), next()]; return [Vec3.add(a, b), Vec3.sub(a, b), Vec3.multiplyScalar(a, t), Vec3.multiplyPerComponent(a, b), Vec3.normalize(a), Vec3.getLength(a), Vec3.cross(a, b), Vec3.dot(a, b), Vec3.distance(a, b), Vec3.lerp(a, b, t), Vec3.rotateAroundAxis(a, Vec3.normalize(b), t), Vec3.toArray(a), a.equals(b), Vec3.clone(a).normalize(), a.xz]; });
	ask('AABB2D', () => { const a = new A2(), b = new A2(); for (let i = 0; i < 3; i++) { a.includePoint(v2()); b.includePoint(v2()); } const c = a.clone(), p = v2(); c.includeAABB(b); return [a, b, c, a.intersectsAABB(b), a.includesPoint(p), a.getCenter(), new A2().intersectsAABB(a)]; });
	ask('AABB3D', () => { const a = new A3(), b = new A3(); for (let i = 0; i < 3; i++) { a.includePoint(v3()); b.includePoint(v3()); } const c = a.clone(), p = v3(), t = next(); c.includeAABB(b); return [a, b, c, a.intersectsAABB(b), a.includesPoint(p), a.getCenter(), a.move(p.x, p.y, p.z), a.scaleScalar(t), a.scale(p.x, p.y, p.z), a.rotate2D(t), a.rotateEuler(p.x, p.y, p.z), a.getCornerPoints()]; });
	ask('MathUtils numbers', () => { const [a, b, t] = [n(), n(), next()]; return [U.clamp(a, -20, 30), U.lerp(a, b, t), U.toRad(a), U.toDeg(a), U.normalizeAngle(a), U.shiftLeft(Math.floor(a), 3), U.shiftRight(Math.floor(a), 3)]; });
	ask('MathUtils map', () => { const [lat, lon, x, y] = [n() * 0.8, n(), Math.floor(next() * 65536), Math.floor(next() * 65536)], m = U.degrees2meters(lat, lon); return [m, U.meters2degrees(m.x, m.y), U.tile2degrees(x, y), U.tile2degrees(x, y, 14), U.tile2meters(x, y, 16), U.getTileSizeInMeters(16), U.getMercatorScaleFactor(lat), U.getMercatorScaleFactorForTile(x, y, 16)]; });
	ask('MathUtils triangles', () => { const [a, b, p] = [tri(), tri(), pair()]; return [U.calculateNormal(v3(), v3(), v3()), U.getBarycentricCoordinatesOfPoint(new Vec2(...p), a.flat()), U.isTriangleDegenerate(a.flat()), U.isTriangleDegenerate([0, 0, 1, 1, 2, 2]), U.getTriangleAreaSigned(...a), U.isPointInTriangle(p, a), U.getIntersectionsLineTriangle(p, a[0], b), U.findIntersectionTriangleTriangle(a, b), U.getTilesUnderTriangle(a, 0.1, 0.1), U.getTilesUnderTriangle(a, 0.1, 0.1, -5, -5, 5, 5)]; });
	ask('MathUtils lines', () => { const [a, b, c, d] = [v2(), v2(), v2(), v2()]; return [U.getIntersectionLineLine(pair(), pair(), pair(), pair()), U.getTilesIntersectingLine(a, b), U.getPointProgressAlongLineSegment(a, b, c), U.getPointProgressAlongLineSegment(a, b, d, false)]; });
	ask('MathUtils polygons', () => { const p = poly(); return [U.getPolygonCentroid(p), U.isPointInsidePolygon(v2(), p), U.isPointInsidePolygon(new Vec2(p[0].x * 0.99 + p[3].x * 0.01, p[0].y * 0.99 + p[3].y * 0.01), p), U.getPolygonAreaSigned(p), U.orderConvexPolygonPoints(p.map(v => [v.x, v.y]))]; });
	ask('SeededRandom', (_, i) => { const r = new all.SeededRandom.default(i * 7919); return [r.generate(), r.generate(), r.generate()]; });
	ask('OMBB', () => { const {Vector, CalcConvexHull, ComputeOMBB} = all.OMBB, hull = CalcConvexHull(poly().map(p => new Vector(p.x, p.y))), xy = v => [v.x, v.y]; return [hull.map(xy), ComputeOMBB(hull).map(xy)]; });
	ask('builders/utils', () => { const {colorToComponents, signedDstToLine, getNearestDirection, getRotationVectorsFromOMBB} = all.builderUtils, [o, a, b] = [v2(), v2(), v2()], box = [o, Vec2.add(o, a), Vec2.add(Vec2.add(o, a), b), Vec2.add(o, b)]; return [colorToComponents(Math.floor(next() * 0xffffff)), signedDstToLine(o, [a, b]), getNearestDirection(n() * 4), getRotationVectorsFromOMBB(box, 'along', undefined), getRotationVectorsFromOMBB(box, 'across', undefined), getRotationVectorsFromOMBB(box, undefined, n() * 4), getRotationVectorsFromOMBB(box, undefined, undefined)]; });
	ask('getRoadUV', (_, i) => [all.utils.getRoadUV(i % 11, i % 9, i), all.utils.getRoadUV(i % 5, 2, i * 0.7, false), all.utils.getRoadUV(1, 1)]);
	ask('applyMercatorFactor', () => { const g = {boundingBox: new A3(v3(), v3()), positionBuffer: new Float32Array(Array.from({length: 9}, n))}; all.utils.applyMercatorFactorToExtrudedFeatures([g], Math.floor(next() * 65536), Math.floor(next() * 65536), 16); return g; });
	const {getTreeTextureIdFromType: tree, getForestTextureIdFromType: forest, getTreeHeightRangeFromTextureId: height, getTreeTextureScaling: scaling} = all.utils;
	out.trees = digest([['beech', 'fir', 'linden', 'oak', 'genericBroadleaved', 'genericNeedleleaved', undefined].map(t => [tree(t), forest(t)]), [0, 1, 2, 3].map(i => [height(i), scaling(i)])]);
	ask('typedArrays', (_, i) => { const {fillTypedArraySequence: fill, mergeTypedArrays: merge} = all.typedArrays; return [fill(new Float32Array(i), new Float32Array([1, 2, 3].slice(0, 1 + i % 3).slice(0, Math.max(1, i)).slice(0, i || 1)).slice(0, i)), merge(Uint8Array, Array.from({length: i % 5}, (_, k) => new Uint8Array([k, i])))]; });
	ask('Grid', () => { const g = new all.Grid.default(); for (let i = 0; i < 20; i++) { const [x, z] = pair(); if (i % 2) g.add(i, x, z, x + 30, z + 30); else g.addAround(i, [pair(), pair()], 5); } const [x, z] = pair(); return g.find(x, z, x + 40, z + 40); });
	ask('geometry', () => [all.geometry.segmentTouchesBox(n(), n(), n(), n(), 30, -20, 40), all.geometry.segmentTouchesBox(5, n(), 5, n(), 30, -20, 40), all.geometry.isInsidePolygon(n(), n(), poly().map(p => [p.x * 3, p.y * 3]))]);
	ask('region', () => all.region.default(21.5 + next() * 5, 118 + next() * 4.5));
	const {TileSize, TerrainCells} = all.tileGrid, {TileCells, CellSize, LevelSquares, LevelCount, LevelOffsets, BlockCorners, getCornerWeights} = all.earthGrid;
	out.grids = digest([TileSize, TerrainCells, TileCells, CellSize, LevelSquares, LevelCount, LevelOffsets, BlockCorners, times((_, i) => getCornerWeights(i % 4, i % 3, next(), next())), all.projected.ZIndexMap]);
	return out;
}

/** How the roads meet. `roads`: points, width and group; `spots`: where to look for the nearest road */
function askRoads(all, roads, spots) {
	const Vec2 = all.Vec2.default, xy = v => v && [v.x, v.y], make = () => {
		const graph = new all.RoadGraph.default(), made = roads.map(r => graph.addRoad(r.points.map(([x, y]) => new Vec2(x, y)), r.width, r.group));
		graph.initIntersections();
		return {graph, made};
	};
	const {graph, made} = make(), groups = [...new Set(roads.map(r => r.group))].sort(), skipped = make();
	const describe = i => i && {center: xy(i.center), skip: i.userData.skip, directions: i.directions.map(d => [made.indexOf(d.road), xy(d.vertex.vector), xy(d.trimmedEnd)])};
	const junctions = groups.map(g => graph.buildIntersectionPolygons(g).map(({intersection, polygon}) => [describe(intersection), polygon.map(xy)]));
	skipped.graph.skipIntersections();
	return {
		junctions: `${junctions.flat().length} junctions`,
		junctionShapes: digest(junctions),
		roadEnds: digest(made.map(r => [r.width, r.start && describe(r.start.getIntersection()), r.end && describe(r.end.getIntersection()), r.vertices.map(v => [xy(v.vector), xy(v.prev?.vector), xy(v.next?.vector), v.getIntersection()?.directions.length])])),
		skipped: digest(skipped.made.map(r => r.vertices.map(v => v.getIntersection()?.userData))),
		nearest: digest(spots.map(([x, y]) => [graph.getClosestProjection(new Vec2(x, y)), ...groups.map(g => graph.getClosestProjection(new Vec2(x, y), g)), graph.getClosestProjection(new Vec2(x, y), 99)]))
	};
}

/** Streets on a crooked grid that cross at shared points: junctions of three, four and more, dead ends, a road that ends where it began */
export function askMadeUpRoads(all) {
	const next = lehmer(11), at = Array.from({length: 8}, (_, i) => Array.from({length: 8}, (_, k) => [i * 40 + next() * 25, k * 40 + next() * 25])), roads = [];
	for (let i = 0; i < 8; i++) {
		roads.push({points: at[i].slice(i % 3), width: 4 + i, group: 0}, {points: at.map(row => row[i]).slice(0, 8 - i % 2), width: 12 - i, group: 0});
		if (i < 7) roads.push({points: [at[i][i], at[i + 1][i + 1]], width: 3, group: i % 2});
	}
	roads.push({points: [at[1][1], at[1][2], at[2][2], at[2][1], at[1][1]], width: 5, group: 1}, {points: [at[3][3], [130, 131], at[3][3]], width: 2, group: 2});
	return askRoads(all, roads, Array.from({length: 100}, () => [next() * 320, next() * 320]));
}

/** Every kind of single point the map has, by a road and a footpath, and a line of poles and one of towers */
export function askPoints(all) {
	const Vec2 = all.Vec2.default, scale = 1.1, out = {}, graph = new all.RoadGraph.default(), node = (x, y, descriptor) => ({type: 'node', osmReference: {type: 1, id: 5}, descriptor, x, y, rotation: 0});
	const finish = handler => { handler.setMercatorScale(scale); handler.setRoadGraph(graph); const asked = handler.getRequestedHeightPositions(); asked?.callback(asked.positions.filter((_, i) => i % 2 === 0).map(x => 20 + x * 0.1)); return digest([asked?.positions, handler.getFeatures()]); };
	graph.addRoad([new Vec2(0, 100), new Vec2(300, 140), new Vec2(600, 90)], 8, 0);
	graph.addRoad([new Vec2(50, 0), new Vec2(80, 600)], 2, 1);
	graph.initIntersections();
	for (const type of ['tree', 'rock', 'hydrant', 'transmissionTower', 'artwork', 'adColumn', 'windTurbine', 'bench', 'picnicTable', 'busStop', 'memorial', 'statue', 'sculpture', undefined]) {
		out[type ?? 'nothing'] = digest([[70, 90], [310, 300], [-1, 50], [611.6, 5]].flatMap(([x, y]) => [{type}, {type, height: 12, minHeight: 3, direction: 70, treeType: 'fir'}].map(d => finish(new all.NodeHandler.default(node(x, y, d))))));
	}
	const row = (type, step) => Array.from({length: 7}, (_, i) => node(30 + i * step, 200 + (i * i) % 5 * 20, {type})), poles = row('utilityPole', 45), towers = row('transmissionTower', 110), wire = nodes => ({type: 'polyline', osmReference: null, descriptor: {type: 'powerLine'}, nodes});
	out.wires = finish(new all.PowerlineHandler.default({nodes: [...poles, ...towers], polylines: [wire(poles), wire(towers), wire([poles[3], node(170, 400, {})])], areas: []}));
	return out;
}

/** What comes of the areas and roads of one tile, by name. `map`: as `createVectorTileReader` gives it */
export function askTile(all, map) {
	const Vec2 = all.Vec2.default, Ring = all.Ring.default, {Outer, Inner} = all.Ring.Tile3DRingType, Multipolygon = all.Multipolygon.default, P = all.polygons;
	const shapes = map.areas.map(area => {
		const shape = new Multipolygon();
		for (const {type, nodes} of area.rings) shape.addRing(new Ring(type === 0 ? Inner : Outer, nodes.map(({x, y}) => new Vec2(x, y))));
		return shape;
	});
	const roads = map.polylines.filter(p => p.descriptor.pathType === 'roadway').map(p => ({points: p.nodes.map(({x, y}) => [x, y]), width: p.descriptor.width}));
	const groups = ['roadway', 'footway', 'cycleway', 'railway', 'tramway'], paths = map.polylines.filter(p => groups.includes(p.descriptor.pathType));
	const graphs = askRoads(all, paths.map(p => ({points: p.nodes.map(({x, y}) => [x, y]), width: p.descriptor.width, group: groups.indexOf(p.descriptor.pathType)})), map.nodes.slice(0, 60).map(({x, y}) => [x, y]));
	const buildings = map.areas.flatMap((a, i) => a.descriptor.type === 'building' ? [shapes[i]] : []);
	const errors = console.error;
	console.error = () => {}; // a skeleton that cannot be built says so
	try {
		const skeletons = buildings.map(s => s.getStraightSkeleton());
		const strips = P.unite(...roads.map(r => P.getStrip(r.points, r.width))), blocks = P.getArea(buildings.map(s => s.rings[0].getGeoJSONVertices()));
		return {
			...graphs,
			counts: `${shapes.length} areas, ${buildings.length} buildings, ${roads.length} roads`,
			footprints: digest(shapes.map(s => [s.getFootprint({height: 3, flip: false}), s.getFootprint({height: 0, flip: true})])),
			boxes: digest(shapes.map(s => [s.getAABB(), s.getArea(), s.getOMBB()])),
			poles: digest(shapes.map(s => s.getPoleOfInaccessibility())),
			rings: digest(shapes.map(s => s.rings.map(r => [r.getFlattenVertices(), r.getArea(), r.getDistanceToPoint(new Vec2(300, 300)), r.isContainsPoints(new Vec2(300, 300))]))),
			points: digest(withRandom(() => shapes.map(s => s.populateWithPoints(60, 611.5)))),
			skeletons: digest([skeletons, skeletons.map(s => s?.clone())]),
			built: `${skeletons.filter(Boolean).length} skeletons`,
			polygons: digest([strips, P.getPieces(strips), P.getRings(P.round(P.close(strips, 4), 2)), P.getPieces(P.subtract(P.grow(strips, 3), blocks), 1), P.intersect(P.grow(blocks, 2, false), strips), P.unite(...roads.slice(0, 20).map(r => P.getDisc(r.points[0], r.width)))])
		};
	} finally {
		console.error = errors;
	}
}

/** The surface of the roads of one tile and what stands beside them, by name: every file on its own, fed with the roads and houses of the map. Meters */
export async function askStreets(all, map, {x, y}) {
	const Vec2 = all.Vec2.default, scale = all.MathUtils.default.getMercatorScaleFactorForTile(x, y, 16), size = all.tileGrid.TileSize / scale;
	const m = nodes => nodes.map(n => [n.x / scale, n.y / scale]), outer = ({rings}) => m(rings[0].nodes), closed = ring => ring.length && String(ring[0]) !== String(ring.at(-1)) ? [...ring, ring[0]] : ring;
	const paths = map.polylines.filter(p => p.descriptor.type === 'path' && p.nodes.length > 1), of = (...types) => map.areas.filter(a => types.includes(a.descriptor.type));
	const roads = paths.map(({descriptor: d, nodes, osmReference}) => ({
		points: m(nodes), halfWidth: (d.width || 2) / 2, roadClass: d.pathType === 'roadway' ? d.roadClass : null, id: osmReference?.id ?? 0, isRoadway: d.pathType === 'roadway', pathClass: d.roadClass,
		isFootway: d.pathType === 'footway', oneway: d.lanesBackward === 0 ? 1 : d.lanesForward === 0 ? -1 : 0, lanesForward: d.lanesForward ?? 1, lanesBackward: d.lanesBackward ?? 1
	}));
	const carriageways = roads.filter(r => r.isRoadway), walls = of('building').map(outer).map(closed), water = of('water').map(outer).map(closed), signals = map.nodes.filter(n => n.descriptor.type === 'trafficSignals').map(n => m([n])[0]);
	const {getWantedLines, getKerbMesh, getWallMesh} = all.kerbs, isInTile = ([px, pz]) => px >= 0 && pz >= 0 && px < size && pz < size, inside = all.geometry.isInsidePolygon, out = {};

	const dividers = all.dividers.default(carriageways, size), shape = all.roadShape.default({roads: carriageways, walls, signals, middles: dividers.fills, size});
	out.dividers = digest(dividers);
	out.roadShape = digest([shape.bare, shape.paint, shape.fills, shape.outlines, shape.network.map(n => [n.x, n.z, n.arms.length]), roads.map(r => shape.getDepth(...r.points[0]))]);
	const kerbs = getWantedLines(shape.outlines, isInTile);
	out.kerbs = digest([kerbs, getKerbMesh(kerbs), getKerbMesh(kerbs, true), getWallMesh(kerbs, 0.75, 3)]);
	const forecourt = all.forecourts.default(walls.map((outline, i) => ({outline, kind: ['commercial', undefined, 'house', 'school'][i % 4], own: [undefined, undefined, undefined, undefined, 'concrete', 'paving_stones'][i % 6]})), roads.filter(r => r.isFootway).map(r => r.points), []);
	const paving = all.sidewalks.default(roads, walls, water, size, () => true, forecourt), paved = [...paving.walks, ...paving.yards, ...paving.tiled];
	out.sidewalks = digest([paving, roads.map(r => all.sidewalks.straighten(r.points))]);
	out.redLines = digest(all.redLines.default(kerbs, (px, pz) => paved.some(o => inside(px, pz, o))));
	out.gutters = digest([all.gutters.getGutters(roads, px => px > 100), all.gutters.getManholes(roads, px => px > 100)]);
	const lights = all.trafficLights.default(signals, roads, (px, pz) => walls.some(o => inside(px, pz, o)), size);
	out.trafficLights = digest([lights, lights.map(l => all.trafficLights.hidesTrafficLight({x: l.x + 3, z: l.z + 3}, lights))]);
	const pots = all.pots.getFlowerPots(walls, roads, size), trees = all.streetTrees.getStreetTrees(roads, [...walls, ...water], pots, size), taken = [...lights, ...pots, ...trees];
	const roadside = all.roadside.default(roads, paved, walls, taken, size), weeds = all.weeds.getWeeds((px, pz) => (px + pz) % 90 < 60, roads, [...walls, ...water], taken, size, 5);
	out.pots = digest(pots); out.trees = digest([trees, trees.map(t => all.streetTrees.getStreetTreeInstance({...t, y: 3}, scale))]); out.roadside = digest(roadside); out.weeds = digest(weeds);
	const scooters = all.harbourScooters.default({roads, harbours: [[[0, 0], [size, 0], [size, size], [0, size], [0, 0]]], water, walls, taken, size});
	out.harbourScooters = digest([scooters, scooters.map(s => all.bayPad.getBayPad((a, b) => [s.x + s.across[0] * a + s.along[0] * b, s.z + s.across[1] * a + s.along[1] * b], 0.7, 1.8, 0.2))]);
	const lines = paths.map(p => p.nodes.map(n => new Vec2(n.x, n.y)));
	out.banks = digest(lines.map((l, i) => all.banks.getBankThings(i, l, 1 + i % 5, scale, all.tileGrid.TileSize)));
	const houses = all.orchard.getHouseTest(of('building').map(a => a.rings[0].nodes.map(n => new Vec2(n.x, n.y))), scale);
	out.orchard = digest(map.areas.slice(0, 200).map((a, i) => { const got = all.orchard.getOrchard(i, a.rings.map(r => r.nodes.map(n => new Vec2(n.x, n.y))), scale, all.tileGrid.TileSize, houses); return [got, got && all.orchard.suitsGround(got.type, got.plants.map(q => q.x / 9))]; }));
	const instance = (instanceType, t) => ({type: 'instance', instanceType, x: t.x * scale, y: 0, z: t.z * scale, rotation: t.rotation ?? 0});
	const things = [...roadside.map(t => instance(t.type, t)), ...trees.map(t => instance('tree', t)), ...roads.flatMap((r, i) => r.points.map(([px, pz]) => instance(['busStop', 'hydrant', 'betelPalm', 'wire', 'bench'][i % 5], {x: px + 1, z: pz})))];
	const space = new all.roadSpace.default(carriageways, shape.fills, walls);
	out.keepOffRoads = digest(await all.keepOffRoads.default(things, space, scale, async p => new Float64Array(p.length / 2).map((_, i) => p[i * 2] / 9)));

	// Roads and areas as they are cut to the grid of the ground, on a slope with the roads cut into it
	const slope = (px, pz) => px * 0.4 + Math.sin(pz / 40) * 12, S = all.SurfaceBuilder, B = all.RoadBuilder;
	const strips = all.roadStrips.default(paths.filter(p => p.descriptor.pathType === 'roadway').map(p => ({points: p.nodes.map(n => [n.x, n.y]), halfWidth: p.descriptor.width / 2 * scale})), all.tileGrid.TileSize, slope);
	const works = new all.Earthworks.default(strips, slope), {projectGeometryOnTerrain: project, projectLineOnTerrain: line} = all.builderUtils, shapes = map.areas.slice(0, 150).map(area => {
		const shape = new all.Multipolygon.default();
		for (const {type, nodes} of area.rings) shape.addRing(new all.Ring.default(type === 0 ? all.Ring.Tile3DRingType.Inner : all.Ring.Tile3DRingType.Outer, nodes.map(n => new Vec2(n.x, n.y))));
		return shape;
	});
	const drawn = lines.map((vertices, i) => B.default.build({vertices, vertexAdjacentToStart: i % 3 ? null : new Vec2(5, 5), vertexAdjacentToEnd: i % 4 ? null : new Vec2(600, 9), width: 3 + i % 9, uvFollowRoad: i % 2 === 0, uvScale: 2, uvScaleY: 12, side: [B.RoadSide.Both, B.RoadSide.Left, B.RoadSide.Right][i % 3], uvMinX: 0.1, uvMaxX: 0.9}));
	const surfaces = shapes.map((multipolygon, i) => S.default.build({multipolygon, isOriented: i % 2 === 0, stretch: i % 3 === 0, uvScale: 7, orientation: i % 5 ? S.SurfaceBuilderOrientation.Along : S.SurfaceBuilderOrientation.Across}));
	out.builders = digest([drawn, surfaces]);
	const cut = () => digest([[...drawn, ...surfaces].map((g, i) => project({position: g.position, uv: g.uv, height: i % 4, isSoft: i % 2 === 0, isWater: i % 7 === 0})), lines.map(l => [line(l), line(l, true)].map(parts => parts.map(p => [p, all.FenceBuilder.default.build({vertices: p.vertices, minHeight: 1, height: 2, uvWidth: 3, uvHeight: 1, uvHorizontalOffset: p.startProgress})])))]);
	out.onFlatLand = cut();
	out.onCutLand = all.cutter.useEarthworks(works, cut);
	out.appendArray = digest(all.arrays.appendArrayInPlace([1], Array.from({length: 50001}, (_, i) => i)));
	out.counts = `${kerbs.length} kerbs, ${shape.paint.length} painted, ${paved.length} paved, ${lights.length} lights, ${pots.length} pots, ${trees.length} trees, ${roadside.length} at the roadside, ${weeds.length} weeds, ${scooters.length} scooters`;
	return out;
}

/** The roads, fences, walls and banks of one tile, on a slope the roads are cut into. `make`: how a line, the surface of the roads and an area are made, which is what differs */
export function askSurfaces(all, map, {x, y}, make) {
	const size = all.tileGrid.TileSize, scale = all.MathUtils.default.getMercatorScaleFactorForTile(x, y, 16), slope = (px, pz) => 60 + px * 0.3 + Math.sin(pz / 40) * 12, out = {};
	const named = map.polylines.filter(p => p.descriptor.pathType === 'roadway' && p.osmReference?.id).slice(0, 4), choices = Object.fromEntries(named.map(({osmReference: {id}}, i) => [`way/${id}`, ['concrete', 'cobblestone', 'grass', 'paving_stones'][i]]));
	const roads = map.polylines.filter(p => p.descriptor.pathType === 'roadway').map(p => ({points: p.nodes.map(n => [n.x, n.y]), halfWidth: p.descriptor.width / 2 * scale}));
	// the map of one tile has few kinds of path: the same lines again as all the others, with a fence and a wall of each kind
	const kinds = [
		...['asphalt', 'concrete', 'wood', 'cobblestone', 'dirt', 'sand', 'gravel'].flatMap(pathMaterial => [true, false].map(isRoadwayMarked => ({type: 'path', pathType: 'roadway', pathMaterial, isRoadwayMarked, roadClass: 'primary', lanesForward: 2, lanesBackward: 1, width: 9}))),
		...['wood', 'asphalt', 'dirt'].map(pathMaterial => ({type: 'path', pathType: 'footway', pathMaterial, width: 2, side: 'left'})), {type: 'path', pathType: 'footway', surface: 'concrete', width: 2, side: 'right'},
		...['cycleway', 'tramway', 'railway', 'runway'].map(pathType => ({type: 'path', pathType, width: 3})),
		...['wood', 'concrete', 'chainLink', 'metal'].map(fenceMaterial => ({type: 'fence', fenceMaterial, height: 2, minHeight: 0.5})), ...['stone', 'concrete', 'hedge'].map(wallType => ({type: 'wall', wallType, height: 1.5}))
	];
	const lines = [...map.polylines, ...kinds.map((descriptor, i) => ({...map.polylines[i], descriptor}))], works = new all.Earthworks.default(all.roadStrips.default(roads, size, slope), slope);
	for (const isPaved of [true, false]) {
		const graph = new all.RoadGraph.default(), handlers = lines.map(line => make.line(line, choices));
		for (const handler of handlers) { handler.setMercatorScale(scale); handler.setRoadGraph(graph); }
		graph.initIntersections();
		if (isPaved) graph.skipIntersections();
		out[isPaved ? 'linesOverJunctions' : 'linesUpToJunctions'] = digest(all.cutter.useEarthworks(works, () => handlers.map(h => [h.getFeatures(), h.getIntersectionMaterial()])));
	}
	const surface = make.surface(map, scale), banks = new all.BankHandler.default(map.polylines);
	out.roadSurface = digest([all.cutter.useEarthworks(works, () => surface.getFeatures()), surface.getKerbLines(), map.polylines.map(line => surface.isViaduct(line))]);
	const areas = map.areas.slice(0, 40).map((area, i) => {
		const shape = new all.Multipolygon.default(), {Outer, Inner} = all.Ring.Tile3DRingType;
		for (const {type, nodes} of area.rings) shape.addRing(new all.Ring.default(type === 0 ? Inner : Outer, nodes.map(n => new all.Vec2.default(n.x, n.y))));
		return make.area(shape, ['water', 'shore', 'grass', 'asphalt', 'farmland_2'][i % 5]);
	});
	out.areas = digest(all.cutter.useEarthworks(works, () => areas.map(({builder, look, fringe}, i) => {
		builder.addPolygon({...look, height: i % 3, uvScale: 5, addUsageMask: true, isOriented: i % 2 === 0, isPlanted: i % 7 === 0});
		if (fringe) builder.addFringe({...look, width: 4});
		return [builder.getGeometry(), builder.getTerrainMaskGeometry()];
	})));
	// the whole street: every tenth house as a shop with scooters before it, the whole tile a harbour, uneven ground under it all
	const lots = map.areas.filter(a => a.descriptor.type === 'building').filter((_, i) => i % 10 === 0).map(({rings: [{nodes: [a, b]}]}, i) => {
		const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
		return {id: i, x: a.x / scale, z: a.y / scale, fx: (b.y - a.y) / length, fz: (a.x - b.x) / length, strip: i % 3 ? 3 : undefined};
	});
	const port = [[{points: [[0, 0], [size, 0], [size, size], [0, size], [0, 0]], isHole: false}]], town = make.town(map, x, y, lots, surface, {water: [], basins: [], ports: port}, choices);
	town.handler.setMercatorScale(scale);
	const {positions, callback} = town.handler.getRequestedHeightPositions();
	callback(positions.reduce((heights, _, i) => (i % 2 || (heights[i / 2] = 60 + positions[i] * 0.02 + Math.sin(positions[i + 1] / 40)), heights), new Float64Array(positions.length / 2)));
	const things = all.cutter.useEarthworks(works, () => town.handler.getFeatures()).filter(town.isStreet), kindsOfThings = things.map(t => t.instanceType ?? t.type).reduce((sum, t) => ({...sum, [t]: (sum[t] ?? 0) + 1}), {});
	out.street = digest(things);
	out.onStreet = Object.entries(kindsOfThings).sort(([a], [b]) => a < b ? -1 : 1).map(([k, n]) => `${n} ${k}`).join(', ');
	banks.setMercatorScale(scale);
	banks.getRequestedHeightPositions()?.callback(new Float64Array(9999).fill(90));
	out.banks = digest(banks.getFeatures());
	return out;
}
/** The numbers tin-apocalypse has for the materials of the ground: their order, and 255 for the shore */
export const getMaterialNumbers = names => Object.fromEntries(names.map((name, i) => [name, name === 'shore' ? 255 : i]));
export function makeHere(all) {
	const materialNumbers = getMaterialNumbers(all.ground.GroundMaterialNames);
	return {line: (line, choices) => new all.PolylineHandler.default(line, {materialNumbers, choices}), surface: (map, scale) => new all.RoadSurface.default(map, scale, materialNumbers),
		town: (map, x, y, lots, surface, shore, choices) => ({
			handler: new all.Streets.default(map, x, y, {ground: {materialNumbers, choices}, scooterColors: 6, houseWidth: 4.5}, lots, surface.shape, () => surface.getKerbLines(), shore), isStreet: () => true}),
		area: (shape, material) => ({builder: new all.ProjectedBuilder.default(materialNumbers, shape), look: {material}, fringe: material !== 'shore'})};
}
