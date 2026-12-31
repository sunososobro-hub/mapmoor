// How docs/b2-compare.md was measured; not run by this repository. In a tin-apocalypse checkout (dev e03f7f25):
// copy this file and mapmoor's src/materials.ts to src/_b2/, put z16 tiles of our map there as <view>_<x>_<y>.pbf, then
//   TILES=<tile folder> OUT=<result.json> npx jest src/_b2
jest.mock("pbf", () => ({__esModule: true, default: jest.requireActual("pbf")}));
jest.mock("rbush", () => ({__esModule: true, default: jest.requireActual("rbush")}));
jest.mock("straight-skeleton", () => ({SkeletonBuilder: {buildFromPolygon: (): null => null}}));
jest.mock("~/lib/tile-processing/vector/providers/fetchVectorTile", () => ({
	__esModule: true,
	default: async (x: number, y: number): Promise<ArrayBuffer> => {
		const fs = jest.requireActual("fs");
		const dir = process.env.TILES;
		const name = fs.readdirSync(dir).find((f: string) => f.endsWith(`_${x}_${y}.pbf`));
		const data = fs.readFileSync(`${dir}/${name}`);
		return data.buffer.slice(data.byteOffset, data.byteOffset + data.length);
	}
}));

import * as fs from "fs";
import Tile3DFromVectorProvider from "~/lib/tile-processing/tile3d/providers/Tile3DFromVectorProvider";
import VectorPolylineHandler from "~/lib/tile-processing/tile3d/handlers/VectorPolylineHandler";
import VectorAreaHandler from "~/lib/tile-processing/tile3d/handlers/VectorAreaHandler";
import VectorTileLineStringHandler from "~/lib/tile-processing/vector/handlers/VectorTileLineStringHandler";
import Builder from "~/lib/tile-processing/tile3d/builders/Tile3DProjectedGeometryBuilder";
import {ProjectedTextures as T} from "~/lib/tile-processing/tile3d/textures";
import {getGroundSource, getOwnGround, getTaggedGround, setGroundChoices} from "~/lib/tile-processing/tile3d/groundMaterials";
import {classifyGround, GroundQuery, ChoiceNames} from "./materials";

type Piece = {query: GroundQuery; reference: any; surface: string; honored: boolean; usual: number; drawn: number; tags?: any};
let pieces: Piece[] = [];
const rawTags = new WeakMap<object, any>();
const Kinds: Record<number, string> = {2: 'way', 3: 'relation'};
const Refs = {2: 2, 3: 3};
const name = (r: any): string | null => r && r.type === 2 ? `way/${r.id}` : r && r.type === 3 ? `relation/${r.id}` : null;

const lineProto: any = VectorTileLineStringHandler.prototype;
const originalLine = lineProto.getVectorPolylineFromGeometry;
lineProto.getVectorPolylineFromGeometry = function (...args: any[]): any {
	const result = originalLine.apply(this, args);
	rawTags.set(result.descriptor, this.tags);
	return result;
};
const polyProto: any = VectorPolylineHandler.prototype;
const originalChoose = polyProto.chooseGround;
polyProto.chooseGround = function (path: any): void {
	const usual = path.textureId;
	originalChoose.call(this, path);
	const d = this.descriptor;
	pieces.push({
		query: {kind: d.pathType, tags: {surface: d.surface}, object: name(this.osmReference), pathMaterial: d.pathMaterial ?? null},
		reference: this.osmReference, surface: d.surface, honored: d.pathType === 'footway' || d.pathType === 'roadway',
		usual, drawn: path.textureId, tags: rawTags.get(d)
	});
};
let added: number[] = null;
const originalAdd = Builder.prototype.addPolygon;
Builder.prototype.addPolygon = function (params: any): void {
	added?.push(params.textureId);
	return originalAdd.call(this, params);
};
const areaProto: any = VectorAreaHandler.prototype;
const originalSurface = areaProto.handleGenericSurface;
areaProto.handleGenericSurface = function (params: any): any {
	added = [];
	const result = originalSurface.call(this, params);
	const drawn = added[0];
	added = null;
	const d = this.descriptor;
	pieces.push({
		query: {kind: d.type, tags: {surface: d.surface}, object: name(this.osmReference), intersectionMaterial: d.intersectionMaterial},
		reference: this.osmReference, surface: d.surface,
		honored: ['pavement', 'asphalt', 'roadwayArea', 'roadwayIntersection'].includes(d.type),
		usual: params.textureId, drawn
	});
	return result;
};

