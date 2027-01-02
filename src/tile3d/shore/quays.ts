import {close, getArea, getPieces, getStrip, grow, intersect, subtract, unite, Area} from '../taiwan/polygons.ts';
import VectorArea, {VectorAreaRing, VectorAreaRingType} from '../../vector/features/VectorArea.ts';
import VectorFeatureCollection from '../../vector/features/VectorFeatureCollection.ts';
import {TileSize} from '../tileGrid.ts';
import {VectorAreaDescriptor} from '../../vector/qualifiers/descriptors.ts';
import {isPartOfGround} from '../groundMaterials.ts';
import type {Rule} from '../../neighbours.ts';
import joinScraps, {type LaidGround} from './quayScraps.ts';

// The ground of harbours is concrete (#655). OpenStreetMap seldom draws a quay, but it does draw the basin the boats lie
// in, the port and its breakwaters: layer `harbour` of our tiles (tools/map/profile.py). Older tiles have no such layer, and
// there all stays as it was. Only what lies right beside a basin is concrete, up to the first walk or street (#1018).
// A port or quay is concrete and a breakwater is rock, unless its surface tag says otherwise; tiles that do not say which is
// which (cut before #1018) have concrete on both.
// What `typeGround` and `typeLines` found to be part of a quay (#78) is one piece with the concrete beside a basin.
// All sizes are in meters

type Point = [number, number];
type Ground = Pick<VectorAreaDescriptor, 'type' | 'surface'>;

/** What a piece of harbour land is made of: its surface tag first, then what it is */
export function getHarbourGround({harbourType, surface}: VectorAreaDescriptor, breakwater: 'rock' | 'quay' = 'rock'): Ground | null {
	if (Object.prototype.hasOwnProperty.call(Surfaces, surface)) {
		return Surfaces[surface];
	}

	return {type: harbourType === 'breakwater' ? breakwater : 'quay'};
}

/** From the water of a basin this much land is quay, up to the first walk or street (#1018) */
const QuayWidth = 10;
/** A walk without a width of its own: it has its own ground, and the quay ends at it */
const WalkWidth = 2;
/** Streets a quay does not go across. The service roads of a harbour run on it */
const Streets = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street'];
/** What the map draws on the land there stays as it is. Lawns, sand and pitches are laid over the concrete anyway */
const Kept = ['water', 'forest', 'shrubbery', 'farmland'];
/** The ground a surface tag asks for on the land of a harbour; `null` leaves it as the map has it. `quay` is paved */
const Surfaces: Record<string, Ground | null> = {
	concrete: {type: 'quay', surface: 'concrete'},
	asphalt: {type: 'quay', surface: 'asphalt'},
	paving_stones: {type: 'quay', surface: 'paving_stones'},
	rock: {type: 'rock'},
	gravel: {type: 'rock'},
	sand: {type: 'sand'},
	grass: {type: 'grass'},
	ground: null,
	dirt: null,
	earth: null,
	unpaved: null
};
/** Between two pieces of the same quay, and up to a way over it, gaps narrower than twice this are closed */
const Joint = 1.5;
/** Specks left over between two outlines, square meters */
const MinSize = 4;

/**
 * @param breakwater what one is made of that has no surface tag. `quay`: its top is the concrete of the quay beside it (#87)
 * @param keepBreakwaters the tops of breakwaters that are concrete are areas of their own (#119)
 * @param rules those for scraps among them are gone by: what is left bare between the quay and a road (#152). None: as before
 * @returns the areas without the ones of the harbour, and with the ground that belongs to them, in tile units
 */
