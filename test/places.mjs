// Made-up towns for temples.test.ts and parks.test.ts, cut as the tiles are (tools/map): a building is whole on every tile within some 50 m
// of it, areas end and points are left out 9 m beyond the edge. Meters to the east and the south of the north-west corner of tile 0/0
export const Size = 40075016.68 / 65536, Row = 28000, scale = Math.cosh(Math.PI * (1 - (Row + 0.5) / 32768)), Side = Size / scale;
const Units = 4096, Edge = 64, Far = 340;
const node = (x, y, more = {}) => ({type: 'node', x, y, rotation: 0, osmReference: null, descriptor: null, ...more});

/** As a building comes from a tile that says nothing but `building=…` */
export const building = (kind = 'yes', more = {}) => ({
	type: 'building', buildingKind: kind, label: null, buildingLevels: 1, buildingHeight: 4, buildingMinHeight: 0, buildingRoofHeight: 0, buildingRoofType: 'flat', buildingRoofMaterial: 'default',
	buildingFacadeMaterial: 'plaster', buildingFacadeColor: 0xffffff, buildingWindows: true, buildingFoundation: true, buildingRoofOnly: false, buildingRoofColor: 0xffffff, ...more
});
export const box = (x, y, width, depth = width) => [[x, y], [x + width, y], [x + width, y + depth], [x, y + depth]];

function clip(points) {
	for (const [k, limit, sign] of [[0, -Edge, 1], [0, Units + Edge, -1], [1, -Edge, 1], [1, Units + Edge, -1]]) points = points.flatMap((b, i) => {
		const a = points[(i || points.length) - 1], [da, db] = [(a[k] - limit) * sign, (b[k] - limit) * sign], t = da / (da - db);
		return [...da * db < 0 ? [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]] : [], ...db >= 0 ? [b] : []];
	});
	return points;
}

/** `areas`: [{id, descriptor, points, holes}], `worship` the same or with `at`, `parks`, `lines` and `nodes` too. What a tile has none of is not there, as the reader does it */
export function cut({areas = [], worship = [], parks = [], lines = [], nodes = []}, tx = 0, ty = 0) {
	const toUnits = points => points.map(([x, y]) => [x / Side * Units - tx * Units, y / Side * Units - ty * Units]);
	const toNode = ([x, y]) => node(Size - Math.round(y) / Units * Size, Math.round(x) / Units * Size);
	const isNear = (points, reach) => [0, 1].every(k => points.some(p => p[k] > -reach) && points.some(p => p[k] < Units + reach));
	const reference = id => ({type: 2, id});
	const toArea = ({id, descriptor, points, holes = []}) => {
		const isWhole = descriptor.type === 'building', rings = [points, ...holes].map(toUnits).map(ring => isWhole ? isNear(ring, Far) ? ring : [] : clip(ring));
		return rings[0].length < 3 ? [] : [{
			type: 'area', osmReference: reference(id), descriptor: {...descriptor}, rings: rings.filter(ring => ring.length > 2).map((ring, i) => ({type: i ? 0 : 1, nodes: [...ring, ring[0]].map(toNode)}))
		}];
	};
	const toPoint = ({id, descriptor, at}) => isNear([toUnits([at])[0]], Edge) ? [{...toNode(toUnits([at])[0]), osmReference: {type: 1, id}, descriptor: {...descriptor}}] : [];
	const marks = worship.flatMap(mark => mark.at ? toPoint(mark) : toArea({...mark, descriptor: {...mark.descriptor, type: 'placeOfWorship'}}));
	const green = parks.flatMap(park => toArea({descriptor: {type: 'park'}, ...park}));
	return {
		areas: areas.flatMap(toArea), nodes: nodes.flatMap(toPoint),
		polylines: lines.map(({id, descriptor, points}) => ({type: 'polyline', osmReference: reference(id), descriptor: {...descriptor}, nodes: toUnits(points).map(toNode)})),
		...marks.length > 0 && {worship: marks}, ...green.length > 0 && {parks: green}
	};
}
