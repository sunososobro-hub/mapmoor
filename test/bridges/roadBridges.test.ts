import {buildDecks, DeckIndex, getParapetSpans, KerbHeight} from '../../src/tile3d/bridges/decks.ts';
import getFootbridges from '../../src/tile3d/bridges/footbridges.ts';
import getRoadBridges, {getLanePaint, isInWater} from '../../src/tile3d/bridges/roadBridges.ts';

const Numbers = {asphalt_road: 15, asphalt_unmarked_road: 16, concrete_road: 17, concrete_unmarked_road: 18};
const Rules = {clearance: 5, perLayer: 4, slope: 0.1, minLength: 40};
const FootRules = {clearance: 0.5, overWater: 1.5, overRoad: 4.6, perLayer: 0, slope: 0.1, steepest: 0.35, minLength: 8, minWidth: 2.5, step: 4};
const way = (id: number, points: number[][], layer = 1, descriptor: object = {}): any => ({
	nodes: points.map(([x, y]) => ({x, y})),
	osmReference: {type: 2, id},
	descriptor: {type: 'path', pathType: 'roadway', width: 8, bridgeLayer: layer, ...descriptor}
});
const make = (ways: any[], others: any[] = [], areas: any[] = [], size = 1000): ReturnType<typeof getRoadBridges> =>
	getRoadBridges(ways, [...ways, ...others], areas, size, 1, Rules, Numbers);
const pieces = (ways: any[], size = 1000): Float32Array => make(ways, [], [], size).pieces;
const spot = ({nodes}: any): number[][] => nodes.map(({x, y}: any) => [x, y]);
const flat = (_x?: number): number => 2;
const deck = (tiles: {x: number; z: number; pieces: Float32Array}[], ground: (x: number) => number = flat): DeckIndex =>
	new DeckIndex(buildDecks(tiles, ground, Rules, 1));

test('a deck leaves the ground at its two ends and rises to the clearance between', () => {
	const index = deck([{x: 0, z: 0, pieces: pieces([way(1, [[100, 100], [300, 100]])])}]);

	expect(index.getHeights(100, 100)[0]).toBeCloseTo(2);
	expect(Math.max(...index.getHeights(200, 100))).toBeCloseTo(7);
	expect(Math.max(...index.getHeights(300, 100))).toBeCloseTo(2);
	expect(index.getHeights(200, 120)).toEqual([]);
});

test('a bridge cut by the edge of a tile is one bridge, and no end while the neighbour is missing', () => {
	const west = {x: 0, z: 0, pieces: pieces([way(1, [[800, 100], [1100, 100]])])};
	const east = {x: 1000, z: 0, pieces: pieces([way(1, [[-200, 100], [100, 100]])])};

	expect(Math.max(...deck([west]).getHeights(999, 100))).toBeCloseTo(7);
	expect(Math.max(...deck([west, east]).getHeights(1000, 100))).toBeCloseTo(7);
	expect(Math.max(...deck([west, east]).getHeights(810, 100))).toBeCloseTo(3);
});

test('over a valley the deck stays level with its ends', () => {
	const valley = (x: number): number => x > 110 && x < 290 ? -20 : 10;
	const index = deck([{x: 0, z: 0, pieces: pieces([way(1, [[100, 100], [300, 100]])])}], valley);

	expect(Math.max(...index.getHeights(200, 100))).toBeCloseTo(15);
});

test('a culvert stays flat and on the ground, a bridge whose ground is not known waits, and only roads go over', () => {
	const culvert = way(1, [[100, 100], [120, 100]]);
	const flatOne = make([culvert]);

	expect(flatOne.pieces.length).toBe(0);
	expect(flatOne.toGround([culvert])).toEqual([culvert]);
	// it goes on in the next tile: both raise it
	expect(make([way(1, [[990, 100], [1010, 100]])]).pieces.length).toBeGreaterThan(0);
	expect(make([way(1, [[-10, 100], [10, 100]])]).pieces.length).toBeGreaterThan(0);
	expect(deck([{x: 0, z: 0, pieces: pieces([way(1, [[100, 100], [300, 100]])])}], () => null).segments).toEqual([]);
	expect(getRoadBridges([way(1, [[0, 0], [100, 1]])], [], [], 1000, 1, Rules, Numbers).pieces.length).toBe(0);
});

