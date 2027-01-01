// What a road or a piece of ground is made of. Only names come out: pictures, their size and how they are drawn stay with
// the game. No imports and no module state, so the page and a worker always get the same answer for the same input.
// The path table and the rules come from the streets.gl map code as tin-apocalypse changed it, see NOTICE.

/** Every material code there is. Codes are only ever added, never renamed or removed */
export const MaterialNames = Object.freeze([
	'asphalt', 'concrete', 'paving_stones', 'cobblestone', 'dirt', 'sand', 'gravel', 'wood', 'rock', 'grass', 'soil',
	'manicured_grass', 'garden', 'forest_floor', 'farmland', 'water', 'pitch', 'cycleway', 'helipad'
] as const);
export type MaterialName = typeof MaterialNames[number];

/** The codes a game may give to one object of its own */
export const ChoiceNames = Object.freeze(
	['paving_stones', 'concrete', 'asphalt', 'cobblestone', 'grass', 'soil', 'sand', 'rock'] as const);
export type ChoiceName = typeof ChoiceNames[number];
/** "way/123" or "relation/123" -> material */
export type GroundChoices = Record<string, ChoiceName>;

export type PathType = 'roadway' | 'footway' | 'cycleway';
export type PathMaterial = 'asphalt' | 'concrete' | 'dirt' | 'sand' | 'gravel' | 'cobblestone' | 'wood';

/** The kind of object asked about: a line that is drawn as a path, or an area */
export type GroundKind =
	PathType | 'runway' | 'railway' | 'tramway' |
	'pavement' | 'asphalt' | 'roadwayArea' | 'roadwayIntersection' | 'quay' | 'water' | 'pitch' | 'manicuredGrass' |
	'garden' | 'construction' | 'buildingConstruction' | 'grass' | 'rock' | 'sand' | 'farmland' | 'helipad' |
	'shrubbery' | 'forest' | 'harbour' | 'building' | 'buildingPart' |
	/** Made of what its neighbours say, see `typeGround` */
	'ground';

export interface GroundQuery {
	kind: GroundKind;
	/** The tags of the object as the map has them: `surface`, and for a path its highway class as `pathType` or `highway` */
	tags?: Readonly<Record<string, unknown>>;
	/** "way/123"; leave out if the object cannot be named */
	object?: string | null;
	/** The game's table, handed over every time. Entries that are not valid are ignored */
	choices?: Readonly<Record<string, string>> | null;
	/**
	 * For a footway or roadway: the material its line already has (`getPathParams(...).material`), or null for none.
	 * Left out: a roadway reads it from the highway class in `tags`; a footway has none, as in vector tiles
	 */
	pathMaterial?: PathMaterial | null;
	/** A `roadwayIntersection` only: what the roads that meet there are made of */
	intersectionMaterial?: 'asphalt' | 'concrete' | 'cobblestone' | null;
}

/** Which of the three picked the material */
export type GroundBasis = 'object' | 'surface' | 'default';

export interface GroundAnswer {
	/** null: this kind has no ground of its own */
	material: MaterialName | null;
	basis: GroundBasis;
}

const has = (object: object, key: unknown): key is string =>
	typeof key === 'string' && Object.prototype.hasOwnProperty.call(object, key);

// What the surface tag says, for the table of paths. paving_stones is cobblestone here; classifyGround puts it back
const Surfaces: Record<string, PathMaterial> = {
	asphalt: 'asphalt', unpaved: 'dirt', paved: 'asphalt', ground: 'dirt', concrete: 'concrete',
	paving_stones: 'cobblestone', gravel: 'dirt', dirt: 'dirt', grass: 'dirt', compacted: 'dirt', sand: 'sand',
	sett: 'cobblestone', fine_gravel: 'dirt', wood: 'wood', cobblestone: 'cobblestone', earth: 'dirt',
	pebblestone: 'cobblestone'
};

interface Highway {
	type: PathType;
	material: PathMaterial;
	lanes: number;
	/** One-way half of a main road with no lanes tag: still two lanes, not one */
	onewayLanes?: number;
	width?: number;
	/** Width only vector tiles use; Overpass tags leave this class without one */
	vectorTileWidth?: number;
	marked?: boolean;
}

const road = (lanes: number, extra: Partial<Highway> = {}): Highway =>
	({type: 'roadway', material: 'asphalt', lanes, marked: true, ...extra});
const main = road(2, {onewayLanes: 2}), link = road(1);
const path = (type: PathType, extra: Partial<Highway> = {}): Highway => ({type, material: 'dirt', lanes: 1, ...extra});

const Highways: Record<string, Highway> = {
	residential: road(2), service: road(2, {marked: false}), track: road(1, {material: 'dirt', marked: false}),
	unclassified: road(2), tertiary: main, secondary: main, primary: main, living_street: road(2, {marked: false}),
	trunk: main, motorway: main, motorway_link: link, trunk_link: link, primary_link: link, secondary_link: link,
	tertiary_link: link, busway: link, raceway: road(1, {width: 6, marked: false}),
	footway: path('footway'), path: path('footway'), steps: path('footway'),
	pedestrian: path('footway', {vectorTileWidth: 8}), cycleway: path('cycleway')
};

