import {BridgeSegment, buildDecks, PieceFlags} from '../../src/tile3d/bridges/decks.ts';
import getFootbridges from '../../src/tile3d/bridges/footbridges.ts';
import getHungDecks from '../../src/tile3d/bridges/hungDecks.ts';

const Rules = {
	clearance: 0.5, overWater: 1.5, overRoad: 4.6, perLayer: 0, slope: 0.1, steepest: 0.35, minLength: 8, minWidth: 2.5, step: 4
};
const flat = (): number => 2;

/** One footbridge from x 100, tagged as the map has it */
function make(structure: string, length: number = 200, ground: (x: number, z: number) => number = flat, isWhole: boolean = true): BridgeSegment[] {
	const nodes = [{x: 100, y: 500}, {x: isWhole ? 100 + length : 1200, y: 500}];
	const osmReference = {type: 1, id: 1};
	const {pieces} = getFootbridges(
		[{nodes, osmReference, descriptor: {bridgeLayer: 1, ...(structure ? {bridgeStructure: structure} : {})}}],
		[{nodes, osmReference, descriptor: {type: 'path', pathType: 'footway', width: 3}}], [], 1000, 1, Rules
	);

	return buildDecks([{x: 0, z: 0, pieces}], ground, Rules, 1, () => false, Rules);
}

test('only what the map calls a suspension bridge hangs; older tiles say nothing and nothing changes', () => {
	expect(getHungDecks(make('suspension'), 0.3)).toHaveLength(1);

	for (const other of [undefined, 'arch', 'simple-suspension', 'cable-stayed']) {
		expect(getHungDecks(make(other), 0.3)).toEqual([]);
	}

	expect(make(undefined)).toEqual(make('suspension').map(segment => ({...segment, flags: segment.flags & ~PieceFlags.Hung})));
});

test('a bridge that goes on in a tile that is not here waits for it', () => {
	expect(getHungDecks(make('suspension', 0, flat, false), 0.3)).toEqual([]);
});

test('the deck is put together again from bank to bank', () => {
	const [{points, half}] = getHungDecks(make('suspension'), 0.3);
	const xs = points.map(([x]) => x);

	expect([Math.min(...xs), Math.max(...xs)]).toEqual([100, 300]);
	expect([...xs].sort((a, b) => a - b)).toEqual(xs[0] < xs[1] ? xs : [...xs].reverse());
	expect(half).toBeCloseTo(1.5);
});
