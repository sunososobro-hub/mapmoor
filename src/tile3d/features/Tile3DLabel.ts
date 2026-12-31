import Tile3DFeature from './Tile3DFeature.ts';

export default interface Tile3DLabel extends Tile3DFeature {
	type: 'label';
	position: [number, number, number];
	priority: number;
	text: string;
}
