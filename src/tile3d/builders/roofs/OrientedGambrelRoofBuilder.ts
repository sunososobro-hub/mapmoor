import Vec2 from '../../../math/Vec2.ts';
import OrientedRoofBuilder from './OrientedRoofBuilder.ts';

export default class OrientedGambrelRoofBuilder extends OrientedRoofBuilder {
    protected splits: Vec2[] = [
		new Vec2(0, 0),
		new Vec2(0.15, 0.8),
		new Vec2(0.5, 1),
		new Vec2(0.85, 0.8),
		new Vec2(1, 0),
    ];
	protected isSmooth: boolean = false;
	protected respectDirection: boolean = false;
}
