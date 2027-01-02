import type VectorArea from '../vector/features/VectorArea.ts';
import {type VectorAreaRing, VectorAreaRingType} from '../vector/features/VectorArea.ts';
import type VectorFeatureCollection from '../vector/features/VectorFeatureCollection.ts';
import type VectorNode from '../vector/features/VectorNode.ts';
import type {VectorAreaDescriptor} from '../vector/qualifiers/descriptors.ts';
import {isInsidePolygon} from './taiwan/geometry.ts';
import {TileSize} from './tileGrid.ts';

// Which buildings are temples though the map only says `building=yes` (#173, docs/temples-and-parks.md). Many a temple is a point on a building
// or the outline of its grounds, and was drawn as a house or a shop. What is found here gets the kind `temple`, and from there on goes the way
// of a building that is mapped as one. All sizes are in meters

type Point = [number, number];

export interface TempleRules {
	/** Values of `religion` whose places of worship look like a temple here. One that names any other as well is none */
	religions: readonly string[];
	/** Where the map names no religion: a name with one of these is that of a temple, unless one of `otherFaiths` is in it too */
	names: readonly string[];
	/** In the name of a building or a place of worship: never a temple, whatever else is said */
	otherFaiths: readonly string[];
	/** Values of `building` that say little enough to be a temple; undefined where the tag has no value */
	kinds: readonly (string | undefined)[];
	/** A point beside a building belongs to it up to this far from its wall */
	reach: number;
	/** and only if the next building is further off than that one by at least this */
	lead: number;
	/** and the building is no larger than this, square meters: beside a large block a point says little */
	mostBeside: number;
	/** A larger building is none, square meters */
	mostArea: number;
	/** Nor one with more levels, where the map says how many */
	mostLevels: number;
}

/** 清真寺 is a mosque, 聖殿 and 教會 are churches: they have the signs of a temple's name in them, or next to them */
export const TempleDefaults: TempleRules = {
	religions: ['taoist', 'buddhist', 'chinese_folk'],
	names: ['廟', '庙', '宮', '宫', '寺', '殿', '祠', '壇', '坛'],
	otherFaiths: ['清真', '教會', '教会', '教堂', '聖殿', '圣殿', '天主', '基督', '耶穌', '耶稣', '福音', '禮拜', '聖公會', '聚會所', '錫克', '印度', '神社'],
	kinds: [
		undefined, 'yes', 'religious', 'shrine', 'monastery', 'public', 'civic',
		'house', 'residential', 'detached', 'semidetached_house', 'terrace', 'bungalow'
	],
	reach: 6, lead: 2, mostBeside: 400, mostArea: 2000, mostLevels: 5
};

/** What the map says of the place. Tiles have no `name` of one yet: until they do, that of the building is asked */
interface Said {
	religion?: string;
	name?: string;
}

/** One on or beside its building, or the outline of the grounds or of the building itself */
export type Worship = Pick<VectorNode, 'type' | 'osmReference' | 'x' | 'y'> & {descriptor: Said} |
	Pick<VectorArea, 'type' | 'osmReference' | 'rings'> & {descriptor: Said};

export interface TempleMap {
	areas: VectorArea[];
	worship?: Worship[];
}

/** A tile beside this one, its nodes moved to places of its own as those of this one are */
export interface TempleNeighbour {
	/** To the east */
	dx: number;
	/** To the south, as tiles are counted */
	dy: number;
	map: TempleMap;
}

export interface TempleOptions {
	map: TempleMap;
	/** Of the tile */
	y: number;
	around?: readonly TempleNeighbour[];
	rules?: Partial<TempleRules>;
}

type Box = [x0: number, x1: number, z0: number, z1: number];

interface Building {
	area: VectorArea;
	rings: {points: Point[]; isHole: boolean}[];
	size: number;
	middle: Point;
	box: Box;
}

/** The same object of the map has the same name on every tile. Some have several pieces, told apart by their middles */
const getName = ({osmReference}: {osmReference: VectorArea['osmReference']}): string => `${osmReference?.type}/${osmReference?.id}`;
/** Two tiles round the corners of the same building to their own units: its middle is the same up to this */
const SameMiddle = 2;

