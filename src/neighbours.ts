// What a mapped line or a piece of bare ground really is, judged by what lies around it and not only by its own tag (#43, #78): a "stream"
// between houses is a ditch, a "path" far from any house is a trail, a "service" road on a mole is its concrete. Only a type, how sure it is
// and the sizes that follow come out: how it looks is up to the game.
//
// Two tiles that share a line have to agree about it. So everything is worked out in whole numbers from the pieces a tile has within its
// own square, every judgement looks no further than `getReach`, and the tiles within that reach are asked for (`getTilesToAsk`).
import type {GroundChoices} from './materials.ts';
import type {VectorArea, VectorFeatureCollection, VectorPolyline} from './vector.js';
import {getSurroundings as read, type Shapes} from './neighbours/surroundings.ts';
import {getAskedForLines, getReachOf, judge} from './neighbours/judge.ts';
import {getAskedForBlocks} from './neighbours/blocks.ts';
import {getAskedForGround, layGround} from './neighbours/ground.ts';
import {getLandPlaces, getUnitsPerMeter, type Land} from './neighbours/places.ts';

/**
 * What can be a neighbour. 'building' has its parts with it, 'roadway' is for cars, 'path' is every other way. 'street': the roadways that are not
 * `service` or `track`, 'mainRoad' those from `tertiary` up. 'viaduct': a road or a railway on a bridge. 'basin': the water of a harbour, which is 'water' as well; 'port': its land, 'breakwater' apart.
 * 'grass': also what else the map draws of open ground (rock, a building site)
 */
export type NeighbourKind = 'building' | 'roadway' | 'path' | 'waterway' | 'water' | 'forest' | 'farmland' | 'park' | 'paved' |
	'street' | 'mainRoad' | 'viaduct' | 'basin' | 'port' | 'breakwater' | 'wall' | 'sand' | 'grass';

/** What can speak for or against a type. Each gives 0 to 1. Meters */
export type Clue =
	/** From nothing at `none` meters from the edge of the nearest one up to 1 at `full` */
	{near: NeighbourKind; full: number; none: number} |
	/** How many of them lie within `within` meters: 1 from `full` on. A single farm is not a village */
	{count: NeighbourKind; within: number; full: number} |
	/** On such ground */
	{inside: NeighbourKind} |
	/** Near a loose end of such a line that stops beside a road: it goes on in a pipe. The tiles leave out what is under the ground */
	{pipeUnder: NeighbourKind; within: number; none: number} |
	/** In a block, or on a road with them on both sides, the `BlockRule` of this name says yes to. That rule has to be among those given */
	{block: string} |
	/** On a strip with one of the first on this side and one of `and` right across: up to `full` meters wide 1, from `none` on nothing */
	{between: NeighbourKind; and: readonly NeighbourKind[]; full: number; none: number} |
	LineClue;

/** Only of a line */
export type LineClue =
	/** The map calls it one of these, as in `judged` */
	{called: readonly string[]} |
	/** As `near`, but only one that runs the same way, or right over it: a road that crosses does not count */
	{along: NeighbourKind; full: number; none: number} |
	/** The line goes on straight for `within` meters both ways, up to where it forks: 1 if it turns by `full` degrees on the average, nothing from `none` on */
	{straight: 'line'; within: number; full: number; none: number} |
	/** The land within `within` meters is flat: 1 if its highest place is up to `full` meters over its lowest, nothing from `none` on. Nothing where the land is not known, see `measureLand` */
	{flat: 'land'; within: number; full: number; none: number};

/** One reason for (or, with a negative weight, against) the first type: a clue, times `weight`. `all`: several that have to come together, the weakest counts. `name`: for `adjustRules` */
export type Evidence = {weight: number; name?: string} & (Clue | {all: readonly (Clue & {name?: string})[]});

