/**
 * Red and yellow lines a city has mapped (docs/kerb-paint.md): the layer `kerbPaint` of the map tiles. `redLine` and `yellowLine` are lines,
 * where the real ones are; `paintArea` is where all of them are known: where no line is there, none is painted
 */
export interface MappedPaint {
	/** From the south-west corner of the tile to the north and to the east, in map units, as everything that draws takes them */
	lines: {kind: 'red' | 'yellow'; points: [number, number][]}[];
	/** Outlines, holes among them */
	areas: [number, number][][];
}

const Lines: Record<string, 'red' | 'yellow'> = {redLine: 'red', yellowLine: 'yellow'};
const Area = 'paintArea';

/**
 * @param shapes what the layer holds: `lines` from the north-west corner to the east and to the south. Types it does not know are passed over
 * @param size of the tile, in map units
 */
export function readKerbPaint(shapes: readonly {type: string; lines: readonly (readonly (readonly [number, number])[])[]}[], size: number): MappedPaint {
	const paint: MappedPaint = {lines: [], areas: []};

	for (const {type, lines} of shapes) {
		const turned = lines.map(line => line.map(([east, south]): [number, number] => [size - south, east]));

		if (type === Area) {
			paint.areas.push(...turned);
		} else if (Object.prototype.hasOwnProperty.call(Lines, type)) {
			paint.lines.push(...turned.map(points => ({kind: Lines[type], points})));
		}
	}

	return paint;
}