test('nothing of a raised road stays on the ground but its ends where others go on, nor its sidewalks and its outline', () => {
	const bridge = way(1, [[100, 100], [300, 100]]);
	const walk = way(1, spot(bridge), 1, {pathType: 'footway', width: 12, side: 'right'});
	const [before, railway] = [way(2, [[0, 100], [100, 100]]), way(3, [[100, 200], [300, 200]], 1, {pathType: 'railway'})];
	const area = (type: string, nodes: number[][]): any => ({descriptor: {type}, rings: [{nodes: nodes.map(([x, y]) => ({x, y}))}]});
	const outline = area('pavement', [[98, 93], [302, 93], [302, 107], [98, 107]]);
	const square = area('pavement', [[150, 95], [170, 95], [170, 105], [150, 105]]);
	const water = area('water', [[120, 0], [280, 0], [280, 300], [120, 300]]);
	const {toGround, isOutline, isBelow} = make([bridge, railway], [walk, before], [outline, square, water]);
	const left = toGround([bridge, walk, before, railway]);

	expect(left.map(spot)).toEqual([[[100, 100], [106, 100]], [[100, 100], [106, 100]], spot(before), spot(railway)]);
	expect([outline, square, water].map(isOutline)).toEqual([true, false, false]);
	expect(isBelow({x: 200, y: 102})).toBe(true);
	expect(isBelow({x: 200, y: 110})).toBe(false);
	expect(isInWater({x: 200, y: 102}, [outline, water])).toBe(true);
	expect(isInWater({x: 110, y: 102}, [outline, water])).toBe(false);
});

test('the deck has the lanes of the road and its sidewalk, a step higher', () => {
	const road = way(1, [[100, 100], [300, 100]], 1, {lanesForward: 2, lanesBackward: 1, isRoadwayMarked: true});
	const walk = way(1, spot(road), 1, {pathType: 'footway', width: 12, side: 'right'});
	const index = deck([{x: 0, z: 0, pieces: make([road], [walk]).pieces}]);
	const {paint} = index.segments[0];

	expect(paint).toMatchObject({walkRight: 2, walkLeft: 0, material: Numbers.asphalt_road});
	// see getRoadUV: forward + 9 * backward
	expect(Math.floor(paint.minU / 3) % 81).toBe(2 + 9);
	// x is north and z east: the right of who goes north is east
	expect(index.getHeights(200, 105)[0]).toBeCloseTo(7 + KerbHeight);
	expect(index.getHeights(200, 103)[0]).toBeCloseTo(7);
	expect(index.getHeights(200, 95)).toEqual([]);
});

test('a path beside the road goes up with it and comes down with it', () => {
	const walk = way(2, [[90, 106], [310, 106]], 1, {pathType: 'footway', width: 2});
	const {pieces: both, toGround} = make([way(1, [[100, 100], [300, 100]]), walk]);
	const index = deck([{x: 0, z: 0, pieces: both}]);

	expect(toGround([walk])).toEqual([]);
	expect(index.getHeights(200, 106.5)[0]).toBeCloseTo(7 + KerbHeight);
	expect(index.getHeights(91, 106.5)[0]).toBeLessThan(2.3);
});

test('a path drawn into the lanes lies beside them, and comes back to its place at its ends', () => {
	const walk = way(2, [[100, 102], [300, 102]], 1, {pathType: 'footway', width: 2});
	const index = deck([{x: 0, z: 0, pieces: make([way(1, [[100, 100], [300, 100]]), walk]).pieces}]);
	const paths = index.segments.filter(({paint}) => !paint);

	expect(paths[0].az).toBeLessThan(103);
	expect(paths[paths.length - 1].bz).toBeLessThan(103);
	expect(paths[12].az).toBeCloseTo(105);
	expect(index.getHeights(200, 102)).toHaveLength(1);
});

test('a wide road takes the walk outside its lanes along, also where the map draws it narrow', () => {
	const walk = way(2, [[100, 108], [300, 108]], 1, {pathType: 'footway', width: 2});
	const isUp = (lanes: number): boolean =>
		make([way(1, [[100, 100], [300, 100]], 1, {width: 6, lanesForward: lanes, lanesBackward: lanes}), walk]).isRaised(walk);

	expect([1, 2].map(isUp)).toEqual([false, true]);
});

test('two bridges that meet where a street comes in both come down to it', () => {
	const [west, east, street] = [way(1, [[100, 100], [300, 100]]), way(2, [[300, 100], [500, 100]]), way(3, [[300, 100], [300, 300]], 0)];
	const at = (others: any[]): number => Math.max(...deck([{x: 0, z: 0, pieces: getRoadBridges([west, east], [west, east, ...others], [], 1000, 1, Rules, Numbers).pieces}])
		.getHeights(300, 100));

	expect(at([])).toBeCloseTo(7);
	expect(at([street])).toBeCloseTo(2);
});

