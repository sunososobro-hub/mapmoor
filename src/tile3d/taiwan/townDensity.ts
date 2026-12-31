import VectorArea from '../../vector/features/VectorArea.ts';
import Grid from './Grid.ts';

// How much of a town a place is in: by the roads around it, and by a building of the map nearby. All sizes are in meters

/** Roads of a town */
export const TownClasses = ['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street'];
/** Road length around a place, in km per square km: nothing is built below the first, everything above the second */
const RuralDensity = 5;
const TownDensity = 11;
const DensityCells = 3;
/** Roads alone don't prove a town: made-up houses only stand this close to a building drawn on the map */
const EvidenceDistance = 40;

/** Is there a building drawn on the map within EvidenceDistance? Measured to the outline */
export function getBuildingTest(areas: VectorArea[], mercatorScale: number): (x: number, z: number) => boolean {
	const walls = new Grid<[number, number, number, number]>();

	for (const {descriptor, rings} of areas) {
		if (descriptor.type !== 'building' && descriptor.type !== 'buildingPart') {
			continue;
		}

		for (const {nodes} of rings) {
			for (let i = 0; i < nodes.length - 1; i++) {
				const [ax, az, bx, bz] = [nodes[i].x, nodes[i].y, nodes[i + 1].x, nodes[i + 1].y]
					.map(v => v / mercatorScale);

				walls.add([ax, az, bx, bz], Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz));
			}
		}
	}

	return (x, z) => {
		const d = EvidenceDistance;

		for (const [ax, az, bx, bz] of walls.find(x - d, z - d, x + d, z + d)) {
			const [dx, dz] = [bx - ax, bz - az];
			const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));

			if (Math.hypot(ax + dx * t - x, az + dz * t - z) <= d) {
				return true;
			}
		}

		return false;
	};
}

/** Chance that a lot is built on, from how many roads there are around it */
export function getDensityMap(roads: {points: [number, number][]}[], size: number): (x: number, z: number) => number {
	const count = Math.ceil(size / 100);
	const cell = size / count;
	const lengths = new Float64Array(count * count);

	for (const {points} of roads) {
		for (let i = 0; i < points.length - 1; i++) {
			const length = Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
			const steps = Math.ceil(length / 10);

			for (let j = 0; j < steps; j++) {
				const t = (j + 0.5) / steps;
				const x = Math.floor((points[i][0] + (points[i + 1][0] - points[i][0]) * t) / cell);
				const z = Math.floor((points[i][1] + (points[i + 1][1] - points[i][1]) * t) / cell);

				if (x >= 0 && z >= 0 && x < count && z < count) {
					lengths[x * count + z] += length / steps;
				}
			}
		}
	}

	return (px, pz) => {
		const radius = (DensityCells - 1) / 2;
		const cx = Math.floor(px / cell);
		const cz = Math.floor(pz / cell);
		let length = 0;
		let area = 0;

		for (let x = Math.max(0, cx - radius); x <= Math.min(count - 1, cx + radius); x++) {
			for (let z = Math.max(0, cz - radius); z <= Math.min(count - 1, cz + radius); z++) {
				length += lengths[x * count + z];
				area += cell * cell;
			}
		}

		// m per m² to km per km²
		const density = area > 0 ? length / area * 1000 : 0;

		return Math.min(1, Math.max(0, (density - RuralDensity) / (TownDensity - RuralDensity))) * 0.96;
	};
}
