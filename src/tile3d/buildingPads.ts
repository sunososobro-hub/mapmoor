import type {Pad} from '../earthworks/pads.ts';
import type VectorArea from '../vector/features/VectorArea.ts';
import {VectorAreaRingType} from '../vector/features/VectorArea.ts';
import type VectorPolyline from '../vector/features/VectorPolyline.ts';
import {FrontReach, getWalls, type Point} from './slopeFloor.ts';
import type {PartHouseSize} from './taiwan/gameValues.ts';
import type {MappedLot} from './taiwan/mappedHouses.ts';

export interface BuildingPadOptions {
	/** Those which are drawn, `drawnAreas` of `planTown` */
	areas: VectorArea[];
	polylines: VectorPolyline[];
	scale: number;
	/** Where houses made of parts stand, and what one measures */
	lots?: MappedLot[];
	houseSize?: PartHouseSize;
}

/** What `createEarthworks` has to know of the houses: their outlines, and the same front walls `floorToRoad` goes by (#120) */
export function getBuildingPads({areas, polylines, scale, lots = [], houseSize}: BuildingPadOptions): Pad[] {
	const reach = FrontReach * scale;
	const pieces = polylines.filter(({descriptor}) => descriptor.type === 'path' && descriptor.pathType === 'roadway').flatMap(({nodes}) => (
		nodes.slice(1).map((b, i): [Point, Point] => [[nodes[i].x, nodes[i].y], [b.x, b.y]])
	));
	const pads = areas.filter(({descriptor}) => (
		(descriptor.type === 'building' || descriptor.type === 'buildingPart') && !(descriptor.buildingMinHeight > 0)
	)).flatMap(({rings}): Pad[] => {
		const outline = rings.find(({type}) => type !== VectorAreaRingType.Inner)?.nodes.map(({x, y}): Point => [x, y]);

		if (!outline || outline.length < 3) {
			return [];
		}

		const [xs, zs] = [0, 1].map(k => outline.map(p => p[k]));
		const [minX, maxX, minZ, maxZ] = [Math.min(...xs) - reach, Math.max(...xs) + reach, Math.min(...zs) - reach, Math.max(...zs) + reach];
		// Further off none of them is before a door
		const near = pieces.filter(([a, b]) => (
			Math.max(a[0], b[0]) >= minX && Math.min(a[0], b[0]) <= maxX && Math.max(a[1], b[1]) >= minZ && Math.min(a[1], b[1]) <= maxZ
		));

		return [{outline, front: getWalls(outline, near, scale).filter(({isFront}) => isFront).map(({a, b}): [Point, Point] => [a, b])}];
	});

	if (lots.length > 0 && !houseSize) {
		throw new Error('houseSize is missing: how large is a house on a lot');
	}

	return pads.concat(lots.map(({x, z, fx, fz}): Pad => {
		const {width, depth} = houseSize;
		const [left, right, backRight, backLeft] = [[-1, 0], [1, 0], [1, -depth], [-1, -depth]].map(([side, back]): Point => (
			[(x + fz * side * width / 2 + fx * back) * scale, (z - fx * side * width / 2 + fz * back) * scale]
		));

		return {outline: [left, right, backRight, backLeft], front: [[left, right]]};
	}));
}
