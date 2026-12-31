import CurvedRoofBuilder from './CurvedRoofBuilder.ts';
import Vec2 from '../../../math/Vec2.ts';

export default class PyramidalRoofBuilder extends CurvedRoofBuilder {
	protected splits: Vec2[] = [
		new Vec2(0, 1),
		new Vec2(1, 0)
	];
	protected isEdgy = true;
}
