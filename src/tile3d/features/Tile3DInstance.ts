import Tile3DFeature from './Tile3DFeature.ts';

// What stands in a tile and where. How far each kind is drawn, in how many levels and with which model is up to the game

/** Things along the street */
export type RoadsideType = 'streetLamp' | 'transformerBox' | 'mailboxPair' | 'trafficCone'
	| 'litter_bricks' | 'litter_glass' | 'litter_paper' | 'trash_bags';

/** A parked scooter; the number is one of the game's colors */
export type ScooterInstanceType = `scooter${number}`;

/** The boards on the front of a townhouse; the number is one of the game's signs */
export type ShopSignInstanceType = `shopSign${number}`;

/** A townhouse; the number is one of the game's recipes */
export type HouseInstanceType = `house${number}`;

export type Tile3DInstanceType = 'tree' | 'adColumn' | 'transmissionTower' | 'utilityPole' | 'plainPole' | 'plainPoleTransformer' | 'wire' | 'hydrant'
	| 'trackedCrane' | 'towerCrane' | 'bench' | 'picnicTable' | 'busStop' | 'windTurbine' | 'shrubbery'
	| 'memorial' | 'statueSmall' | 'statueBig' | 'sculpture' | 'betelPalm' | 'banana' | 'rice' | 'acacia' | 'riverRocks'
	| 'giantTaro' | 'flowerPot' | 'trafficLight' | 'steelFloorNet' | 'steelFloorSlab' | 'steelFloorFrame' | 'steelTop'
	| 'siteFence' | 'bollard' | 'tyreFender' | 'tetrapod' | 'seaRock'
	| RoadsideType | ScooterInstanceType | ShopSignInstanceType | HouseInstanceType;

export default interface Tile3DInstance extends Tile3DFeature {
	type: 'instance';
	instanceType: Tile3DInstanceType;
	x: number;
	y: number;
	z: number;
	scale?: number;
	rotation?: number;
	scaleX?: number;
	scaleY?: number;
	scaleZ?: number;
	rotationX?: number;
	rotationY?: number;
	rotationZ?: number;
	textureId?: number;
	seed?: number;
}
