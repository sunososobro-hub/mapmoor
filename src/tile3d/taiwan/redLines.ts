import {getWantedLines, KerbWidth} from './kerbs.ts';
import {getRedLineInset} from './roadEdge.ts';
import {Point} from './roadNetwork.ts';
import {straighten} from './sidewalks.ts';

/**
 * Red lines along the kerb (#508): the map does not say where stopping is forbidden, so it is guessed: where the ground
 * behind the kerb is paved, unlike the asphalt before it. They lie beside the covers of the drains (roadEdge.ts). All sizes are in meters
 */

/** This far behind the kerb the ground is looked at */
const Behind = KerbWidth + 0.25;
/** Steps in the kerb up to this, where the pieces of the road meet, are none for the line beside it */
const Flatness = 0.015;

const getNormal = ([ax, az]: Point, [bx, bz]: Point): Point => {
	const length = Math.hypot(bx - ax, bz - az) || 1;

	return [(bz - az) / length, -(bx - ax) / length];
};

export {RedLineWidth} from './roadEdge.ts';

/**
 * @param kerbs lines with the road on their left, as `getKerbMesh` takes them
 * @param inset from the edge of the road to the middle of the line
 */
export default function getRedLines(
	kerbs: Point[][], isPaved: (x: number, z: number) => boolean, inset: number = getRedLineInset()
): Point[][] {
	const pieces: Point[][] = [];

	for (const kerb of kerbs) {
		// Segment by segment: what lies behind depends on which way the kerb runs there
		pieces.push(...getWantedLines([kerb], ([x, z]) => {
			const [a, b] = getSegment(kerb, x, z);
			const [nx, nz] = getNormal(a, b);

			return isPaved(x + nx * Behind, z + nz * Behind);
		}));
	}

	return join(pieces).map(piece => layBeside(piece, inset));
}

/** A line of paint on the road, along this stretch of its edge. The road is on the left of it */
export const layBeside = (edge: Point[], inset: number = getRedLineInset()): Point[] => moveIn(straighten(edge, Flatness), inset);

/** An outline is cut where its list of points begins, in the middle of a corner perhaps: the line goes on there */
function join(pieces: Point[][]): Point[][] {
	const lines = pieces.slice();

	for (let i = 0; i < lines.length; i++) {
		for (;;) {
			const [x, z] = lines[i][lines[i].length - 1];
			const next = lines.findIndex((line, j) => j !== i && line[0][0] === x && line[0][1] === z);

			if (next === -1) {
				break;
			}

			lines[i] = [...lines[i], ...lines[next].slice(1)];
			lines.splice(next, 1);
			i -= next < i ? 1 : 0;
		}
	}

	return lines;
}

/** The line `inset` to its left. What is too short to have a place there is left out: it would run backwards, as a spur beside the line */
function moveIn(line: Point[], inset: number): Point[] {
	const points = line.slice();

	for (;;) {
		const normals = points.slice(1).map((b, i) => getNormal(points[i], b));
		const moved = points.map(([x, z], i): Point => {
			const before = normals[i - 1] ?? normals[0];
			const after = normals[i] ?? normals[normals.length - 1];
			const [nx, nz] = [before[0] + after[0], before[1] + after[1]];
			const scale = 2 / Math.max(1, nx * nx + nz * nz);

			return [x - nx * scale * inset, z - nz * scale * inset];
		});
		// Along each segment before, so after as well
		const wrong = points.slice(1).findIndex(([bx, bz], i) => {
			const [[ax, az], [cx, cz], [dx, dz]] = [points[i], moved[i], moved[i + 1]];

			return (bx - ax) * (dx - cx) + (bz - az) * (dz - cz) <= 0;
		});

		if (wrong === -1 || points.length < 3) {
			return moved;
		}

		const [[ax, az], [bx, bz]] = [points[wrong], points[wrong + 1]];

		// Its two ends become one; those of the whole line stay
		points.splice(wrong, 2, wrong === 0 ? [ax, az] : wrong === points.length - 2 ? [bx, bz] : [(ax + bx) / 2, (az + bz) / 2]);
	}
}

/** The segment of the line on which the point lies */
function getSegment(line: Point[], x: number, z: number): [Point, Point] {
	let best: [Point, Point] = [line[0], line[1]];
	let nearest = Infinity;

	for (let i = 1; i < line.length; i++) {
		const [[ax, az], [bx, bz]] = [line[i - 1], line[i]];
		const [dx, dz] = [bx - ax, bz - az];
		const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
		const distance = Math.hypot(ax + dx * t - x, az + dz * t - z);

		if (distance < nearest) {
			[nearest, best] = [distance, [line[i - 1], line[i]]];
		}
	}

	return best;
}