/** What a line gets with its type. `width` only where the map gives none */
export interface JudgedType {
	type: string;
	width?: number;
	/** Meters of water in it */
	waterDepth?: number;
	/** What it is made of, a name of `MaterialNames` */
	material?: string;
	/** No way of its own but a part of that ground: no lanes, no paint, nothing that stands along a road. `layQuays` lays it with the rest */
	partOf?: 'quay';
	/** Left as the map has it, without `judged` */
	isAsMapped?: boolean;
}

/** What can be said of a place that is on no line */
export type PlaceClue = Exclude<Clue, {pipeUnder: NeighbourKind} | LineClue>;
export type PlaceEvidence = {weight: number; name?: string} & PlaceClue;

export interface NeighbourRule {
	name: string;
	/** The lines it is about: their kind, and the class the map gives them (`waterwayType`, `pathClass` or `roadClass`) */
	kind: 'waterway' | 'path' | 'roadway';
	/** It is about what lies near one of these: nothing else is looked at. Left out: everything is */
	needs?: readonly NeighbourKind[];
	/** A tile with none of `needs` on it asks those around only beside one of these, where there can be one just over the edge */
	hints?: readonly NeighbourKind[];
	judged: readonly string[];
	/** The map says it already: 1 is the first type, 0 the second. They keep their tag and have a say in what is joined to them */
	tagged?: Readonly<Record<string, 0 | 1>>;
	/** Wider ones are left alone. Meters */
	maxWidth?: number;
	/** Those with a `surface` tag are left alone */
	isSurfaceTrusted?: boolean;
	evidence: readonly Evidence[];
	/** A place is judged with what lies so many meters up and down the line, the near more than the far */
	window: number;
	/** So much of the second type, or less, goes with the first where that is on both sides of it, or on one and the line ends on the other. Meters, none when left out */
	stub?: number;
	/** The first type from this sum on, the second below it */
	threshold: number;
	first: JudgedType;
	second: JudgedType;
}

/** What bare ground is: land the map says nothing about */
export interface GroundRule {
	name: string;
	kind: 'ground';
	/** As in `NeighbourRule` */
	needs: readonly NeighbourKind[];
	hints?: readonly NeighbourKind[];
	/** Only so near to one of these. Meters */
	beside: {kind: NeighbourKind; within: number};
	/** Not across one of these from there: the middle of a line, or the edge of an area, also where the way ends at it */
	stoppedBy?: readonly NeighbourKind[];
	evidence: readonly PlaceEvidence[];
	/** Such ground from this sum on */
	threshold: number;
	first: JudgedType;
	/** It is asked for at the corners of so many squares a side of the tile, a power of two: 128 when left out, 4.4 m in Taiwan */
	squares?: number;
	/** Smaller pieces are left out. Square meters, 6 when left out */
	minSize?: number;
	/** The edge wanders by up to so many meters, as that of natural ground does, and breaks up over half of that. Where a street or water ends it, it stays there. Left out: 0 */
	rough?: number;
}

/** What is said of a block: by what lies along its edge, or how much of it is land of a port. 0 to 1, from `full` on 1, times `weight` */
export type BlockEvidence = {weight: number; full: number; name?: string} & ({edge: NeighbourKind} | {inside: 'port'});

/**
 * Bare ground that is one piece, cut out by water, walls, streets, walks, houses and all the map draws, and is the same from edge to edge (#87).
 * What is wider than it may be is left to the other rules
 */
export interface BlockRule {
	name: string;
	kind: 'block';
	/** As in `NeighbourRule`. Of `hints` only what reaches the edge of the tile. A block that goes on to a tile with neither is left alone */
	needs: readonly NeighbourKind[];
	hints?: readonly NeighbourKind[];
	/** To the north and to the east, meters: less than 500, as nobody looks further than the next tile. And square meters */
	maxSpan: number;
	maxSize: number;
	/** Service roads and tracks cut it as streets do. Left out: they run on it */
	isCutByLanes?: boolean;
	evidence: readonly BlockEvidence[];
	threshold: number;
	first: JudgedType;
	minSize?: number;
}

