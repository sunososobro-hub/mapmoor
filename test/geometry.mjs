// The shared geometry code, run on made-up numbers and on real map tiles. The same recipe goes through the code of
// tin-apocalypse (docs/d1/compare.mjs) and through src/ (geometry.test.ts): the answers have to be equal to the last digit.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

/** Modules, by the name they have in the recipe */
export const Modules = {
	Vec2: 'math/Vec2', Vec3: 'math/Vec3', AABB2D: 'math/AABB2D', AABB3D: 'math/AABB3D', MathUtils: 'math/MathUtils', SeededRandom: 'math/SeededRandom',
	OMBB: 'math/OMBB', Ring: 'tile3d/builders/Tile3DRing', Multipolygon: 'tile3d/builders/Tile3DMultipolygon', builderUtils: 'tile3d/builders/utils',
	utils: 'tile3d/utils', tileGrid: 'tile3d/tileGrid', typedArrays: 'tile3d/typedArrays', projected: 'tile3d/features/Tile3DProjectedGeometry',
	Grid: 'tile3d/taiwan/Grid', geometry: 'tile3d/taiwan/geometry', polygons: 'tile3d/taiwan/polygons', region: 'tile3d/taiwan/region', earthGrid: 'earthworks/grid',
	RoadGraph: 'road-graph/RoadGraph'
};

// Both sides get this one copy of the package. It runs in a page or a worker, not in Node: this looks like a worker to it
const file = createRequire(import.meta.url).resolve('straight-skeleton'), made = {exports: {}};
new Function('exports', 'module', 'process', 'self', 'importScripts', readFileSync(file, 'utf8'))(
	made.exports, made, undefined, {location: {href: 'https://map.test/'}}, () => {});
const skeletons = made.exports;
await skeletons.SkeletonBuilder.init();

/** Bundles the modules and runs them; `where` turns a name above into what is imported */
export async function load(where, options = {}, modules = Modules) {
	const contents = Object.entries(modules).map(([name, path]) => `export * as ${name} from ${JSON.stringify(where(path))};`).join('\n');
	const {outputFiles} = await build({stdin: {contents, resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'ts'}, bundle: true, external: ['straight-skeleton'], write: false, format: 'iife', globalName: 'All', target: 'es2020', logLevel: 'error', ...options});
	return new Function('require', `${outputFiles[0].text}\nreturn All;`)(() => skeletons);
}
export async function loadHere() {
	const all = await load(path => `./src/${path}.${path === 'math/OMBB' ? 'js' : 'ts'}`, {}, {...Modules, skeleton: 'tile3d/builders/skeleton'});
	all.skeleton.setSkeletonBuilder(rings => skeletons.SkeletonBuilder.buildFromPolygon(rings));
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
	ask('Vec3', () => { const [a, b, t] = [v3(), v3(), next()]; return [Vec3.add(a, b), Vec3.sub(a, b), Vec3.multiplyScalar(a, t), Vec3.multiplyPerComponent(a, b), Vec3.normalize(a), Vec3.getLength(a), Vec3.cross(a, b), Vec3.dot(a, b), Vec3.distance(a, b), Vec3.lerp(a, b, t), Vec3.rotateAroundAxis(a, Vec3.normalize(b), t), Vec3.toArray(a), a.equals(b), Vec3.clone(a).normalize()]; });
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
