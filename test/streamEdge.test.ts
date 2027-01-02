import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from './built.ts';
// @ts-expect-error plain JavaScript
import { Numbers } from './shoreCases.mjs';

// The edge of the water is read between the corners of the triangles: where a meter is not a meter on both sides it gets saw teeth (tin-apocalypse#1508)
test('a narrow stream keeps true distances at its bank and stays deep in its middle', () => {
	const halfWidth = 1.5, middle = 300;
	const line: any = { type: 'polyline', descriptor: { type: 'waterway', width: halfWidth * 2 }, nodes: [{ x: 0, y: middle }, { x: 600, y: middle }] };
	const api: any = load();
	const features: any[] = api.createShoreGround({ map: { areas: [], polylines: [line] }, scale: 1, materialNumbers: Numbers }).getFeatures();
	let atBank = 0, deepest = 0;

	for (const { positionBuffer, uvBuffer } of features) {
		for (let i = 0; i < uvBuffer.length / 2; i++) {
			const x = positionBuffer[i * 3], inside = halfWidth - Math.abs(positionBuffer[i * 3 + 2] - middle), read = uvBuffer[i * 2];

			if (x < 0 || x > 600) continue;

			// The strip of the stream itself is never counted as shallower than it is wide
			if (inside <= halfWidth / 2 && read < halfWidth - 1e-3) {
				assert.ok(Math.abs(read - inside) < 1e-3, `${inside} m inside reads ${read}`);
				atBank++;
			}

			deepest = Math.max(deepest, read);
		}
	}

	assert.ok(atBank > 100);
	assert.ok(deepest > halfWidth * 2, `the middle reads ${deepest}`);
});