export interface PathParams {
	type: PathType;
	material: PathMaterial;
	defaultLanes: number;
	defaultWidth?: number;
	defaultIsMarked: boolean;
}

export interface VectorTilePathParams extends PathParams {
	defaultOnewayLanes?: number;
}

const materialOf = (surface: unknown, highway: Highway): PathMaterial =>
	has(Surfaces, surface) ? Surfaces[surface] : highway.material;

/** A path of a vector tile (`pathType`, `surface`); null for a class that is not drawn */
export function getPathParams(tags: Readonly<Record<string, unknown>>): VectorTilePathParams | null {
	if (!has(Highways, tags.pathType)) return null;
	const h = Highways[tags.pathType];
	return {
		type: h.type, material: materialOf(tags.surface, h), defaultLanes: h.lanes, defaultOnewayLanes: h.onewayLanes,
		defaultWidth: h.vectorTileWidth ?? h.width, defaultIsMarked: h.marked ?? true
	};
}

/** The same for Overpass tags (`highway`, `surface`) */
export function getPathParamsFromTags(tags: Readonly<Record<string, unknown>>): PathParams | null {
	if (!has(Highways, tags.highway)) return null;
	const h = Highways[tags.highway];
	return {
		type: h.type, material: materialOf(tags.surface, h), defaultLanes: h.lanes, defaultWidth: h.width,
		defaultIsMarked: h.marked ?? true
	};
}

const isObjectName = (name: string): boolean => /^(way|relation)\/\d+$/.test(name);
const isChoice = (name: unknown): name is ChoiceName => (ChoiceNames as readonly unknown[]).includes(name);

/** A game's raw setting -> the valid entries of it. Anything that is not "way/123": "concrete" (a ChoiceName) is left out */
export function parseGroundChoices(raw: unknown): GroundChoices {
	return Object.fromEntries(Object.entries(raw ?? {}).filter(
		(entry): entry is [string, ChoiceName] => isObjectName(entry[0]) && isChoice(entry[1])));
}

/** The surface tags that pick a material by themselves */
const TaggedSurfaces: readonly unknown[] = ['paving_stones', 'concrete', 'asphalt'];
/** Water keeps its own, and rails are not ground */
const NoChoice: readonly GroundKind[] = ['water', 'railway', 'tramway'];

/** The usual material of each kind of area; a kind that is not here and not a path has none */
const AreaMaterials: Partial<Record<GroundKind, MaterialName>> = {
	pavement: 'paving_stones', asphalt: 'asphalt', roadwayArea: 'asphalt', roadwayIntersection: 'asphalt',
	quay: 'concrete', water: 'water', pitch: 'pitch', manicuredGrass: 'manicured_grass', garden: 'garden',
	construction: 'soil', buildingConstruction: 'soil', grass: 'grass', rock: 'rock', sand: 'sand',
	farmland: 'farmland', helipad: 'helipad', shrubbery: 'forest_floor'
};
/** Paved areas, whose surface tag picks the material. A court, a lawn or water keeps its own */
const TaggedAreas: readonly GroundKind[] = ['pavement', 'asphalt', 'roadwayArea', 'roadwayIntersection', 'quay'];

/** In this order: the game's choice for this very object, then the surface tag, then the usual material of the kind */
export function classifyGround({kind, tags = {}, object, choices, pathMaterial, intersectionMaterial}: GroundQuery): GroundAnswer {
	if (object && choices && has(choices, object) && isObjectName(object) && !NoChoice.includes(kind)) {
		const chosen = choices[object];
		if (isChoice(chosen)) return {material: chosen, basis: 'object'};
	}

	const surface = tags.surface, isTag = TaggedSurfaces.includes(surface);
	let usual: MaterialName | null;

	switch (kind) {
		case 'footway': {
			// Everything but wood and asphalt is paved with bricks. Vector tiles give a footway no material of its own, so
			// its tags alone never make it wood: only a material the caller passes does
			if (isTag) return {material: surface as MaterialName, basis: 'surface'};
			usual = pathMaterial === 'wood' || pathMaterial === 'asphalt' ? pathMaterial : 'paving_stones';
			break;
		}
		case 'roadway': {
			// Asphalt and concrete come out of the table of paths already; only bricks change it
			let own = pathMaterial;
			if (own === undefined) {
				const highway = tags.pathType ?? tags.highway;
				own = has(Highways, highway) && Highways[highway].type === 'roadway' ? materialOf(surface, Highways[highway]) : null;
			}
			if (surface === 'paving_stones' || (isTag && own === surface)) return {material: surface as MaterialName, basis: 'surface'};
			usual = own;
			break;
		}
		case 'cycleway': usual = 'cycleway'; break;
		case 'runway': usual = 'asphalt'; break;
		default:
			if (TaggedAreas.includes(kind) && isTag) return {material: surface as MaterialName, basis: 'surface'};
			usual = kind === 'roadwayIntersection' && intersectionMaterial ? intersectionMaterial :
				has(AreaMaterials, kind) ? AreaMaterials[kind]! : null;
	}

	return {material: usual, basis: 'default'};
}
