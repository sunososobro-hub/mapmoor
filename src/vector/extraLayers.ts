import {VectorDescriptor} from './qualifiers/descriptors.ts';
import {VectorTile} from './providers/pbf/VectorTile.ts';

/** What only a game that asks for it gets (docs/vector.md, #155): name in the collection -> its layer in the tiles and the type of its features */
export const ExtraLayers = {
	landUses: {layer: 'landUse', type: 'landUse'},
	parks: {layer: 'park', type: 'park'},
	worship: {layer: 'worship', type: 'placeOfWorship'},
	lodgings: {layer: 'lodging', type: 'lodging'},
	crossings: {layer: 'crossing', type: 'crossing'},
	gates: {layer: 'gate', type: 'gate'},
	retainingWalls: {layer: 'retainingWall', type: 'retainingWall'}
} as const;

export type ExtraName = keyof typeof ExtraLayers;
export type ExtraType = typeof ExtraLayers[ExtraName]['type'];

/** Tag of the tiles -> name in the descriptor. The values are those of OpenStreetMap */
const Fields: Record<ExtraType, Record<string, string>> = {
	landUse: {landuse: 'landUse'},
	park: {},
	placeOfWorship: {religion: 'religion', name: 'name'},
	lodging: {tourism: 'tourism', name: 'name', 'name:en': 'nameEn', brand: 'brand', 'brand:en': 'brandEn', operator: 'operator'},
	crossing: {crossing: 'crossing', 'crossing:markings': 'crossingMarkings'},
	gate: {barrier: 'barrier'},
	retainingWall: {height: 'height'}
};

const Names = new Map<string, ExtraName>((<ExtraName[]>Object.keys(ExtraLayers)).map(name => [ExtraLayers[name].type, name]));

/** Where in the collection a feature of this type goes; undefined when it is none of these */
export const getExtraName = (type: string): ExtraName | undefined => Names.get(type);

/** What a feature of one of these layers says of itself, with nothing for what the map does not say; null when it is none */
export function getExtra<T extends VectorDescriptor>(tags: VectorTile.FeatureTags): T | null {
	const type = <ExtraType>tags.type;

	if (!Names.has(type)) {
		return null;
	}

	const said = Object.entries(Fields[type]).filter(([tag]) => tags[tag] !== undefined).map(([tag, field]) => [field, tags[tag]]);

	return <T><unknown>{type, ...Object.fromEntries(said)};
}