const Chosen: Record<string, number> = {paving_stones: T.Pavement, concrete: T.Concrete, asphalt: T.Asphalt, cobblestone: T.Cobblestone,
	grass: T.Grass, soil: T.Soil, sand: T.Sand, rock: T.Rock};
/** The pictures Tin draws for a material code when nothing overrides it */
function usualPictures(kind: string, material: string): number[] {
	if (kind === 'roadway') {
		return ({asphalt: [T.AsphaltRoad, T.AsphaltUnmarkedRoad], concrete: [T.ConcreteRoad, T.ConcreteUnmarkedRoad],
			wood: [T.WoodRoad], cobblestone: [T.Cobblestone], dirt: [T.DirtRoad], sand: [T.SandRoad]} as any)[material] ?? [];
	}
	return ({
		asphalt: [T.Asphalt], paving_stones: [T.Pavement], wood: [T.WoodRoad], cycleway: [T.Cycleway],
		concrete: kind === 'roadwayIntersection' ? [T.ConcreteIntersection] : [T.Concrete],
		cobblestone: [T.Cobblestone], water: [T.Water], manicured_grass: [T.ManicuredGrass], garden: [T.Garden], soil: [T.Soil],
		grass: [T.Grass], rock: [T.Rock], sand: [T.Sand], farmland: [T.Farmland0, T.Farmland1, T.Farmland2],
		forest_floor: [T.ForestFloor], helipad: [T.Helipad, T.Pavement],
		pitch: [T.FootballPitch, T.BasketballPitch, T.TennisCourt, T.GenericPitch]
	} as any)[material] ?? [];
}
const Lines = ['roadway', 'footway', 'cycleway', 'runway', 'railway', 'tramway'];

function check(piece: Piece, query: GroundQuery): string | null {
	const {kind} = query;
	const answer = classifyGround(query);
	const choice = getGroundSource(piece.reference, piece.surface, piece.honored).choice;
	const notGround = kind === 'water' || kind === 'railway' || kind === 'tramway';
	const basisWanted = notGround && choice === 'object' ? 'default' : choice;
	if (kind === 'railway' || kind === 'tramway') {
		return answer.material === null && answer.basis === basisWanted && piece.drawn === piece.usual ? null : 'rail';
	}
	if (answer.basis !== basisWanted) return `basis ${JSON.stringify(answer)} want ${basisWanted}`;
	let expected: number[];
	if (answer.basis === 'object') {
		expected = [Chosen[answer.material]];
	} else if (answer.basis === 'surface' && (!Lines.includes(kind) || kind === 'footway' || answer.material === 'paving_stones')) {
		// an area or footway whose tag says what it has anyway keeps its picture
		expected = [Chosen[answer.material]];
		if (Chosen[answer.material] === piece.usual) expected = [piece.usual];
	} else {
		expected = usualPictures(kind, answer.material);
	}
	// Tin keeps the picture when the chosen one is the one it has
	return expected.includes(piece.drawn) ? null : `picture ${kind} ${JSON.stringify(query)} -> ${JSON.stringify(answer)} drawn ${piece.drawn} usual ${piece.usual}`;
}

const provider = new Tile3DFromVectorProvider({overpassEndpoint: '', heightPromise: async (p): Promise<Float64Array> => new Float64Array(p.length / 2)});
beforeAll(() => {
	(<const>['log', 'warn', 'error']).forEach(k => jest.spyOn(console, k).mockImplementation((): void => null));
});