/** What is said of a scrap: how much of its edge runs along that. `quay`: the concrete `layQuays` has laid by then. 0 to 1, from `full` on 1, times `weight` */
export type ScrapEvidence = {weight: number; full: number; name?: string; edge: NeighbourKind | 'quay'};

/**
 * A small piece of bare ground that was left over between what is laid and what the map draws (#152): it goes with the ground most of its edge
 * runs along. For `layQuays`, as only that knows where the concrete ends. What lies at the edge of a tile is left alone on both sides of it
 */
export interface ScrapRule {
	name: string;
	kind: 'scrap';
	/** Square meters */
	maxSize: number;
	/** Of a strip as long and as large as it is. Meters */
	maxWidth: number;
	evidence: readonly ScrapEvidence[];
	threshold: number;
	first: JudgedType;
}

export type Rule = NeighbourRule | GroundRule | BlockRule | ScrapRule;

/** What `typeLines` adds to the descriptor of a line, and `typeGround` to that of an area */
export interface Judgement extends JudgedType {
	rule: string;
	/** 0 to 1: how far from the other answer */
	confidence: number;
}

/** What one tile has to say as a neighbour. Plain data, much smaller than the tile */
export interface Surroundings {
	readonly shapes: object;
}

/** A stream among houses, along streets and in pipes is a concrete ditch; in the hills it stays a stream */
export const waterwayRule: NeighbourRule = {
	name: 'waterway', kind: 'waterway', judged: ['stream'], tagged: {ditch: 1, drain: 1}, maxWidth: 4,
	evidence: [
		{near: 'building', full: 10, none: 50, weight: 0.5},
		{count: 'building', within: 60, full: 5, weight: 0.35},
		// Alone not enough: roads in the hills run along streams, and cross them
		{near: 'roadway', full: 3, none: 15, weight: 0.25},
		{pipeUnder: 'roadway', within: 10, none: 50, weight: 0.25},
		{inside: 'forest', weight: -0.3}
	],
	window: 50, threshold: 0.45,
	first: {type: 'ditch', width: 1.2, waterDepth: 0.2},
	second: {type: 'stream'}
};

/** A drain beside a road: along a main one or under a viaduct, straight, on flat land. In the hills roads run along streams as well (#171) */
const StraightAndFlat = [{straight: 'line', within: 60, full: 20, none: 50}, {flat: 'land', within: 60, full: 4, none: 9}] as const;

/** `waterwayRule` that also knows the drains along roads far from any house (#171). In the place of the other. Needs `measureLand` */
export const roadDrainRule: NeighbourRule = {
	...waterwayRule, name: 'roadDrain', tagged: {ditch: 1, drain: 1, canal: 1}, evidence: [
		...waterwayRule.evidence,
		{name: 'mainRoad', all: [{along: 'mainRoad', full: 20, none: 50}, ...StraightAndFlat], weight: 0.9},
		{name: 'viaduct', all: [{along: 'viaduct', full: 5, none: 15}, ...StraightAndFlat], weight: 0.9}
	], stub: 30
};

/** What the map calls a ditch or a drain is one of concrete near roads and houses, and one of earth out in the fields (#171) */
export const mappedDrainRule: NeighbourRule = {
	name: 'mappedDrain', kind: 'waterway', judged: ['ditch', 'drain'], maxWidth: 4,
	evidence: [
		{near: 'building', full: 15, none: 60, weight: 0.5},
		{count: 'building', within: 60, full: 4, weight: 0.3},
		{near: 'roadway', full: 5, none: 25, weight: 0.5},
		{inside: 'forest', weight: -0.3}
	],
	window: 50, stub: 30, threshold: 0.35,
	first: {type: 'ditch', width: 1.2, waterDepth: 0.2},
	second: {type: 'earthDitch'}
};

