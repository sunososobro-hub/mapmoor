import {getShoreOnTile, moveShore} from '../../src/tile3d/shore/coastSource.ts';

const node = (x: number, y: number): any => ({x, y});
const barrier = (barrierKind: string, nodes: any[], width?: number): any => ({type: 'polyline', nodes, descriptor: {type: 'seaBarrier', barrierKind, ...(width ? {width} : {})}});

it('reads the breakwaters and groynes the map has as lines or areas, not the sea walls', () => {
	const outlined: any = {type: 'area', descriptor: {type: 'seaBarrier', barrierKind: 'breakwater'}, rings: [{type: 1, nodes: [node(0, 0), node(9, 0), node(9, 9)]}]};
	const shore = getShoreOnTile({areas: [], seaBarriers: [
		barrier('breakwater', [node(100, 400), node(500, 400)], 10), barrier('groyne', [node(100, 0), node(100, 150)]),
		barrier('seawall', [node(0, 100), node(600, 100)]), outlined
	]});

	expect(shore.barriers).toEqual([
		{kind: 'breakwater', width: 10, line: [[100, 400], [500, 400]]}, {kind: 'groyne', line: [[100, 0], [100, 150]]},
		{kind: 'breakwater', outline: [{points: [[0, 0], [9, 0], [9, 9]], isHole: false}]}
	]);

	const moved = moveShore(shore, 10, 20);

	expect(moved.barriers.map(({line}) => line)).toEqual([[[110, 420], [510, 420]], [[110, 20], [110, 170]], undefined]);
	expect(moved.barriers[2].outline).toEqual([{points: [[10, 20], [19, 20], [19, 29]], isHole: false}]);
	expect(shore.barriers[0].line[0]).toEqual([100, 400]);
	expect('barriers' in getShoreOnTile({areas: []})).toBe(false);
	expect('barriers' in moveShore(getShoreOnTile({areas: []}), 1, 1)).toBe(false);
});