it('gives the same as Tin, piece by piece', async () => {
	const files = fs.readdirSync(process.env.TILES).filter(f => f.endsWith('.pbf')).sort();
	const tiles: Record<string, {pieces: Piece[]; choices: Record<string, string>}> = {};
	const report: string[] = [];
	const totals: Record<string, any> = {};

	for (const withChoices of [false, true]) {
		for (const file of files) {
			const [view, x, y] = file.replace('.pbf', '').split('_');
			let choices: Record<string, string> = {};
			if (withChoices) {
				const names = [...new Set(tiles[file].pieces.map(p => p.query.object).filter(Boolean))].sort();
				names.forEach((n, i) => i % 3 === 0 && (choices[n] = ChoiceNames[i / 3 % ChoiceNames.length]));
			}
			setGroundChoices(choices);
			pieces = [];
			await provider.getCollection({x: +x, y: +y, zoom: 16});
			if (!withChoices) tiles[file] = {pieces, choices};
			const key = `${view}${withChoices ? ' +choices' : ''}`;
			const t = totals[key] ??= {pieces: 0, object: 0, surface: 0, default: 0, byTags: 0, different: 0};
			for (const p of pieces) {
				const query = {...p.query, choices};
				const bad = check(p, query);
				const answer = classifyGround(query);
				t.pieces++;
				t[answer.basis]++;
				if (bad) { t.different++; report.length < 20 && report.push(`${file}: ${bad}`); }
				// the same from the tags alone, where the line is its own path
				if (p.tags && p.tags.pathType && (p.query.kind === 'roadway' || p.query.kind === 'footway')) {
					const {pathMaterial, ...rest} = query;
					const fromTags = classifyGround({...rest, tags: {surface: p.surface, pathType: p.tags.pathType}});
					t.byTags++;
					if (fromTags.material !== answer.material || fromTags.basis !== answer.basis) {
						t.different++; report.length < 20 && report.push(`${file}: tags ${p.tags.pathType} ${p.surface} ${JSON.stringify([fromTags, answer])}`);
					}
				}
			}
		}
	}

	// Time: everything each tile asks, the old way and the new
	setGroundChoices({'way/1': 'sand'});
	const choices = {'way/1': 'sand'};
	const lists = Object.values(tiles).map(t => t.pieces.map(p => ({p, tags: {surface: p.surface}})));
	let sink = 0;
	const old = (): void => {
		for (const list of lists) for (const {p} of list) {
			const line = Lines.includes(p.query.kind);
			const tagged = line ? p.query.kind === 'footway' || p.query.kind === 'roadway' && p.surface === 'paving_stones' : p.honored;
			const c = getOwnGround(p.reference, 1.1) ?? (tagged ? getTaggedGround(p.surface, 1.1) : null);
			sink += (c ? c.textureId : 0) + getGroundSource(p.reference, p.surface, p.honored).choice.length;
		}
	};
	const Materials: Record<string, {textureId: number; meters?: number; units?: number}> = {paving_stones: {textureId: 1, meters: 1.6}, concrete: {textureId: 39, meters: 3}, asphalt: {textureId: 2, units: 20}, cobblestone: {textureId: 3, units: 6}, grass: {textureId: 24, units: 25}, soil: {textureId: 23, units: 25}, sand: {textureId: 11, units: 12}, rock: {textureId: 10, units: 32}};
	const fresh = (): void => {
		for (const list of lists) for (const {p, tags} of list) {
			const a = classifyGround({kind: p.query.kind, tags, object: name(p.reference), choices,
				pathMaterial: p.query.pathMaterial, intersectionMaterial: p.query.intersectionMaterial});
			const m = a.basis !== 'default' ? Materials[a.material] : null;
			sink += (m ? m.textureId : 0) + a.basis.length;
		}
	};
	const time = (f: () => void): number => {
		const runs: number[] = [];
		for (let i = 0; i < 40; i++) f();
		for (let i = 0; i < 15; i++) {
			const start = process.hrtime.bigint();
			for (let j = 0; j < 20; j++) f();
			runs.push(Number(process.hrtime.bigint() - start) / 1e6 / 20 / lists.length);
		}
		return runs.sort((a, b) => a - b)[7];
	};
	const a = time(old), b = time(fresh), c = time(old), d = time(fresh);
	fs.writeFileSync(process.env.OUT, JSON.stringify({tiles: files.length, totals, report,
		msPerTile: {old: [a, c], new: [b, d]}, sink: sink > 0}, null, 1));
	expect(report).toEqual([]);
}, 900000);
