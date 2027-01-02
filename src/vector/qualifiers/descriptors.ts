import type {OMBBResult} from '../types.ts';
import Vec3 from '../../math/Vec3.ts';

export type SeaBarrierKind = 'breakwater' | 'groyne' | 'seawall';
export type SidewalkSaid = 'yes' | 'no' | 'separate';
type TreeType = 'genericBroadleaved' | 'genericNeedleleaved' | 'beech' | 'fir' | 'linden' | 'oak';

export interface VectorNodeDescriptor {
	type?: 'tree' | 'rock' | 'hydrant' | 'transmissionTower' | 'utilityPole' | 'artwork' | 'adColumn' | 'windTurbine' |
	'bench' | 'picnicTable' | 'busStop' | 'memorial' | 'statue' | 'sculpture' | 'trafficSignals';
	treeType?: TreeType;
	direction?: number;
	height?: number;
	minHeight?: number;
}

export interface VectorPolylineDescriptor {
	type: 'path' | 'fence' | 'wall' | 'powerLine' | 'waterway' | 'seaBarrier' | 'bridge';
	/** The OSM `layer` of a bridge, 0 when not said */
	bridgeLayer?: number;
	/** OSM `bridge:structure` as the map has it (suspension, cable-stayed, arch, ...), absent when not said */
	bridgeStructure?: string;
	barrierKind?: SeaBarrierKind;
	material?: string;
	/** OSM `name` and `ref` of a road, absent when not said. Of the road itself, not of the cycleway and sidewalks made from it */
	name?: string;
	ref?: string;
	/** Whether a road has a sidewalk on that side of its line, absent when the map does not say: `no` is not the same as not said. `separate`: drawn as a line of its own */
	sidewalkLeft?: SidewalkSaid;
	sidewalkRight?: SidewalkSaid;
	pathType?: 'roadway' | 'footway' | 'cycleway' | 'railway' | 'tramway' | 'runway';
	/** OSM highway value of a footway, as `roadClass` of a roadway */
	pathClass?: string;
	/** Of stairs (`pathClass` steps), where the tile says it: how many steps, and that they are below the ground or inside a building */
	stepCount?: number;
	isUnderground?: boolean;
	/** OSM waterway value: stream, river, canal, drain, ditch */
	waterwayType?: string;
	/** `width` of a waterway or a roadway is the map's, not the usual one of its type */
	hasMappedWidth?: boolean;
	/** What it is by its neighbours (`typeLines`) */
	judged?: {rule: string; type: string; confidence: number; width?: number; waterDepth?: number; material?: string; partOf?: 'quay'; isAsMapped?: boolean};
	wallType?: 'stone' | 'concrete' | 'hedge';
	/** A wall against the sea (`wall=seawall`), see `createSeaWalls` */
	isSeaWall?: boolean;
	/** `height` of a wall against the sea is the map's, not the usual one */
	hasMappedHeight?: boolean;
	/** OSM highway value of a roadway */
	roadClass?: string;
	/** The surface tag as the map has it, see `groundMaterials.ts` */
	surface?: string;
	pathMaterial?: 'asphalt' | 'concrete' | 'dirt' | 'sand' | 'gravel' | 'cobblestone' | 'wood';
	isRoadwayMarked?: boolean;
	/** False: lines along the edges only */
	hasCenterLine?: boolean;
	fenceMaterial?: 'wood' | 'chainLink' | 'metal' | 'concrete';
	width?: number;
	height?: number;
	minHeight?: number;
	lanesForward?: number;
	lanesBackward?: number;
	side?: 'both' | 'left' | 'right';
}

export interface VectorAreaDescriptor {
	label?: string;
	type: 'building' | 'buildingPart' | 'asphalt' | 'roadwayIntersection' | 'pavement' | 'water' | 'farmland' |
		'grass' | 'sand' | 'rock' | 'pitch' | 'manicuredGrass' | 'helipad' | 'forest' | 'garden' | 'construction' |
		'buildingConstruction' | 'shrubbery' | 'roadwayArea' |
		/** As the map has it, and the ground made from it: `quays.ts` */
		'harbour' | 'quay' |
		/** Ground the map says nothing about, made of `material` (`typeGround`) */
		'ground' |
		/** A wall against the sea, kept apart from the ground: `VectorFeatureCollection.seaBarriers` */
		'seaBarrier';
	barrierKind?: SeaBarrierKind;
	material?: string;
	/** Of `ground`: over so many meters its edge breaks up into what lies beside it. Left out: as that material always does */
	fringe?: number;
	/** Of `ground`: the trodden strip along a path in a park (`createParks`). It lies on the other ground there, under all the map draws */
	isPathside?: boolean;
	/** What it is by its neighbours (`typeGround`) */
	judged?: {rule: string; type: string; confidence: number; width?: number; waterDepth?: number; material?: string; partOf?: 'quay'; isAsMapped?: boolean};
	/** Meters, of a sea barrier */
	width?: number;
	/** Water with boats, or land: a port, a breakwater */
	harbourKind?: 'basin' | 'land';
	/** Which land of a harbour it is. Tiles cut before #1018 do not say */
	harbourType?: 'port' | 'quay' | 'breakwater';
	/** Of a `quay`: the top of a breakwater, where `layQuays` keeps those apart */
	isBreakwater?: boolean;
	/** Ground that is not concrete but has the edge of a quay: a breakwater keeps its wall */
	quayEdge?: boolean;
	intersectionMaterial?: 'asphalt' | 'concrete' | 'cobblestone';
	/** The surface tag as the map has it, see `groundMaterials.ts` */
	surface?: string;
	pitchType?: 'generic' | 'football' | 'basketball' | 'tennis';
	treeType?: TreeType;
	/** A forest that is not in OpenStreetMap but in a map of land cover (`filledWoods` of the reader, docs/woods.md) */
	isFilled?: boolean;
	buildingLevels?: number;
	buildingHeight?: number;
	buildingMinHeight?: number;
	buildingRoofHeight?: number;
	buildingRoofType?: 'flat' | 'hipped' | 'gabled' | 'gambrel' | 'pyramidal' | 'onion' | 'dome' | 'round' |
		'skillion' | 'mansard' | 'quadrupleSaltbox' | 'saltbox';
	buildingRoofOrientation?: 'along' | 'across';
	buildingRoofDirection?: number;
	buildingRoofAngle?: number;
	/** The value of the building tag */
	buildingKind?: string;
	buildingFacadeMaterial?: 'plaster' | 'brick' | 'wood' | 'glass' | 'cementBlock' | 'tile' | 'pebble' | 'stone';
	buildingFacadeColor?: number;
	/** Houses cut from one outline share this seed, so one continuous wall keeps one facade (#339) */
	buildingFacadeSeed?: number;
	buildingRoofMaterial?: 'default' | 'tiles' | 'metal' | 'concrete' | 'thatch' | 'eternit' | 'grass' | 'glass' |
		'tar';
	buildingRoofColor?: number;
	buildingWindows?: boolean;
	buildingFoundation?: boolean;
	/** `building=roof`: no walls, only the roof on posts */
	buildingRoofOnly?: boolean;
	ombb?: OMBBResult;
	poi?: Vec3;
}

export type VectorDescriptor = VectorNodeDescriptor | VectorAreaDescriptor | VectorPolylineDescriptor;