/** Of a tile of zoom 16, at its middle */
const getScale = (y: number): number => Math.cosh(Math.PI * (1 - (y + 0.5) / 32768));
const isTemple = ({descriptor}: VectorArea): boolean => descriptor.type === 'building' && descriptor.buildingKind === 'temple';

function getSize(points: Point[]): number {
	return Math.abs(points.reduce((sum, [x, z], i) => {
		const [nx, nz] = points[(i + 1) % points.length];

		return sum + x * nz - nx * z;
	}, 0)) / 2;
}

function getDistance([x, z]: Point, points: Point[]): number {
	return Math.min(...points.map(([ax, az], i) => {
		const [bx, bz] = points[(i + 1) % points.length];
		const [dx, dz] = [bx - ax, bz - az];
		const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));

		return Math.hypot(ax + dx * t - x, az + dz * t - z);
	}));
}

function getBox(points: Point[]): Box {
	const box: Box = [Infinity, -Infinity, Infinity, -Infinity];

	for (const [x, z] of points) {
		[box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.max(box[1], x), Math.min(box[2], z), Math.max(box[3], z)];
	}

	return box;
}

const meets = (a: Box, b: Box, room: number = 0): boolean => a[0] <= b[1] + room && a[1] >= b[0] - room && a[2] <= b[3] + room && a[3] >= b[2] - room;

const toRings = (rings: VectorAreaRing[], scale: number): Building['rings'] => rings.map(({nodes, type}) => ({
	points: nodes.map(({x, y}): Point => [x / scale, y / scale]), isHole: type === VectorAreaRingType.Inner
}));
/** In an outline and in none of its holes */
const isIn = ([x, z]: Point, rings: Building['rings']): boolean =>
	rings.some(({points, isHole}) => !isHole && isInsidePolygon(x, z, points)) && !rings.some(({points, isHole}) => isHole && isInsidePolygon(x, z, points));

/** On how many lines each way a building is looked at */
const Lines = 8;
/** This share of a building has to stand on the grounds: a block around a temple has its middle there too */
const LeastShare = 0.5;
/** The piece of the grounds a tile has ends this far out of it */
const Edge = 8;

/** Most of what the tile can tell of the building stands on its piece of the grounds */
function standsOn({rings, box}: Building, grounds: Building['rings'], side: number): boolean {
	const [x0, x1, z0, z1] = box;
	const spots = Array.from({length: Lines * Lines}, (_, i): Point => [
		x0 + (x1 - x0) * (i % Lines + 0.5) / Lines, z0 + (z1 - z0) * (Math.floor(i / Lines) + 0.5) / Lines
	]).filter(spot => spot.every(v => v > -Edge && v < side + Edge) && isIn(spot, rings));

	return spots.length > 0 && spots.filter(spot => isIn(spot, grounds)).length >= spots.length * LeastShare;
}

function getBuilding(area: VectorArea, scale: number): Building {
	const rings = toRings(area.rings, scale);
	const outer = rings.filter(({isHole}) => !isHole).map(({points}) => points);
	const box = getBox(outer.flat());

	return {
		area, rings, box,
		size: outer.reduce((sum, points) => sum + getSize(points), 0) - rings.filter(({isHole}) => isHole).reduce((sum, {points}) => sum + getSize(points), 0),
		middle: [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2]
	};
}

const has = (name: string | null | undefined, signs: readonly string[]): boolean => !!name && signs.some(sign => name.includes(sign));

/** The map leaves it open what this building is */
const mayBe = ({type, buildingKind, buildingRoofOnly, buildingFoundation, buildingLevels, buildingMinHeight, label}: VectorAreaDescriptor, size: number, rules: TempleRules): boolean =>
	type === 'building' && rules.kinds.includes(buildingKind) && !buildingRoofOnly && !(buildingMinHeight > 0) && !has(label, rules.otherFaiths) &&
	size <= rules.mostArea && (buildingFoundation || buildingLevels <= rules.mostLevels);

/** What is worshipped there fits a temple. Where the map does not say what, the name of the place or else of the building does */
function isOfTemple({religion, name}: Said, building: VectorArea, rules: TempleRules): boolean {
	if (has(name, rules.otherFaiths)) {
		return false;
	}

	const named = religion?.split(';').map(part => part.trim()).filter(Boolean) ?? [];

	return named.length > 0 ? named.every(part => rules.religions.includes(part)) : has(name || building.descriptor.label, rules.names);
}

