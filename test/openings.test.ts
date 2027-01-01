// The one rule for openings (tin-apocalypse#1203): on no house of the map is a painted window where a shutter stands.
// A new make of house, facade or shop front is drawn from the same questions and is held to it without being listed here
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { materialNumbers } from './roadTile.mjs';
// @ts-ignore no types
import { buildingNumbers } from './buildingTile.mjs';

const api: any = load();
const { values } = inside("export * as values from '../test/buildings/tin/values.ts';");
const names: string[] = api.getBuildingMaterials();
const colors = { ...values.Colors, shutterWall: 0x8f8b80 };
const toRGB = (c: number): string => [c >> 16, (c >> 8) & 0xff, c & 0xff].join();
const Shutters: string[] = colors.shutter.map(toRGB);
const isWindow = (id: number): boolean => names[id]!.endsWith('_window');

const rect = (from: number, to: number, bottom: number, top: number) => ({ from, to, bottom, top });

describe('the rule', () => {
	test('a way in wins over what is only painted, and nothing stands on anything', () => {
		const painted = { kind: 'shutter', ...rect(0, 3.6, 0, 3) }, door = { kind: 'door', isWayIn: true, ...rect(1, 2.4, 0, 2.4) };
		const window = { kind: 'window', ...rect(3, 4, 1, 2) };
		assert.deepEqual(api.fitOpenings([window, painted, door]), { kept: [door, window], dropped: [painted] });
	});

	test('a front too narrow for two keeps the shutter that is a way in', () => {
		const shutter = { kind: 'shutter', isWayIn: true, ...rect(-1.85, 1.85, 0.15, 2.9) }, small = { kind: 'door', isWayIn: true, ...rect(-1.75, -0.55, 0.15, 2.25) };
		assert.deepEqual(api.fitOpenings([small, shutter]).kept, [shutter]);
	});

	test('an empty piece left by a cut is no trouble to paint', () => {
		assert.deepEqual(api.paintOverWindows([[]], [rect(0, 1, 0, 1)], [0, 0, 4, 0], () => 1), [[]]);
	});

	test('a home has one shutter', () => {
		const a = { kind: 'shutter', home: 1, ...rect(0, 2, 0, 3) }, b = { kind: 'shutter', home: 1, ...rect(3, 5, 0, 3) };
		assert.deepEqual(api.fitOpenings([a, b]).kept, [a]);
		assert.deepEqual(api.findOpeningFaults([a, b]), ['2 shutters in one home']);
		assert.deepEqual(api.findOpeningFaults([a, { kind: 'window', ...rect(1, 3, 1, 2) }]), ['shutter on window']);
		// side by side is not on top
		assert.deepEqual(api.findOpeningFaults([a, { kind: 'window', ...rect(2, 3, 1, 2) }]), []);
	});
});

const node = (x: number, y: number): any => ({ type: 'node', osmReference: null, descriptor: null, x, y, rotation: 0 });

/** One house on a road, turned and on a slope, as the map builds it */
function build(kind: string, material: string, levels: number, width: number, angle: number, slope: number, floorToRoad: boolean): any {
	const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
	const turn = ([x, z]: number[]): any => node(300 + x! * cos - z! * sin, 300 + x! * sin + z! * cos);
	const house = {
		type: 'area', osmReference: { type: 0, id: Math.round(width * 100 + angle * 10 + levels) },
		descriptor: {
			type: 'building', buildingKind: kind, buildingLevels: levels, buildingHeight: levels * 3.2, buildingMinHeight: 0,
			buildingRoofHeight: 0, buildingRoofType: 'flat', buildingFacadeMaterial: material, buildingFacadeColor: 0xffffff,
			buildingRoofMaterial: 'concrete', buildingRoofColor: 0x808080, buildingWindows: true, buildingFoundation: slope > 0
		},
		rings: [{ type: 1, nodes: [[width, 0], [0, 0], [0, -10], [width, -10], [width, 0]].map(turn) }]
	};
	const road = {
		type: 'polyline', osmReference: { type: 1, id: 1 }, descriptor: { type: 'path', pathType: 'roadway', roadClass: 'residential', width: 6 },
		nodes: [[-30, 6], [width + 30, 6]].map(turn)
	};
	const area = api.createAreas({
		map: { areas: [house], polylines: [road] }, scale: 1, ground: { materialNumbers: materialNumbers(api) },
		buildings: { materialNumbers: buildingNumbers(api), colors, houseWidth: 4.5, signShape: values.Signs, floorToRoad }
	});
	const request = area.getRequestedHeightPositions();
	// The land rises along the front and away from the road
	request.callback(new Float64Array(request.positions.length / 2).map((_, i) => 20 + (request.positions[i * 2] + request.positions[i * 2 + 1]) * slope));
	return area.getFeatures().find((f: any) => f.type === 'extruded');
}