/**
 * A canal, and a wider drain, is a channel between upright walls with water in it (#171). Where the map draws its water as an area the line
 * is left alone. After `mappedDrainRule`, which has the narrow ones
 */
export const channelRule: NeighbourRule = {
	name: 'channel', kind: 'waterway', judged: ['canal', 'ditch', 'drain'], maxWidth: 12,
	evidence: [
		{called: ['canal', 'ditch', 'drain'], weight: 1},
		{near: 'water', full: 1, none: 6, weight: -1}
	],
	window: 12, threshold: 0.5,
	first: {type: 'channel', width: 4, waterDepth: 0.5},
	second: {type: 'canal', isAsMapped: true}
};

/** `highway=path` without a surface: paved between houses, bare earth out in the land */
export const pathRule: NeighbourRule = {
	name: 'path', kind: 'path', judged: ['path'], isSurfaceTrusted: true,
	evidence: [
		{near: 'building', full: 12, none: 45, weight: 0.5},
		{count: 'building', within: 60, full: 5, weight: 0.4},
		{near: 'roadway', full: 2, none: 15, weight: 0.2},
		{inside: 'park', weight: 0.5},
		{inside: 'paved', weight: 0.6},
		{inside: 'forest', weight: -0.3}
	],
	window: 40, threshold: 0.35,
	first: {type: 'paved'},
	second: {type: 'trail', material: 'soil'}
};

/** What `typeLines` goes by when it is not told: as it has always been. The others are in `getSurroundingRules` */
export const neighbourRules: readonly NeighbourRule[] = Object.freeze([waterwayRule, pathRule]);

/** Land between the basin of a harbour and the sea or a breakwater: a mole */
const Mole = {between: 'basin', and: ['water', 'breakwater'], full: 35, none: 55} as const;

/** A `service` road without a surface on a mole, a quay or a port is no road of asphalt: it is part of the concrete */
export const wharfRoadRule: NeighbourRule = {
	name: 'wharfRoad', kind: 'roadway', judged: ['service', 'track'], needs: ['basin', 'port', 'breakwater'], hints: ['water'], isSurfaceTrusted: true,
	evidence: [
		{name: 'mole', ...Mole, weight: 0.6},
		{name: 'basin', near: 'basin', full: 8, none: 25, weight: 0.5},
		{name: 'port', inside: 'port', weight: 0.6},
		{name: 'onBreakwater', inside: 'breakwater', weight: 0.5},
		{name: 'breakwater', near: 'breakwater', full: 4, none: 12, weight: 0.4},
		// The lanes of a car park are its asphalt
		{name: 'paved', inside: 'paved', weight: -0.6},
		{name: 'forest', inside: 'forest', weight: -0.4}
	],
	window: 30, threshold: 0.4,
	first: {type: 'wharf', material: 'concrete', partOf: 'quay'},
	second: {type: 'road', isAsMapped: true}
};

/** The ground of a mole from edge to edge. Along any basin `layQuays` has the first 10 m anyway */
export const wharfRule: GroundRule = {
	name: 'wharf', kind: 'ground', needs: ['basin'], hints: ['water', 'breakwater'], beside: {kind: 'basin', within: 55}, stoppedBy: ['street', 'path'],
	evidence: [
		{name: 'mole', ...Mole, weight: 0.6},
		{name: 'basin', near: 'basin', full: 5, none: 30, weight: 0.4},
		{name: 'park', inside: 'park', weight: -0.4},
		{name: 'forest', inside: 'forest', weight: -0.5}
	],
	threshold: 0.5, squares: 64, first: {type: 'wharf', material: 'concrete', partOf: 'quay'}
};