interface Tile {
	/** From the tile asked about */
	dx: number;
	dy: number;
	scale: number;
	buildings: Building[];
	worship: Worship[];
}

/** One building each, by the name of the object and its middle on its own tile: what is found on any tile is the same for all of them */
type Found = {name: string; middle: Point; tile: Tile}[];

/**
 * A point, by the tile it lies in: that one knows all buildings around it. The smallest building it lies in is the temple, or else the one it
 * stands close beside
 */
function findByPoint(tile: Tile, mark: {x: number; y: number}, rules: TempleRules): Building | null {
	const at: Point = [mark.x / tile.scale, mark.y / tile.scale];
	const close = tile.buildings.filter(({box}) => meets(box, getBox([at]), rules.reach + rules.lead));
	const inside = close.filter(({rings}) => isIn(at, rings));

	if (inside.length > 0) {
		const open = inside.filter(({area, size}) => mayBe(area.descriptor, size, rules));

		// In the part of a shop or a church as well: then it is that one's
		return open.length === inside.length ? open.reduce((a, b) => b.size < a.size ? b : a) : null;
	}

	const near = close.map(building => ({building, distance: Math.min(...building.rings.map(({points}) => getDistance(at, points)))}))
		.filter(({distance}) => distance <= rules.reach + rules.lead).sort((a, b) => a.distance - b.distance);
	const [first, next] = near;

	return first && first.distance <= rules.reach && !(next && next.distance - first.distance < rules.lead) &&
		first.building.size <= rules.mostBeside && mayBe(first.building.area.descriptor, first.building.size, rules) ? first.building : null;
}

/** All that is a temple by what the map says beside the building tag, on these tiles */
function find(tiles: Tile[], rules: TempleRules): Found {
	const found: Found = [];
	const getTile = (dx: number, dy: number): Tile | undefined => tiles.find(tile => tile.dx === dx && tile.dy === dy);
	/** Each place belongs to one tile; those of a tile nobody handed over to the one that was asked */
	const isOf = (tile: Tile, [x, z]: Point): boolean => {
		const side = TileSize / tile.scale;
		const [north, east] = [Math.floor(x / side), Math.floor(z / side)];

		return north === 0 && east === 0 || tile.dx === 0 && tile.dy === 0 && !getTile(east, -north);
	};
	const add = (tile: Tile, {area, middle}: Building): void => void found.push({name: getName(area), middle, tile});
	const grounds = new Map<string, {tile: Tile; building: Building; mark: Worship}[]>();

	for (const tile of tiles) {
		for (const mark of tile.worship) {
			if (mark.type === 'node') {
				if (isOf(tile, [mark.x / tile.scale, mark.y / tile.scale])) {
					const building = findByPoint(tile, mark, rules);

					if (building && isOfTemple(mark.descriptor, building.area, rules)) {
						add(tile, building);
					}
				}

				continue;
			}

			// Each tile has its piece of the grounds, and answers for the buildings that have their middle on that tile
			const rings = toRings(mark.rings, tile.scale);
			const name = getName(mark);
			const box = getBox(rings.flatMap(({points}) => points));
			const inside = tile.buildings.filter(building => meets(building.box, box) && isOf(tile, building.middle) && (getName(building.area) === name || standsOn(building, rings, TileSize / tile.scale)));

			grounds.set(name, (grounds.get(name) ?? []).concat(inside.map(building => ({tile, building, mark}))));
		}
	}

	for (const [name, inside] of grounds) {
		// The grounds of a temple that is mapped as one: the rest are its halls, kitchens and sheds
		if (inside.some(({building}) => isTemple(building.area))) {
			continue;
		}

		const own = inside.filter(({building}) => getName(building.area) === name);
		const open = (own.length > 0 ? own : inside).filter(({building: {area, size}}) => mayBe(area.descriptor, size, rules));

		if (open.length > 0) {
			const {tile, building, mark} = open.reduce((a, b) => b.building.size > a.building.size ? b : a);

			if (isOfTemple(mark.descriptor, building.area, rules)) {
				add(tile, building);
			}
		}
	}

	return found;
}