/** What is wrong on the walls that have shutters: the faults, and how many shutters were looked at */
function scan(g: any): { faults: string[]; shutters: number } {
	const vertices = [...g.textureIdBuffer].map((textureId: number, i: number) => ({
		textureId, position: [...g.positionBuffer.slice(i * 3, i * 3 + 3)] as number[], uv: [...g.uvBuffer.slice(i * 2, i * 2 + 2)] as number[]
	}));
	const panels: { line: number[]; low: number; top: number }[] = [];
	for (let i = 0; i < vertices.length; i += 3) {
		const t = vertices.slice(i, i + 3);
		if (names[t[0]!.textureId] !== 'roof_metal' || !Shutters.includes([...g.colorBuffer.slice(i * 3, i * 3 + 3)].join()) || Math.abs(g.normalBuffer[i * 3 + 1]) > 0.5) continue;
		const ys = t.map(v => v.position[1]!), [a, b] = [t[0]!.position, t.find(v => Math.hypot(v.position[0]! - t[0]!.position[0]!, v.position[2]! - t[0]!.position[2]!) > 0.1)!.position];
		panels.push({ line: [a[0]!, a[2]!, b[0]!, b[2]!], low: Math.min(...ys), top: Math.max(...ys) });
	}
	const faults: string[] = [];
	for (const { line, low, top } of panels) {
		const [x0, z0, x1, z1] = line as [number, number, number, number], length = Math.hypot(x1 - x0, z1 - z0);
		const windows = api.findPaintedWindows(vertices, line, isWindow).map((w: any) => ({ kind: 'window', ...w }));
		const shutter = { kind: 'shutter', ...rect(0, length, low, top) };
		faults.push(...windows.filter((w: any) => api.findOpeningFaults([shutter, w]).length).map(() => 'shutter on window'));
	}
	return { faults, shutters: panels.length };
}

describe('houses of the map', () => {
	const kinds = ['house', 'yes', 'residential', 'apartments', 'retail', 'commercial', 'terrace', 'detached'];
	const materials = ['plaster', 'brick', 'tile', 'pebble', 'cementBlock', 'wood', 'stone'];
	const widths = [3, 3.6, 4.5, 6, 9, 13, 22];

	for (const floorToRoad of [false, true]) {
		test(`have no window where a shutter stands, on flat ground and slopes${floorToRoad ? ', the floor level with the road' : ''}`, () => {
			let houses = 0, shutters = 0;
			const faults: string[] = [];
			for (const [i, width] of widths.entries()) for (const angle of [0, 0.4, Math.PI / 2, 2.2, Math.PI, 4.3]) for (const slope of [0, 0.03, 0.1, 0.25]) {
				const [kind, material, levels] = [kinds[(i + houses) % kinds.length]!, materials[houses % materials.length]!, 1 + houses % 7];
				const geometry = build(kind, material, levels, width, angle, slope, floorToRoad);
				const found = scan(geometry);
				houses++;
				shutters += found.shutters;
				faults.push(...found.faults.map(f => `${kind} ${material} ${levels} floors ${width} m, turned ${angle.toFixed(1)}, slope ${slope}: ${f}`));
			}
			assert.ok(shutters > houses, `${shutters} shutter triangles on ${houses} houses`);
			assert.deepEqual(faults.slice(0, 5), [], `${faults.length} faults on ${houses} houses`);
		});
	}
});
