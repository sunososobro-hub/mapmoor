import {GutterWidth} from './gutters.ts';
import Grid from './Grid.ts';
import {isInsidePolygon} from './geometry.ts';
import {Point} from './roadNetwork.ts';

/**
 * What shares the edge of the road (#153), from the kerb inwards: the covers of the drains, the red line beside them, the white line along
 * the edge. Each place follows from the one before, so that nothing is ever painted on a cover. All sizes are in meters
 */

export const RedLineWidth = 0.12;
/** Asphalt between the covers and the red line */
export const RedLineGap = 0.025;
/** The white line along the edge of a marked road: from the edge to its middle. A game draws it, see `getEdgeLine` */
export const EdgeLineInset = 0.7;
export const EdgeLineWidth = 0.15;
/** A game counts this much for every lane, whatever the width of the road is, and the U of `getRoadUV` begins so far from the edge */
const LaneWidth = 3;
const UVMargin = 0.15;
/** From the edge of the road to the outer side of that line: paint across the road ends here, where there is a drain or a red line */
export const ClearInset = EdgeLineInset - EdgeLineWidth / 2;

/** From the edge of the road to the middle of the red line: the same with and without covers, so that the line runs on straight */
export const getRedLineInset = (gutterWidth: number = GutterWidth): number => gutterWidth + RedLineGap + RedLineWidth / 2;

/**
 * Where the white line along the edge lies on a road of this width, as drawn from the U of `getRoadUV`: where a lane is 3 m it is
 * `EdgeLineInset` from the edge. The single lane of a narrow street is 4 m wide, and there the line is further in
 */
export function getEdgeLine(roadWidth: number, lanes: number): {inset: number; width: number} {
	const total = lanes * LaneWidth;
	const stretch = roadWidth / (total - UVMargin * 2);

	return {
		inset: lanes > 1 ? EdgeLineInset * roadWidth / total : (EdgeLineInset - UVMargin) * stretch,
		width: EdgeLineWidth * stretch
	};
}

const SampleStep = 0.1;
/** Lines are looked at, and strips filed, in pieces of this length: little is near to each */
const PieceLength = 6;

/** Outlines of things on the ground, and how far it is to them */
export class Outlines {
	private readonly grid = new Grid<{outline: Point[]; box: [number, number, number, number]}>(PieceLength);

	public add(outline: Point[]): void {
		const [xs, zs] = [outline.map(p => p[0]), outline.map(p => p[1])];
		const box: [number, number, number, number] = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];

		this.grid.add({outline, box}, ...box);
	}

	/** Each segment as a rectangle, or a row of them */
	public addStrip(line: Point[], width: number): void {
		line.slice(1).forEach(([bx, bz], i) => {
			const [ax, az] = line[i];
			const length = Math.hypot(bx - ax, bz - az);

			if (length > 0) {
				const [nx, nz] = [(bz - az) / length * width / 2, -(bx - ax) / length * width / 2];
				const count = Math.ceil(length / PieceLength);

				for (let j = 0; j < count; j++) {
					const [[px, pz], [qx, qz]] = [j, j + 1].map(k => [ax + (bx - ax) * k / count, az + (bz - az) * k / count]);

					this.add([[px + nx, pz + nz], [qx + nx, qz + nz], [qx - nx, qz - nz], [px - nx, pz - nz]]);
				}
			}
		});
	}

	/** Whether a point is less than `reach` from any of them, for points between two others. Null where none is so near to any point there */
	public getTest(a: Point, b: Point, reach: number): ((x: number, z: number) => boolean) | null {
		const [[ax, az], [bx, bz]] = [a, b];
		const [minX, minZ] = [Math.min(ax, bx) - reach, Math.min(az, bz) - reach];
		const [maxX, maxZ] = [Math.max(ax, bx) + reach, Math.max(az, bz) + reach];
		const near = Array.from(this.grid.find(minX, minZ, maxX, maxZ))
			.filter(({box, outline}) => box[0] < maxX && box[1] < maxZ && box[2] > minX && box[3] > minZ &&
				// Most of it runs beside the line, not on it
				(isInsidePolygon(ax, az, outline) || outline.some((q, i) => areNear(a, b, outline[(i || outline.length) - 1], q, reach))));

		return near.length === 0 ? null : (x, z): boolean => near.some(({outline}) =>
			isInsidePolygon(x, z, outline) || outline.some((b, i) => getDistance(x, z, outline[(i || outline.length) - 1], b) < reach));
	}

	/** Whether the line around an outline crosses any of them */
	public isCrossed(outline: Point[]): boolean {
		return outline.some((b, i) => {
			const a = outline[(i || outline.length) - 1];
			const isTaken = this.getTest(a, b, 0);

			return isTaken !== null && leaveOut([a, b], () => isTaken, 0)[0]?.[1] !== b;
		});
	}
}