/** Shingle between a road and the sea (tin-apocalypse#780). The tiles do not tell the sea from a pond, or a beach from a cliff: `isAllowed` has to */
export const shoreRule: GroundRule = {
	name: 'shore', kind: 'ground', needs: ['water'], beside: {kind: 'water', within: 26},
	// Where the nearest water is a basin there is a quay, and no shore behind it
	stoppedBy: ['roadway', 'basin'],
	evidence: [
		{name: 'water', near: 'water', full: 14, none: 26, weight: 0.5},
		{name: 'road', near: 'roadway', full: 50, none: 65, weight: 0.4},
		{name: 'port', inside: 'port', weight: -1}
	],
	threshold: 0.65, first: {type: 'shore', material: 'gravel'}
};

/** Between houses that stand close together. One house in the fields has none */
export const yardRule: GroundRule = {
	name: 'yard', kind: 'ground', needs: ['building'], beside: {kind: 'building', within: 8}, stoppedBy: ['roadway'],
	evidence: [
		{name: 'gap', count: 'building', within: 8, full: 2, weight: 0.6},
		{name: 'house', near: 'building', full: 2, none: 8, weight: 0.3},
		{name: 'village', count: 'building', within: 50, full: 6, weight: 0.3},
		{name: 'park', inside: 'park', weight: -0.6},
		{name: 'farmland', inside: 'farmland', weight: -0.6},
		{name: 'forest', inside: 'forest', weight: -0.6}
	],
	threshold: 0.9, squares: 256, first: {type: 'yard', material: 'concrete'}
};

/** Along a wood, away from houses and roads, its floor goes on a little */
export const woodsideRule: GroundRule = {
	name: 'woodside', kind: 'ground', needs: ['forest'], beside: {kind: 'forest', within: 10}, stoppedBy: ['roadway'],
	evidence: [
		{name: 'forest', near: 'forest', full: 2, none: 10, weight: 1},
		{name: 'house', near: 'building', full: 5, none: 15, weight: -0.6},
		{name: 'road', near: 'roadway', full: 2, none: 8, weight: -0.4}
	],
	threshold: 0.5, first: {type: 'woodside', material: 'forest_floor'}
};

/** The ground between a basin and the first street behind it is one piece of concrete, whatever its size up to a few hundred meters (#87) */
export const harbourRule: BlockRule = {
	name: 'harbour', kind: 'block', needs: ['basin', 'port', 'breakwater'], maxSpan: 400, maxSize: 80000,
	evidence: [
		{name: 'basin', edge: 'basin', full: 0.1, weight: 0.6},
		{name: 'port', inside: 'port', full: 0.5, weight: 0.6},
		{name: 'breakwater', edge: 'breakwater', full: 0.2, weight: 0.3},
		{name: 'forest', edge: 'forest', full: 0.4, weight: -0.5},
		{name: 'farmland', edge: 'farmland', full: 0.3, weight: -0.5},
		{name: 'sand', edge: 'sand', full: 0.2, weight: -0.5}
	],
	threshold: 0.45, first: {type: 'wharf', material: 'concrete', partOf: 'quay'}
};

/** Where the service roads let such a block run out into the land, it ends at them */
export const harbourSideRule: BlockRule = {...harbourRule, name: 'harbourSide', isCutByLanes: true};

/** `wharfRule` for a wider mole, and up to a wall on it as well. In the place of the other */
export const moleRule: GroundRule = {
	...wharfRule, name: 'mole', evidence: [
		{name: 'mole', between: 'basin', and: ['water', 'breakwater', 'wall'], full: 45, none: 70, weight: 1},
		{name: 'park', inside: 'park', weight: -0.6},
		{name: 'forest', inside: 'forest', weight: -0.6}
	], beside: {kind: 'basin', within: 65}
};

/** What these leave because it goes on along the coast for too long: between a basin and the street, the houses or the other water behind it */
export const apronRule: GroundRule = {
	name: 'apron', kind: 'ground', needs: ['basin'], hints: ['water', 'breakwater'], beside: {kind: 'basin', within: 70}, stoppedBy: ['roadway', 'path'],
	evidence: [
		{name: 'strip', between: 'basin', and: ['roadway', 'building', 'paved', 'wall', 'basin', 'water', 'breakwater'], full: 45, none: 75, weight: 1},
		{name: 'park', inside: 'park', weight: -0.6},
		{name: 'forest', inside: 'forest', weight: -0.6}
	],
	threshold: 0.5, squares: 64, first: {type: 'wharf', material: 'concrete', partOf: 'quay'}
};

