// The edges of motorways and their ramps: barriers, shoulders with their white lines, and how wide the pavement is (#169, docs/motorways.md).
// Plain JavaScript on purpose: its types are motorways.d.ts, and the code behind it is checked by tile3d/tsconfig.json.
import {DeckIndex} from './tile3d/bridges/decks.ts';
import getEdges from './tile3d/motorways/edges.ts';
import getMotorwayPieces from './tile3d/motorways/pieces.ts';

export {getMotorwayRules} from './tile3d/motorways/rules.ts';

export const getMotorways = ({map, size, scale, rules, isRaised}) => {
	const bridges = new Set((map.bridges ?? []).map(({osmReference}) => osmReference?.id));

	return {pieces: getMotorwayPieces(map.polylines, map.bridges ?? [], map.areas, size, scale, rules, isRaised ?? (line => bridges.has(line.osmReference?.id)))};
};
export const getMotorwayEdgesInSteps = ({tiles, getGround, decks = [], scale, rules}) => getEdges(tiles, getGround, new DeckIndex(decks, scale), scale, rules);
export const getMotorwayEdges = options => {
	const steps = getMotorwayEdgesInSteps(options);

	for (;;) {
		const {done, value} = steps.next();

		if (done) {
			return value;
		}
	}
};
