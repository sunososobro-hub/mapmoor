import {VectorAreaDescriptor} from '../../vector/qualifiers/descriptors.ts';
import SeededRandom from '../../math/SeededRandom.ts';
import getFactoryStyle, {FactoryKinds, getHallStyle} from './factory.ts';
import getSanheyuanStyle from './sanheyuan.ts';
import getSchoolStyle from './school.ts';
import {isPlain} from './rowHouses.ts';
import getTempleStyle from './temple.ts';
import type {BuildingColors} from './gameValues.ts';

// All sizes are in meters or square meters
const HouseMinArea = 25;
const HouseMaxArea = 250;
const TowerMinLevels = 10;
export const HouseLevelHeight = 3.3;
const HouseMinLevels = 2;
export const HouseMaxLevels = 4;

const IronRoofMinLevels = 2;
const IronRoofMaxLevels = 6;
const IronRoofProbability = 0.55;
const IronRoofMinRectangularity = 0.75;
const IronWallHeight = 2.4;
const IronGableHeight = 1.1;

const UntaggedFacadeColor = 0xffffff;
// The rest is grey trowelled cement (the plaster texture)
const TileFacadeShare = 0.54;
const PebbleFacadeShare = 0.16;
const BrickFacadeShare = 0.14;

export interface IronRoof {
	color: number;
	wallHeight: number;
	gableHeight: number;
}

export interface TaiwanBuildingStyle {
	descriptor: VectorAreaDescriptor;
	ironRoof: IronRoof | null;
	templeRidge?: boolean;
	schoolCorridors?: boolean;
}

function pick(list: readonly number[], random: number): number {
	return list[Math.floor(random * list.length)];
}

/** The map says nothing of its height, and here it gets one of its own. `area` in square meters */
export const isHeightMadeUp = ({buildingFoundation, buildingRoofHeight}: VectorAreaDescriptor, area: number): boolean =>
	buildingFoundation && !(buildingRoofHeight > 0) && area >= HouseMinArea && area <= HouseMaxArea;

/**
 * Fills in what OSM doesn't say about a building with what it would most likely look like in Taiwan.
 * Explicitly tagged heights, roofs and facades are never overridden. The colors are the game's.
 */