/** `wharfRoadRule` that also knows the blocks of `harbourRule`: a road without a surface on one is a part of it. In the place of the other */
export const harbourRoadRule: NeighbourRule = {
	...wharfRoadRule, name: 'harbourRoad', evidence: [
		{name: 'harbour', block: 'harbour', weight: 0.8}, {name: 'harbourSide', block: 'harbourSide', weight: 0.8}, ...wharfRoadRule.evidence
	]
};

/**
 * Wedges and teeth between the concrete of a quay and a road, and holes in it. A strip along a house is the ground of the house, and one with
 * the water on its other side is a beach
 */
export const quayScrapRule: ScrapRule = {
	name: 'quayScrap', kind: 'scrap', maxSize: 300, maxWidth: 4,
	evidence: [
		{name: 'quay', edge: 'quay', full: 1, weight: 1},
		{name: 'building', edge: 'building', full: 0.3, weight: -0.5},
		{name: 'sand', edge: 'sand', full: 0.2, weight: -0.5},
		{name: 'water', edge: 'water', full: 0.3, weight: -0.25}
	],
	// Quay all along one side of a strip is a bit less than half of its edge
	threshold: 0.4, first: {type: 'wharf', material: 'concrete', partOf: 'quay'}
};

const allRules: readonly Rule[] = Object.freeze([
	waterwayRule, pathRule, wharfRoadRule, harbourRule, harbourSideRule, wharfRule, moleRule, apronRule, shoreRule, yardRule, woodsideRule, harbourRoadRule, quayScrapRule,
	roadDrainRule, mappedDrainRule, channelRule
]);

/** All the rules there are, for lines, for ground and for scraps of it (those go to `layQuays`). More can come: a game names those it wants. Of two about the same thing the first counts */
export function getSurroundingRules(): readonly Rule[] {
	return allRules;
}

/** Other numbers for a rule, by its name; for a piece of evidence by the name that has, or what it is about (`building` for `{near: 'building'}`), and `viaduct.flat` for one of several that come together */
export type RuleChanges = Readonly<Record<string, Partial<Record<'threshold' | 'window' | 'stub' | 'maxWidth' | 'squares' | 'minSize' | 'rough' | 'maxSpan' | 'maxSize' | 'within' | 'width' | 'waterDepth', number>> & {
	evidence?: Readonly<Record<string, Partial<Record<'weight' | 'full' | 'none' | 'within', number>>>>;
}>>;

const RuleNumbers = ['threshold', 'window', 'stub', 'maxWidth', 'squares', 'minSize', 'rough', 'maxSpan', 'maxSize', 'within', 'width', 'waterDepth', 'evidence'];

type AnyEvidence = Evidence | BlockEvidence | ScrapEvidence;

const getEvidenceName = (one: AnyEvidence | Clue & {name?: string}): string =>
	one.name ?? ('edge' in one ? one.edge : 'block' in one ? one.block : 'near' in one ? one.near : 'along' in one ? one.along : 'count' in one ? `${one.count}Count` :
	'inside' in one ? one.inside : 'called' in one ? 'called' : 'pipeUnder' in one ? 'pipe' : 'straight' in one ? 'straight' : 'flat' in one ? 'flat' : 'all' in one ? 'all' : one.between);

/** With the clues of `all`, as `<name>.<clue>` */
const getNamed = (evidence: readonly AnyEvidence[]): [string, object][] => evidence.flatMap(one => [
	[getEvidenceName(one), one], ...('all' in one ? one.all.map((clue): [string, object] => [`${getEvidenceName(one)}.${getEvidenceName(clue)}`, clue]) : [])
]);

