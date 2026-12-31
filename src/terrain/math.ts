// Copied from streets.gl (MIT, (c) StrandedKitty), see NOTICE: only what the heights need (docs/math.md)
interface Pair {x: number; y: number}

const toRad = (degrees: number): number => degrees * Math.PI / 180;

export function meters2degrees(x: number, z: number): {lat: number; lon: number} {
	const lon = z * 180 / 20037508.34;
	const lat = Math.atan(Math.exp(x * Math.PI / 20037508.34)) * 360 / Math.PI - 90;
	return {lat, lon};
}

export function meters2tile(x: number, z: number, zoom: number): Pair {
	const rx = (z + 20037508.34) / (2 * 20037508.34) * (1 << zoom);
	const ry = (1 - (x + 20037508.34) / (2 * 20037508.34)) * (1 << zoom);
	return {x: rx, y: ry};
}

export const getMercatorScaleFactor = (lat: number): number => 1 / Math.cos(toRad(lat));

export function getMercatorScaleFactorForTile(x: number, y: number, zoom: number): number {
	const n = Math.PI - 2 * Math.PI * y / (1 << zoom);
	return getMercatorScaleFactor(180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))));
}

export function getBarycentricCoordinatesOfPoint(point: Pair, triangle: number[]): {x: number; y: number; z: number} {
	const [ax, ay, bx, by, cx, cy] = triangle;
	const v0 = {x: bx - ax, y: by - ay};
	const v1 = {x: cx - ax, y: cy - ay};
	const v2 = {x: point.x - ax, y: point.y - ay};

	const den = v0.x * v1.y - v1.x * v0.y;
	const v = (v2.x * v1.y - v1.x * v2.y) / den;
	const w = (v0.x * v2.y - v2.x * v0.y) / den;

	return {x: 1 - v - w, y: v, z: w};
}