test('every arm of a big interchange reaches the ground, and between hills the deck goes straight', () => {
	const spine = way(1, Array.from({length: 31}, (_, i) => [i * 30 + 20, 500]));
	const arms = Array.from({length: 29}, (_, i) => way(i + 2, [[i * 30 + 50, 500], [i * 30 + 50, i % 2 ? 300 : 700]]));
	const index = deck([{x: 0, z: 0, pieces: pieces([spine, ...arms])}]);

	arms.forEach(({nodes: [, {x, y}]}) => expect(index.getHeights(x, y)[0]).toBeCloseTo(2));

	const slope = deck([{x: 0, z: 0, pieces: pieces([way(1, [[100, 100], [500, 100]])])}], x => x < 101 ? 0 : x > 499 ? 40 : -30);

	expect(slope.getHeights(300, 100)[0]).toBeCloseTo(25, 0);
});

test('traffic of a bridge goes by its own deck, not by the one that crosses it', () => {
	const index = deck([{x: 0, z: 0, pieces: pieces([way(1, [[100, 300], [500, 300]]), way(2, [[300, 100], [300, 500]], 2)])}]);

	expect(index.getAlong(300, 302, Math.PI / 2)).toBeCloseTo(7);
	expect(index.getAlong(302, 300, 0)).toBeCloseTo(11);
	expect(index.getAlong(302, 300, Math.PI)).toBeCloseTo(11);
	expect(index.getAlong(700, 300, 0)).toBeNull();
});

test('no parapet stands on the roadway of a deck that forks off', () => {
	const fork = [way(1, [[100, 100], [200, 100], [300, 100]]), way(2, [[200, 100], [300, 150]])];
	const index = deck([{x: 0, z: 0, pieces: pieces(fork)}]);
	let checked = 0;

	for (const segment of index.segments) {
		const {ax, az, bx, bz, half} = segment;
		const length = Math.hypot(bx - ax, bz - az);

		for (const side of [1, -1]) {
			for (const [from, to] of getParapetSpans(index, segment, side, 1)) {
				for (let t = from; t <= to; t += 0.01) {
					const x = ax + (bx - ax) * t - (bz - az) / length * half * side;
					const z = az + (bz - az) * t + (bx - ax) / length * half * side;

					expect(index.getHeights(x, z, segment, 0.5)).toEqual([]);
					checked++;
				}
			}
		}
	}

	expect(checked).toBeGreaterThan(1000);
});

test('a way whose deck the game brings is up without a piece, on a bridge of the map or not, and its paths with it', () => {
	const bridge = way(1, [[100, 100], [300, 100]]);
	const ramp = way(2, [[300, 100], [400, 100]]);
	const after = way(3, [[400, 100], [500, 100]]);
	const walk = way(4, [[100, 104], [300, 104]], 1, {pathType: 'footway', width: 2});
	const lines = [bridge, ramp, after, walk];
	const {pieces: none, isRaised, toGround, isBelow} = getRoadBridges([bridge, walk], lines, [], 1000, 1, {...Rules, own: [1, 2, 4]}, Numbers);

	expect(none.length).toBe(0);
	expect(lines.map(isRaised)).toEqual([true, true, false, true]);
	expect(toGround(lines).map(spot)).toEqual([[[394, 100], [400, 100]], spot(after)]);
	expect(isBelow({x: 350, y: 101})).toBe(true);
	expect(getFootbridges([bridge, walk], lines, [], 1000, 1, {...FootRules, own: [1, 2, 4]}).pieces.length).toBe(0);
});

test('a road goes on from a deck of the game as high as that is, down to the ground at its ramps', () => {
	const own = [{ax: 100, ay: 17, az: 100, bx: 300, by: 17, bz: 100, half: 12, riseA: 15, riseB: 15, groundA: 2, groundB: 2, flags: 0}];
	const road = way(1, [[300, 104], [700, 104]]);
	const ramp = way(2, [[300, 96], [380, 96], [600, 80]]);
	const {pieces} = getRoadBridges([road, ramp], [road, ramp], [], 1000, 1, Rules, Numbers);
	const segments = buildDecks([{x: 0, z: 0, pieces}], flat, Rules, 1, undefined, null, own);
	const index = new DeckIndex(segments);

	for (const [z, end] of [[104, 700], [96, 380]]) {
		expect(Math.abs(index.getHeights(301, z)[0] - 17)).toBeLessThan(0.2);

		for (let x = 302, last = 17.1; x < end; x += 4) {
			const [top] = index.getHeights(x, z);

			// never up again on the way
			expect(top).toBeLessThan(last + 0.01);
			last = top;
		}
	}

	expect(Math.abs(index.getHeights(698, 104)[0] - 2)).toBeLessThan(0.3);
	expect(Math.abs(index.getHeights(599, 80)[0] - 2)).toBeLessThan(0.3);
	// a road on the ground that comes in below the deck: the bridge begins down there
	const street = way(3, [[250, 104], [300, 104]]);
	const below = getRoadBridges([road], [road, street], [], 1000, 1, Rules, Numbers).pieces;

	expect(Math.abs(new DeckIndex(buildDecks([{x: 0, z: 0, pieces: below}], flat, Rules, 1, undefined, null, own)).getHeights(301, 104)[0] - 2)).toBeLessThan(0.3);
	// without the deck it is a bridge as any other
	expect(Math.abs(new DeckIndex(buildDecks([{x: 0, z: 0, pieces}], flat, Rules, 1)).getHeights(301, 104)[0] - 2)).toBeLessThan(0.3);
});

