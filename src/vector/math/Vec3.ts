// Copied from streets.gl (MIT, (c) StrandedKitty), see NOTICE: only what the vector code calls (docs/math.md)
export default class Vec3 {
	public x: number;

	public y: number;

	public z: number;

	public constructor(x = 0, y = 0, z = 0) {
		this.x = x;
		this.y = y;
		this.z = z;
	}
}