export default function getTaiwanBuildingStyle(
	descriptor: VectorAreaDescriptor,
	{id, area, rectangularity, isCourtyard}: {id: number; area: number; rectangularity: number; isCourtyard?: boolean},
	colors: BuildingColors,
	houseLevels: readonly [number, number] = [HouseMinLevels, HouseMaxLevels]
): TaiwanBuildingStyle {
	const result: VectorAreaDescriptor = {...descriptor};

	if (descriptor.type !== 'building' || !descriptor.buildingWindows) {
		return {descriptor: result, ironRoof: null};
	}

	// Only where OSM says nothing about its shape
	if (
		descriptor.buildingKind === 'temple' &&
		descriptor.buildingFoundation &&
		descriptor.buildingRoofType === 'flat' &&
		descriptor.buildingRoofMaterial === 'default' &&
		descriptor.buildingFacadeColor === UntaggedFacadeColor
	) {
		return {descriptor: getTempleStyle(result, colors), ironRoof: null, templeRidge: true};
	}

	if (
		FactoryKinds.includes(descriptor.buildingKind) &&
		descriptor.buildingFoundation &&
		descriptor.buildingRoofType === 'flat' &&
		descriptor.buildingRoofMaterial === 'default' &&
		descriptor.buildingFacadeColor === UntaggedFacadeColor
	) {
		const random = new SeededRandom(id);
		const roofColor = pick(colors.iron, random.generate());

		return {descriptor: getFactoryStyle(result, random.generate(), colors.factoryWall, roofColor), ironRoof: null};
	}

	if (
		descriptor.buildingKind === 'school' &&
		descriptor.buildingFoundation &&
		descriptor.buildingRoofType === 'flat' &&
		descriptor.buildingRoofMaterial === 'default' &&
		descriptor.buildingFacadeColor === UntaggedFacadeColor
	) {
		return {
			descriptor: getSchoolStyle(result, new SeededRandom(id).generate(), colors.schoolWall),
			ironRoof: null,
			schoolCorridors: true
		};
	}

	// A U of three wings that the map says nothing else about
	if (isCourtyard && isPlain(descriptor)) {
		return {descriptor: getSanheyuanStyle(result, colors), ironRoof: null};
	}

	// The order of these calls defines how every building looks, append new ones to the end
	const rnd = new SeededRandom(id);
	const levelsRandom = rnd.generate();
	let facadeRandom = rnd.generate();
	const ironRandom = rnd.generate();
	const ironColorRandom = rnd.generate();
	let facadeMaterialRandom = rnd.generate();

	// Houses cut from one outline are one continuous wall: same facade material and color for all of
	// them, drawn from the original outline's seed in the same positions as an uncut building (#339)
	if (descriptor.buildingFacadeSeed !== undefined && descriptor.buildingFacadeSeed !== id) {
		const facadeRnd = new SeededRandom(descriptor.buildingFacadeSeed);

		facadeRnd.generate();
		facadeRandom = facadeRnd.generate();
		facadeRnd.generate();
		facadeRnd.generate();
		facadeMaterialRandom = facadeRnd.generate();
	}

	const isHouseSized = area >= HouseMinArea && area <= HouseMaxArea;
	const isRoofUntagged = descriptor.buildingRoofType === 'flat' && descriptor.buildingRoofMaterial === 'default';
	// Foundation is only added to buildings which have no height or level tags at all
	const isHeightUntagged = descriptor.buildingFoundation;

	if (isHouseSized && isHeightUntagged && descriptor.buildingRoofHeight === 0) {
		const [least, most] = houseLevels;
		const levels = least + Math.floor(levelsRandom * (most - least + 1));

		result.buildingLevels = levels;
		result.buildingHeight = levels * HouseLevelHeight;
	}

	if (descriptor.buildingFacadeMaterial === 'plaster' && descriptor.buildingFacadeColor === UntaggedFacadeColor) {
		let palette = colors.tile;

		if (facadeMaterialRandom < TileFacadeShare) {
			result.buildingFacadeMaterial = 'tile';
		} else if (facadeMaterialRandom < TileFacadeShare + PebbleFacadeShare) {
			result.buildingFacadeMaterial = 'pebble';
		} else if (facadeMaterialRandom < TileFacadeShare + PebbleFacadeShare + BrickFacadeShare) {
			result.buildingFacadeMaterial = 'brick';
			palette = colors.brick;
		} else {
			palette = colors.cement;
		}

		result.buildingFacadeColor = pick(palette, facadeRandom);

		// Towers are offices and new housing: glass curtain walls and stone, some still tiled (#407)
		if (result.buildingLevels >= TowerMinLevels) {
			const share = facadeMaterialRandom / (TileFacadeShare + PebbleFacadeShare + BrickFacadeShare) % 1;

			result.buildingFacadeMaterial = share < 0.4 ? 'glass' : share < 0.75 ? 'stone' : 'tile';
			result.buildingFacadeColor = pick(colors.tile, facadeRandom);
		}
	}

	const hasIronRoof = isHouseSized &&
		isRoofUntagged &&
		rectangularity >= IronRoofMinRectangularity &&
		result.buildingMinHeight === 0 &&
		result.buildingLevels >= IronRoofMinLevels &&
		result.buildingLevels <= IronRoofMaxLevels &&
		ironRandom < IronRoofProbability;

	return {
		descriptor: isPlain(descriptor) ? getHallStyle(result, {
			area, rectangularity, minArea: HouseMaxArea, random: ironRandom, roofColor: pick(colors.iron, ironColorRandom)
		}) : result,
		ironRoof: hasIronRoof ? {
			color: pick(colors.iron, ironColorRandom),
			wallHeight: IronWallHeight,
			gableHeight: IronGableHeight
		} : null
	};
}