/** The rules with some of their numbers changed: what a game has in its settings. Throws at a name or a number there is not, so a slip does not go unseen */
export function adjustRules<T extends Rule>(rules: readonly T[], changes: RuleChanges): T[] {
	const check = (name: string, value: unknown): void => {
		if (typeof value !== 'number' || !Number.isFinite(value)) {
			throw new Error(`Rule ${name} needs a number`);
		}
	};

	Object.keys(changes).filter(name => !rules.some(rule => rule.name === name)).forEach(name => {
		throw new Error(`There is no rule ${name}`);
	});

	return rules.map(rule => {
		const {evidence: others = {}, within, width, waterDepth, ...rest} = changes[rule.name] ?? {};

		Object.entries({...rest, ...(within !== undefined && {within}), ...(width !== undefined && {width}), ...(waterDepth !== undefined && {waterDepth})})
			.forEach(([key, value]) => check(`${rule.name}.${key}`, value));
		Object.keys(rest).filter(key => !RuleNumbers.includes(key)).forEach(key => {
			throw new Error(`Rule ${rule.name} has no ${key}`);
		});
		Object.entries(others).forEach(([name, values]) => {
			const one = getNamed(rule.evidence).find(([own]) => own === name)?.[1];

			if (!one) {
				throw new Error(`Rule ${rule.name} has no evidence ${name}`);
			}

			Object.entries(values).forEach(([key, value]) => {
				if (!(key in one)) {
					throw new Error(`Evidence ${rule.name}.${name} has no ${key}`);
				}

				check(`${rule.name}.${name}.${key}`, value);
			});
		});

		return {
			...rule, ...rest, ...(rule.kind === 'ground' && within !== undefined && {beside: {...rule.beside, within}}),
			first: {...rule.first, ...(width !== undefined && {width}), ...(waterDepth !== undefined && {waterDepth})},
			evidence: (rule.evidence as readonly AnyEvidence[]).map(one => ({
				...one, ...others[getEvidenceName(one)],
				...('all' in one && {all: one.all.map(clue => ({...clue, ...others[`${getEvidenceName(one)}.${getEvidenceName(clue)}`]}))})
			}))
		} as T;
	});
}

/** The `type` tags to read of a tile that is only a neighbour, for `getFeaturesOfTypes`: everything a `NeighbourKind` is made of */
export function getNeighbourTileTypes(): string[] {
	return [
		'building', 'path', 'waterway', 'water', 'forest', 'scrub', 'farmland', 'garden', 'fairway', 'pitch', 'playground', 'dogPark', 'parking', 'bridge',
		'apron', 'pier', 'harbourBasin', 'harbourLand', 'wall', 'sand', 'rock', 'grass', 'construction', 'brownfield', 'helipad'
	];
}

/** `map`: a tile of zoom 16 as a `VectorReader` gives it, with its nodes moved to Mercator meters, x to the north, y to the east */
export function getSurroundings(map: Pick<VectorFeatureCollection, 'polylines' | 'areas'>): Surroundings {
	return {shapes: read(map)};
}

/** How far a rule looks, in meters */
export function getReach(rule: Rule): number {
	return getReachOf(rule);
}

const isForLines = (rule: Rule): rule is NeighbourRule => rule.kind !== 'ground' && rule.kind !== 'block' && rule.kind !== 'scrap';
const isForBlocks = (rule: Rule): rule is BlockRule => rule.kind === 'block';