function getDistance(x: number, z: number, [ax, az]: Point, [bx, bz]: Point): number {
	const [dx, dz] = [bx - ax, bz - az];
	const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));

	return Math.hypot(ax + dx * t - x, az + dz * t - z);
}

/** Whether two segments come nearer to each other than `reach` */
function areNear(a: Point, b: Point, p: Point, q: Point, reach: number): boolean {
	const getSide = ([ax, az]: Point, [bx, bz]: Point, [x, z]: Point): number => (bx - ax) * (z - az) - (bz - az) * (x - ax);

	return getSide(a, b, p) * getSide(a, b, q) < 0 && getSide(p, q, a) * getSide(p, q, b) < 0 ||
		getDistance(...a, p, q) < reach || getDistance(...b, p, q) < reach || getDistance(...p, a, b) < reach || getDistance(...q, a, b) < reach;
}

/**
 * The line without the parts where the test of a segment says yes; the line itself where it never does. Parts shorter than `minLength` go.
 * @param getTest null for a segment that is free all along
 */
export function leaveOut(
	line: Point[], getTest: (a: Point, b: Point) => ((x: number, z: number) => boolean) | null, minLength: number
): Point[][] {
	const parts: Point[][] = [];
	let part: Point[] = [];
	let isCut = false;
	const end = (): void => {
		if (part.length > 1) {
			parts.push(part);
		}

		part = [];
	};

	let wasFree = true;

	for (let i = 1; i < line.length; i++) {
		const [a, b] = [line[i - 1], line[i]];
		const at = (t: number): Point => t === 0 ? a : t === 1 ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
		const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
		const pieces = Math.max(1, Math.ceil(length / PieceLength));
		const steps = Math.max(1, Math.ceil(length / pieces / SampleStep));

		for (let j = 0; j < pieces; j++) {
			const isTaken = getTest(at(j / pieces), at((j + 1) / pieces));

			if (i === 1 && j === 0) {
				wasFree = !isTaken?.(...a);
				isCut = !wasFree;
			}

			if (j === 0 && wasFree && part.length === 0) {
				part.push(a);
			}

			for (let k = 1; isTaken && k <= steps; k++) {
				const t = (j + k / steps) / pieces;
				const isFree = !isTaken(...at(t));

				if (isFree !== wasFree) {
					// To the millimeter, on the free side
					const before = (j + (k - 1) / steps) / pieces;
					let [free, taken] = isFree ? [t, before] : [before, t];

					for (let n = 0; n < 7; n++) {
						const middle = (free + taken) / 2;

						[free, taken] = isTaken(...at(middle)) ? [free, middle] : [middle, taken];
					}

					isCut = true;
					part.push(at(free));

					if (!isFree) {
						end();
					}
				}

				wasFree = isFree;
			}
		}

		if (wasFree && part[part.length - 1] !== b) {
			part.push(b);
		}
	}

	end();

	if (!isCut) {
		return [line];
	}

	// A closed line goes on where it began
	const [[fx, fz], [lx, lz]] = [line[0], line[line.length - 1]];

	if (parts.length > 1 && fx === lx && fz === lz) {
		const [first, last] = [parts[0], parts[parts.length - 1]];

		if (first[0] === line[0] && last[last.length - 1] === line[line.length - 1]) {
			parts.pop();
			parts[0] = [...last, ...first.slice(1)];
		}
	}

	return parts.filter(points => points.slice(1).reduce((sum, [x, z], i) => sum + Math.hypot(x - points[i][0], z - points[i][1]), 0) >= minLength);
}
