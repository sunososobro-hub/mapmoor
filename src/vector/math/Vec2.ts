// Copied from streets.gl (MIT, (c) StrandedKitty), see NOTICE: only what the vector code calls (docs/math.md)
export default class Vec2 {
	public x: number;

	public y: number;

	public constructor(x = 0, y = 0) {
		this.x = x;
		this.y = y;
	}

	public set(x: number, y: number): void {
		this.x = x;
		this.y = y;
	}

	public static sub(a: Vec2, b: Vec2): Vec2 {
		return new Vec2(a.x - b.x, a.y - b.y);
	}

	public static rotate(v: Vec2, angle: number): Vec2 {
		return new Vec2(
			v.x * Math.cos(angle) - v.y * Math.sin(angle),
			v.x * Math.sin(angle) + v.y * Math.cos(angle)
		);
	}

	public static clone(v: Vec2): Vec2 {
		return new this(v.x, v.y);
	}
}