/** Which of the eight tiles around are needed, as [x, y] steps of the tile numbers; none when there is nothing to judge near that side */
export function getTilesToAsk(own: Surroundings, tileY: number, rules: readonly Rule[] = neighbourRules): [number, number][] {
	const shapes = own.shapes as Shapes;
	const asked = [getAskedForLines(shapes, tileY, rules.filter(isForLines))];

	for (const rule of rules) {
		if (isForBlocks(rule)) {
			asked.push(getAskedForBlocks(rule, shapes, getUnitsPerMeter(tileY)));
		} else if (rule.kind === 'ground') {
			asked.push(getAskedForGround(rule, shapes, getUnitsPerMeter(tileY)));
		}
	}

	// In the order of the rows, each once
	return asked[0].concat(asked.slice(1).flat().filter(([dx, dy], i, all) =>
		![...asked[0], ...all.slice(0, i)].some(other => other[0] === dx && other[1] === dy)));
}

/** How high the land is around the lines of a tile, from `measureLand` */
export interface MeasuredLand {
	readonly heights: object;
}

/**
 * The heights the rules for lines go by; null where none does, or there is nothing to judge. Tiles agree as long as the heights are those of the land
 * itself, without what roads and houses change about it. `getHeights`: takes x (north) and z (east) in turn, in the coordinates of the tile,
 * also some way out of it; NaN for not known
 */
export async function measureLand(
	own: Surroundings, tileY: number, rules: readonly Rule[], getHeights: (positions: Float64Array) => Promise<ArrayLike<number>>
): Promise<MeasuredLand | null> {
	const land = await getLandPlaces(own.shapes as Shapes, tileY, rules.filter(isForLines), getHeights);

	return land && {heights: land};
}

export interface NeighbourTile {
	/** Steps of the tile numbers, as `getTilesToAsk` gives them */
	dx: number;
	dy: number;
	surroundings: Surroundings;
}

const toShapes = (around: readonly NeighbourTile[]): {dx: number; dy: number; shapes: Shapes}[] =>
	around.map(({dx, dy, surroundings}) => ({dx, dy, shapes: surroundings.shapes as Shapes}));

/**
 * The lines of a tile, cut where their type changes, with `descriptor.judged` on those a rule is about, and the width and `material`
 * that go with it. Lines no rule is about are the same objects as before, and so is the whole list if there is none.
 * A tile around that is missing is taken for empty land. Rules for ground are left out.
 * `choices`: the game's table; a line that is in it is left alone, as it says what that is made of.
 * `land`: of `measureLand`. Without it no land counts as flat.
 */
export function typeLines(
	map: Pick<VectorFeatureCollection, 'polylines' | 'areas'>, tileY: number, around: readonly NeighbourTile[] = [],
	{rules = neighbourRules, own = getSurroundings(map), choices = {}, land = null}:
	{rules?: readonly Rule[]; own?: Surroundings; choices?: GroundChoices; land?: MeasuredLand | null} = {}
): VectorPolyline[] {
	return judge(map.polylines, own.shapes as Shapes, tileY, toShapes(around), rules.filter(isForLines), ({osmReference}) =>
		!!osmReference && Object.prototype.hasOwnProperty.call(choices, `${osmReference.type === 3 ? 'relation' : 'way'}/${osmReference.id}`), rules.filter(isForBlocks), land?.heights as Land | undefined);
}

/**
 * Areas to add for ground the map says nothing about, one or more for each rule that finds some: `type: 'ground'` with a `material`, which
 * `createAreas` draws under all the map has, or land of a harbour for `layQuays` where the rule says `partOf: 'quay'`. Nothing in them is water
 * or on what the map draws. `isAllowed`: what only the game knows of a place, in units of the tile (x to the north, y to the east).
 * Call it with the map as it came, as `typeLines`.
 */
export function typeGround(
	map: Pick<VectorFeatureCollection, 'polylines' | 'areas'>, tileY: number, around: readonly NeighbourTile[] = [],
	{rules, own = getSurroundings(map), isAllowed}: {rules: readonly Rule[]; own?: Surroundings; isAllowed?: (rule: string, x: number, y: number) => boolean}
): VectorArea[] {
	return layGround(map, own.shapes as Shapes, tileY, toShapes(around), rules, isAllowed);
}
