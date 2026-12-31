// Tin's own builder, as the files that have not moved yet call it: with the numbers of pictures
import Builder from '../../../src/tile3d/builders/Tile3DProjectedGeometryBuilder.ts';
import type Tile3DMultipolygon from '../../../src/tile3d/builders/Tile3DMultipolygon.ts';
import {materialNumbers, toMaterial} from './numbers.ts';

type WithNumber<T> = Omit<T, 'material'> & {textureId: number};
const named = <T extends {material: unknown}>({textureId, ...rest}: WithNumber<T>): T => <T><unknown>{...rest, material: toMaterial(textureId)};
type Params<K extends 'addPolygon' | 'addFringe' | 'addPath' | 'addFence' | 'addExtrudedPath'> = Parameters<Builder[K]>[0];

export default class Tile3DProjectedGeometryBuilder {
	private readonly builder: Builder;
	public constructor(multipolygon?: Tile3DMultipolygon) { this.builder = new Builder(materialNumbers, multipolygon); }
	public addRing(...args: Parameters<Builder['addRing']>): void { this.builder.addRing(...args); }
	public setZIndex(value: number): void { this.builder.setZIndex(value); }
	public addPolygon(params: WithNumber<Params<'addPolygon'>>): void { this.builder.addPolygon(named(params)); }
	public addFringe(params: WithNumber<Params<'addFringe'>>): void { this.builder.addFringe(named(params)); }
	public addPath(params: WithNumber<Params<'addPath'>>): void { this.builder.addPath(named(params)); }
	public addFence(params: WithNumber<Params<'addFence'>>): void { this.builder.addFence(named(params)); }
	public addExtrudedPath(params: WithNumber<Params<'addExtrudedPath'>>): void { this.builder.addExtrudedPath(named(params)); }
	public getGeometry(): ReturnType<Builder['getGeometry']> { return this.builder.getGeometry(); }
	public getTerrainMaskGeometry(): ReturnType<Builder['getTerrainMaskGeometry']> { return this.builder.getTerrainMaskGeometry(); }
}