test('a path named `apart` is a footbridge beside the road, not its sidewalk', () => {
	const road = way(1, [[100, 100], [300, 100]]);
	const path = way(2, [[100, 106], [300, 106]], 1, {pathType: 'cycleway', width: 2});
	const ask = (apart?: number[]): number[] => [
		getRoadBridges([road, path], [road, path], [], 1000, 1, {...Rules, apart}, Numbers),
		getFootbridges([road, path], [road, path], [], 1000, 1, {...FootRules, apart})
	].map(({isRaised}) => isRaised(path) ? 1 : 0);

	expect(ask()).toEqual([1, 0]);
	expect(ask([2])).toEqual([0, 1]);
});

test('decks of the game come with the others, paths beside go as high, and a footbridge comes straight down from one', () => {
	const own = [{ax: 100, ay: 12, az: 100, bx: 300, by: 12, bz: 100, half: 5, riseA: 10, riseB: 10, groundA: 2, groundB: 2, flags: 0}];
	const beside = way(4, [[100, 106.5], [300, 106.5]], 1, {pathType: 'footway', width: 2});
	const road = way(1, [[100, 100], [300, 100]]);
	const roads = getRoadBridges([road, beside], [road, beside], [], 1000, 1, {...Rules, own: [1]}, Numbers);
	const index = new DeckIndex(buildDecks([{x: 0, z: 0, pieces: roads.pieces}], flat, Rules, 1, undefined, null, own));

	expect(index.getHeights(200, 100)).toEqual([12]);
	expect(index.getHeights(200, 107)[0]).toBeCloseTo(12 + KerbHeight);

	// the map has it 2 m beside the deck: it is joined to its edge
	const path = way(5, [[200, 107], [200, 207]], 1, {pathType: 'footway', width: 2});
	const {pieces: foot} = getFootbridges([path], [path], [], 1000, 1, FootRules);
	const down = new DeckIndex(buildDecks([{x: 0, z: 0, pieces: foot}], flat, FootRules, 1, undefined, FootRules, own));

	expect(down.getHeights(200, 102)).toEqual([]);
	expect(Math.abs(down.getHeights(200, 105)[0] - 12)).toBeLessThan(0.25);
	expect(Math.abs(down.getHeights(200, 156)[0] - 7)).toBeLessThan(0.25);
	expect(Math.abs(down.getHeights(200, 206)[0] - 2.1)).toBeLessThan(0.25);
});

test('a deck of the game has the lanes of a road on the ground', () => {
	const road = way(1, [[100, 100], [300, 100]], 1, {lanesForward: 2, lanesBackward: 2});

	road.osmReference.id = 8;
	const [, , , , , , minU, maxU, material] = pieces([road]);
	const paint = getLanePaint({lanesForward: 2, lanesBackward: 2, walkLeft: 3, material});

	expect([paint.minU, paint.maxU].map(Math.fround)).toEqual([minU, maxU]);
	expect(paint).toMatchObject({walkLeft: 3, walkRight: 0, material: 16 - 1});
});

test('a steep ramp of the game has no steps where its square stretches meet', () => {
	const make = (square: boolean): number[] => {
		const ramp = [0, 1, 2].map(i => ({
			ax: 100 + i * 8, ay: i * 2, az: 100, bx: 108 + i * 8, by: i * 2 + 2, bz: 100, half: 3, riseA: 0, riseB: 0, groundA: 0, groundB: 0, flags: 0, square
		}));
		const index = new DeckIndex(ramp);
		const tops = Array.from({length: 80}, (_, i) => Math.max(...index.getHeights(101 + i * 0.25, 101)));

		return tops.slice(1).map((top, i) => top - tops[i]);
	};

	expect(Math.max(...make(true))).toBeLessThan(0.2);
	expect(Math.max(...make(false))).toBeGreaterThan(0.5);
});
