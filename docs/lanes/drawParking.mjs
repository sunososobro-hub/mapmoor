// Parking lots of all shapes, to look at: node docs/lanes/drawParking.mjs out.jpg
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const api = new Function(`${readFileSync(new URL('../../dist/mapmoor.js', import.meta.url), 'utf8')}\nreturn Mapmoor;`)();
const box = (x, z, w, d) => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]];
const Lots = [
	['長方，90 度', { outline: box(0, 0, 60, 36), gates: [[30, 0]] }], ['長方，60 度', { outline: box(0, 0, 60, 36), gates: [[30, 0]], angle: 60 }],
	['凹的', { outline: [[0, 0], [60, 0], [60, 20], [24, 20], [24, 48], [0, 48]], gates: [[60, 10]] }], ['斜的', { outline: [[0, 0], [55, 8], [48, 45], [-6, 30]], gates: [[27, 4]] }],
	['中間有房子', { outline: box(0, 0, 70, 50), holes: [box(25, 18, 20, 14)], gates: [[35, 0]] }], ['機車', { outline: box(0, 0, 20, 11), gates: [[0, 5]], kind: 'scooter' }]
];
const Width = 520, Height = 390;

const figures = Lots.map(([title, options]) => {
	const { bays, bayWidth, bayDepth, aisles, islands } = api.layoutParkingLot(options), [xs, zs] = [0, 1].map(i => options.outline.map(p => p[i]));
	const [x0, z0] = [Math.min(...xs), Math.min(...zs)], k = Math.min((Width - 20) / (Math.max(...xs) - x0), (Height - 20) / (Math.max(...zs) - z0));
	const place = ([x, z]) => `${(10 + (x - x0) * k).toFixed(1)},${(10 + (z - z0) * k).toFixed(1)}`;
	const shape = (points, style) => `<polygon points="${points.map(place).join(' ')}" ${style}/>`, line = (points, style) => `<polyline points="${points.map(place).join(' ')}" fill="none" ${style}/>`;
	const corner = ({ x, z, dx, dz }, a, b) => [x + dx * a * bayDepth / 2 - dz * b * bayWidth / 2, z + dz * a * bayDepth / 2 + dx * b * bayWidth / 2];
	const parts = [
		shape(options.outline, 'fill="#4a4d52"'), ...(options.holes ?? []).map(hole => shape(hole, 'fill="#b9b2a4"')),
		...aisles.map(({ points, width }) => line(points, `stroke="#35c2ff" opacity=".18" stroke-width="${width * k}"`)), ...aisles.map(({ points }) => line(points, 'stroke="#35c2ff" stroke-width="2"')),
		...bays.map(bay => shape([[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => corner(bay, a, b)), 'fill="none" stroke="#fff" stroke-width="1.4"') + shape([corner(bay, 0.8, 0), corner(bay, 0.3, 0.4), corner(bay, 0.3, -0.4)], 'fill="#ffe600"')),
		...islands.map(island => shape(island, 'fill="#5a9a4a"')), ...options.gates.map(gate => `<circle cx="${place(gate).split(',')[0]}" cy="${place(gate).split(',')[1]}" r="7" fill="#ff4d6d"/>`)
	];

	return `<figure><svg width="${Width}" height="${Height}">${parts.join('')}</svg><figcaption>${title}：${bays.length} 格</figcaption></figure>`;
});
const html = `<style>body{margin:0;width:1610px;background:#20242a;color:#fff;font:22px "Noto Sans CJK TC","Noto Sans TC",sans-serif;display:flex;flex-wrap:wrap;gap:10px;padding:10px;box-sizing:border-box}
figure{margin:0}svg{background:#8fa37c;display:block}figcaption{padding:6px 2px}p{width:100%;margin:4px}b{display:inline-block;width:18px;height:18px;margin:0 8px -2px 22px}</style>
${figures.join('')}<p>${[['出入口', '#ff4d6d'], ['車道', '#35c2ff'], ['車頭方向', '#ffe600'], ['分隔島', '#5a9a4a']].map(([text, color]) => `<b style="background:${color}"></b>${text}`).join('')}</p>`;
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), page = await browser.newPage({ viewport: { width: 1610, height: 900 } });
await page.setContent(html);
await page.screenshot({ path: process.argv[2], type: 'jpeg', quality: 82, fullPage: true });
await browser.close();
