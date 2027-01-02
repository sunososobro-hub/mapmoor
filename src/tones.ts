// What tells how old concrete, and later other ground, looks at a place (tin-apocalypse#1395): how much it rains there, and how light the ground of
// its harbour is seen from above. Numbers about the land only; which colors come of them is the game's. Where they are from: docs/tones.md
import {HarbourCells} from './tones/harbours.ts';

/**
 * Latitude, longitude, rain of an average year in millimetres. Central Weather Administration (中央氣象署), averages of 1991 to 2020; Kinmen 2004 to 2013.
 * None is known for Matsu
 */
const RainStations: readonly (readonly [number, number, number])[] = [
	[25.1649, 121.4489, 2072.7], [25.1826, 121.5297, 4697.1], [25.0377, 121.5149, 2329.5], [25.1621, 121.5445, 4143.7], [25.1333, 121.7405, 3589.7],
	[25.6280, 122.0797, 1753.3], [23.9751, 121.6133, 2034.5], [24.5967, 121.8574, 4435.3], [24.7640, 121.7565, 2744.5], [23.2570, 119.6675, 1097.2],
	[23.5655, 119.5631, 1030.5], [22.9933, 120.2049, 1760.6], [22.5660, 120.3157, 1968.2], [23.4959, 120.4329, 1821.8], [24.1457, 120.6841, 1762.8],
	[23.5082, 120.8132, 3940.7], [22.3557, 120.9038, 2324.6], [23.4876, 120.9595, 2902.5], [24.8279, 121.0142, 1671.1], [22.0039, 120.7463, 2051.1],
	[23.0975, 121.3734, 2067], [22.0370, 121.5583, 2978.7], [23.8813, 120.9081, 2343], [22.7522, 121.1546, 1737.6], [24.2560, 120.5234, 1284.3],
	[24.4073, 118.2893, 1093.2]
];
/** Kilometres. Farther from every station than this nothing is said */
const RainReach = 100;
/** Kilometres from a station in which its own number holds, more or less */
const RainNear = 4;

const toKilometres = (lat: number, lon: number, lat2: number, lon2: number): number =>
	Math.hypot(lat2 - lat, (lon2 - lon) * Math.cos(lat * Math.PI / 180)) * 111.32;

/** Millimetres of rain in an average year, between the stations by their distance. null where none is near */
export function getYearlyRain(lat: number, lon: number): number | null {
	let [sum, weights, nearest] = [0, 0, Infinity];

	for (const [stationLat, stationLon, rain] of RainStations) {
		const distance = toKilometres(lat, lon, stationLat, stationLon);
		const weight = 1 / (distance ** 2 + RainNear ** 2) ** 1.5;

		nearest = Math.min(nearest, distance);
		sum += weight * rain;
		weights += weight;
	}

	return nearest > RainReach ? null : sum / weights;
}

/** As tools/tones/harbours.py counts the cells: degrees, and how many lie side by side */
const [South, West, Cell, Row] = [21.5, 117.5, 0.001, 5000];
/** Kilometres from the middle of a cell to where it says nothing any more */
const HarbourReach = 0.24;
/** So much of cells around a place is as good as being in the midst of them */
const Enough = 0.6;

let harbours: Map<number, number> | null = null;

function readHarbours(): Map<number, number> {
	const bytes = atob(HarbourCells);
	const cells = new Map<number, number>();
	let cell = -1;

	for (let i = 0; i < bytes.length; i++) {
		let step = 0;

		for (let shift = 0; ; shift += 7) {
			const byte = bytes.charCodeAt(i++);

			step += (byte & 127) * 2 ** shift;

			if (byte < 128) {
				break;
			}
		}

		cell += step;
		cells.set(cell, bytes.charCodeAt(i) / 100);
	}

	return cells;
}

export interface HarbourLight {
	/** Times the light that the ground of a harbour in Taiwan usually sends back. Linear: a colour in sRGB changes by its 2.2nd root */
	light: number;
	/** 0 to 1: how much there is to it. Goes down to 0 away from the harbours, so that nothing ends at a line */
	weight: number;
}

/** How light the bare ground of a harbour is there, as satellites see it. It changes little by little from place to place */
export function getHarbourLight(lat: number, lon: number): HarbourLight {
	harbours ??= readHarbours();

	const [row, column] = [(lat - South) / Cell, (lon - West) / Cell];
	let [sum, weights] = [0, 0];

	for (let r = Math.floor(row) - 2; r <= Math.floor(row) + 2; r++) {
		for (let c = Math.floor(column) - 2; c <= Math.floor(column) + 2; c++) {
			const light = c >= 0 && c < Row ? harbours.get(r * Row + c) : undefined;

			if (light !== undefined) {
				const far = toKilometres(lat, lon, South + (r + 0.5) * Cell, West + (c + 0.5) * Cell) / HarbourReach;
				const weight = Math.max(0, 1 - far ** 2) ** 2;

				sum += weight * light;
				weights += weight;
			}
		}
	}

	return weights > 0 ? {light: sum / weights, weight: Math.min(1, weights / Enough)} : {light: 1, weight: 0};
}

export interface ToneSources {
	rain: string;
	harbours: string;
}

/** Has to be named wherever the numbers are used */
export function getToneSources(): ToneSources {
	return {rain: '中央氣象署', harbours: 'Contains modified Copernicus Sentinel data 2025–2026'};
}