/** What the neighbours are read for: `getFeaturesOfTypes` of the reader */
export const getTempleTileTypes = (): string[] => ['building', 'placeOfWorship'];

/**
 * The tiles beside this one that have a say in it, as [dx, dy]: where a building that may be a temple, or the grounds of one, goes over the edge.
 * With them in `around`, both tiles that draw a building make the same of it
 */
export function getTempleTilesToAsk({map, y, rules: own}: Omit<TempleOptions, 'around'>): [number, number][] {
	const rules = {...TempleDefaults, ...own};
	const scale = getScale(y);
	const asked = new Map<string, [number, number]>();
	const ask = (rings: VectorAreaRing[], isGrounds: boolean): void => {
		const nodes = rings.flatMap(ring => ring.nodes);
		const [xs, zs] = [nodes.map(n => n.x), nodes.map(n => n.y)];
		// A point that stands beside a building counts too
		const room = rules.reach * scale;
		const isOut = [Math.max(...xs) + room >= TileSize, Math.min(...xs) - room < 0, Math.max(...zs) + room >= TileSize, Math.min(...zs) - room < 0];
		const [north, south, east, west] = isOut;

		for (const dy of [...north ? [-1] : [], 0, ...south ? [1] : []]) {
			for (const dx of [...west ? [-1] : [], 0, ...east ? [1] : []]) {
				// Grounds may go on around the corner of the tile next door
				for (const [i, j] of isGrounds && dx !== 0 && dy === 0 ? [[dx, -1], [dx, 0], [dx, 1]] : isGrounds && dy !== 0 && dx === 0 ? [[-1, dy], [0, dy], [1, dy]] : [[dx, dy]]) {
					if (i !== 0 || j !== 0) {
						asked.set(`${i},${j}`, [i, j]);
					}
				}
			}
		}
	};

	map.areas.forEach(area => mayBe(area.descriptor, 0, rules) && ask(area.rings, false));
	map.worship?.forEach(mark => mark.type === 'area' && ask(mark.rings, true));

	return [...asked.values()];
}

/**
 * The areas of a tile, where the buildings that are temples by the places of worship on the map are of the kind `temple`. To be called before
 * anything is done to them (`planTown`). The same list where there are none; nothing of `map` is changed
 */
export function markTemples({map, y, around = [], rules: own}: TempleOptions): VectorArea[] {
	const rules = {...TempleDefaults, ...own};
	const toTile = ({areas, worship = []}: TempleMap, dx: number, dy: number): Tile => {
		const scale = getScale(y + dy);

		// Only the buildings a mark may be about are looked at: most tiles have few marks, and hundreds of buildings
		const marks = worship.map(mark => getBox(mark.type === 'node' ? [[mark.x / scale, mark.y / scale]] : toRings(mark.rings, scale).flatMap(({points}) => points)));
		const isNear = ({descriptor, rings}: VectorArea): boolean => {
			const box = descriptor.type === 'building' && marks.length > 0 ? getBox(toRings(rings, scale).flatMap(({points}) => points)) : null;

			return box !== null && marks.some(mark => meets(mark, box, rules.reach + rules.lead));
		};

		return {dx, dy, scale, worship, buildings: areas.filter(isNear).map(area => getBuilding(area, scale))};
	};
	const found = find([toTile(map, 0, 0), ...around.map(({dx, dy, map}) => toTile(map, dx, dy))], rules);

	if (found.length === 0) {
		return map.areas;
	}

	const scale = getScale(y);
	const names = new Set(found.map(({name}) => name));
	const areas = map.areas.map(area => {
		if (!names.has(getName(area)) || area.descriptor.type !== 'building') {
			return area;
		}

		const {middle: [x, z]} = getBuilding(area, scale);
		const isThere = found.some(({name, middle, tile}) => name === getName(area) && Math.hypot(
			middle[0] * tile.scale - tile.dy * TileSize - x * scale, middle[1] * tile.scale + tile.dx * TileSize - z * scale
		) < SameMiddle * scale);

		return isThere ? {...area, descriptor: {...area.descriptor, buildingKind: 'temple'}} : area;
	});

	return areas.some((area, i) => area !== map.areas[i]) ? areas : map.areas;
}
