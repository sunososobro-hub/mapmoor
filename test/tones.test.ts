// How much it rains at a place and how light the ground of its harbour is (tin-apocalypse#1395, docs/tones.md)
import test from 'node:test'; import assert from 'node:assert/strict'; import { load } from './built.ts';
const api = load();

test('rain: a station has its own number, the north is wetter than the west and Penghu is dry', () => {
	const near = (lat: number, lon: number, mm: number) => assert.ok(Math.abs(api.getYearlyRain(lat, lon)! / mm - 1) < .08, `${api.getYearlyRain(lat, lon)} for ${mm}`);
	near(25.1333, 121.7405, 3589.7); near(24.256, 120.5234, 1284.3); near(23.5655, 119.5631, 1030.5); near(22.037, 121.5583, 2978.7);
	// Green Island has no station of its own, the ones around it speak for it; nobody does for Matsu
	const green = api.getYearlyRain(22.66, 121.49)!; assert.ok(green > 1700 && green < 2900, String(green));
	assert.equal(api.getYearlyRain(26.16, 119.95), null); assert.equal(api.getYearlyRain(35.36, 138.73), null);
});
test('harbours: dry Penghu is lighter than rainy Keelung, and inland there is nothing', () => {
	const mean = (lat: number, lon: number, reach: number) => { let sum = 0, all = 0; for (let a = -reach; a <= reach; a += .001) for (let b = -reach; b <= reach; b += .001) { const { light, weight } = api.getHarbourLight(lat + a, lon + b); sum += light * weight; all += weight; } return sum / all; };
	const penghu = mean(23.565, 119.57, .02), keelung = mean(25.14, 121.75, .02); assert.ok(penghu > 1.2 && keelung < 1 && penghu > keelung * 1.4, `${penghu} ${keelung}`);
	assert.deepEqual(api.getHarbourLight(23.9, 121), { light: 1, weight: 0 }); assert.deepEqual(api.getHarbourLight(0, 0), { light: 1, weight: 0 });
});
test('nothing ends at a line: a metre on, both are nearly the same', () => {
	let most = 0, wet = 0; const of = (lat: number, lon: number) => { const { light, weight } = api.getHarbourLight(lat, lon); return 1 + (light - 1) * weight; };
	for (let i = 0; i < 4000; i++) { const lat = 22.655 + i * 1e-5 / 2; most = Math.max(most, Math.abs(of(lat + 1e-5, 121.4727) - of(lat, 121.4727))); wet = Math.max(wet, Math.abs(api.getYearlyRain(lat + 1e-5, 121.4727)! - api.getYearlyRain(lat, 121.4727)!)); }
	assert.ok(most > 0 && most < .02, String(most)); assert.ok(wet < 1, String(wet));
});
test('where the numbers come from can be shown', () => { assert.match(api.getToneSources().harbours, /Copernicus Sentinel/); assert.equal(api.getToneSources().rain, '中央氣象署'); });