export default function layQuays({areas, polylines}: Pick<VectorFeatureCollection, 'areas' | 'polylines'>, scale: number, breakwater: 'rock' | 'quay' = 'rock', keepBreakwaters: boolean = false, rules: readonly Rule[] = []): VectorArea[] {
	const harbours = areas.filter(({descriptor}) => descriptor.type === 'harbour');

	if (harbours.length === 0) {
		return areas;
	}

	const rest = areas.filter(({descriptor}) => descriptor.type !== 'harbour');
	const toArea = ({rings}: VectorArea): Area => {
		const get = (wanted: VectorAreaRingType): Area => getArea(
			rings.filter(({type}) => type === wanted).map(({nodes}) => nodes.map((n): Point => [n.x / scale, n.y / scale]))
		);

		return subtract(get(VectorAreaRingType.Outer), get(VectorAreaRingType.Inner));
	};
	const collect = (list: VectorArea[]): Area => unite(...list.map(toArea));

	const basins = collect(harbours.filter(({descriptor}) => descriptor.harbourKind === 'basin'));
	const isFound = ({descriptor}: VectorArea): boolean => descriptor.judged?.partOf === 'quay';
	const land = harbours.filter(area => area.descriptor.harbourKind !== 'basin' && !isFound(area));
	const borders = unite(...polylines
		.filter(({descriptor: {pathType, roadClass}, nodes}) =>
			(pathType === 'footway' || (pathType === 'roadway' && Streets.includes(roadClass))) && nodes.length > 1)
		.map(({descriptor, nodes}) => getStrip(
			nodes.map((n): Point => [n.x / scale, n.y / scale]),
			descriptor.width || (descriptor.pathType === 'footway' ? WalkWidth : 6)
		)));

	// The land of the harbour, by what it is made of
	const grounds = new Map<string, {ground: Ground | null; list: VectorArea[]}>();

	for (const area of land) {
		const ground = getHarbourGround(area.descriptor, breakwater);
		const key = ground ? `${ground.type}/${ground.surface ?? ''}` : '';

		if (!grounds.has(key)) {
			grounds.set(key, {ground, list: []});
		}

		grounds.get(key).list.push(area);
	}

	const side = TileSize / scale;
	const tile = getArea([[[0, 0], [side, 0], [side, side], [0, side]]]);
	const kept = collect(rest.filter(({descriptor}) => Kept.includes(descriptor.type)));
	// Without what lies behind a walk or a street: it does not touch the basin any more
	const shore = grow(basins, 0.5);
	const quays = getPieces(subtract(grow(basins, QuayWidth), unite(borders, collect(land))))
		.map(({outer, holes}) => subtract(getArea([outer]), getArea(holes)))
		.filter(piece => intersect(piece, shore).length > 0);
	const found = [
		...harbours.filter(isFound).map(toArea),
		...polylines.filter(({descriptor, nodes}) => isPartOfGround(descriptor) && nodes.length > 1)
			.map(({descriptor, nodes}) => getStrip(nodes.map((n): Point => [n.x / scale, n.y / scale]), descriptor.width || 6))
	];

	if (found.length > 0) {
		quays.push(subtract(close(unite(...quays.splice(0), ...found), Joint), unite(borders, collect(land))));
	}

	const toRing = (points: Point[], type: VectorAreaRingType): VectorAreaRing => ({
		type,
		nodes: [...points, points[0]].map(([x, z]) => (
			{type: 'node', osmReference: null, descriptor: null, x: x * scale, y: z * scale, rotation: 0}
		))
	});
	const lay = (ground: Area, descriptor: VectorAreaDescriptor): VectorArea[] =>
		getPieces(intersect(subtract(ground, kept), tile), MinSize).map(({outer, holes}): VectorArea => ({
			type: 'area',
			osmReference: null,
			descriptor,
			rings: [toRing(outer, VectorAreaRingType.Outer), ...holes.map(hole => toRing(hole, VectorAreaRingType.Inner))]
		}));

	// The band along the basin and the plain concrete land are one piece of ground, so no seam runs between them
	const concrete = 'quay/';

	if (!grounds.has(concrete)) {
		grounds.set(concrete, {ground: {type: 'quay'}, list: []});
	}

	// A breakwater lies on top of what a port around it is made of
	const breakwaters = collect(land.filter(({descriptor}) => descriptor.harbourType === 'breakwater'));

	const laid = Array.from(grounds, ([key, {ground, list}]): LaidGround[] => {
		if (!ground) {
			return [];
		}

		const own = list.filter(({descriptor}) => descriptor.harbourType === 'breakwater');
		const other = subtract(collect(list.filter(area => !own.includes(area))), breakwaters);
		const descriptor = {...ground, ...(ground.type === 'quay' ? {} : {quayEdge: true})};

		if (keepBreakwaters && ground.type === 'quay') {
			const tops = collect(own);

			return [
				{area: subtract(unite(other, ...(key === concrete ? quays : [])), tops), descriptor}, {area: tops, descriptor: {...descriptor, isBreakwater: true}}
			];
		}

		return [{area: unite(other, collect(own), ...(key === concrete ? quays : [])), descriptor}];
	}).flat();
	// What a surface tag leaves as the map has it is no bare ground
	const named = [...harbours.filter(({descriptor}) => descriptor.harbourKind === 'basin'), ...(grounds.get('')?.list ?? [])];

	return rest.concat(joinScraps(laid, {areas: rest, others: collect(named), polylines, scale, side, toArea}, rules)
		.flatMap(({area, descriptor}) => lay(area, descriptor)));
}

/** Points along the edges of quays, close enough together for `getTownMap`: the bank beside them is a concrete wall */
export function getQuayEdges(areas: VectorArea[], scale: number, step: number = 10): Point[][] {
	return areas.filter(({descriptor}) => descriptor.type === 'quay' || descriptor.quayEdge).flatMap(({rings}) => rings.map(({nodes}) =>
		nodes.slice(1).flatMap((b, i) => {
			const a = nodes[i];
			const count = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / scale / step) || 1;

			return Array.from({length: count}, (_, k): Point => [a.x + (b.x - a.x) * k / count, a.y + (b.y - a.y) * k / count]);
		})
	));
}
