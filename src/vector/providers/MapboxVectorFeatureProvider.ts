import VectorFeatureCollection from '../features/VectorFeatureCollection.ts';
import VectorArea from '../features/VectorArea.ts';
import PBFGeometryParser, {PBFPolygon} from './pbf/PBFGeometryParser.ts';
import MapboxAreaHandler from '../handlers/MapboxAreaHandler.ts';
import Pbf from 'pbf';
import type {FeatureProvider} from '../types.ts';
import VectorNode from '../features/VectorNode.ts';
import {VectorAreaDescriptor} from '../qualifiers/descriptors.ts';

import {Tile as proto} from './pbf/vector_tile.cjs';

export default class MapboxVectorFeatureProvider implements FeatureProvider<VectorFeatureCollection> {
	private readonly endpointTemplate: string;

	public constructor(endpointTemplate: string) {
		this.endpointTemplate = endpointTemplate;
	}

	public async getCollection(
		{
			x,
			y,
			zoom
		}: {
			x: number;
			y: number;
			zoom: number;
		}
	): Promise<VectorFeatureCollection> {
		const areas: VectorArea[] = [];
		const nodes: VectorNode[] = [];
		const polygons = await this.fetchTile(x, y, zoom);

		for (const [name, polygonList] of Object.entries(polygons)) {
			for (const polygon of polygonList) {
				const handler = new MapboxAreaHandler({
					type: name as VectorAreaDescriptor['type']
				});

				for (const ring of polygon) {
					handler.addRing(ring);
				}

				for (const area of handler.getFeatures()) {
					areas.push(area);
				}
			}
		}

		return {
			nodes,
			polylines: [],
			areas
		};
	}

	private async fetchTile(x: number, y: number, zoom: number): Promise<Record<string, PBFPolygon[]>> {
		const size = 40075016.68 / (1 << zoom);
		const polygons: Record<string, PBFPolygon[]> = {
			water: [],
			forest: [],
			shrubbery: [],
			farmland: [],
		};
		const url = this.buildRequestURL(x, y, zoom);
		const response = await fetch(url, {
			method: 'GET'
		});

		if (response.status !== 200) {
			const error = await response.json();

			if (error?.message === 'Tile not found') {
				return polygons;
			}
		}

		const pbf = new Pbf(await response.arrayBuffer());
		const obj = proto.read(pbf);

		for (const layer of obj.layers) {
			const name = layer.name;
			const keys = layer.keys;
			const values = layer.values;

			if (name === 'water') {
				for (const feature of layer.features) {
					const polygon = PBFGeometryParser.convertCommandsToPolygon(feature.geometry, layer.extent, size);

					polygons.water.push(polygon);
				}
			}

			if (name === 'landuse') {
				for (const {geometry, tags} of layer.features) {
					const tagsMap: Record<string, string> = {};

					for (let i = 0; i < tags.length; i += 2) {
						const key = keys[tags[i]];
						const value = values[tags[i + 1]];

						tagsMap[key] = value.string_value;
					}

					if (tagsMap.type === 'wood' || tagsMap.type === 'forest') {
						const polygon = PBFGeometryParser.convertCommandsToPolygon(geometry, layer.extent, size);
						polygons.forest.push(polygon);
					}

					if (tagsMap.type === 'scrub') {
						const polygon = PBFGeometryParser.convertCommandsToPolygon(geometry, layer.extent, size);
						polygons.shrubbery.push(polygon);
					}

					if (tagsMap.type === 'farmland') {
						const polygon = PBFGeometryParser.convertCommandsToPolygon(geometry, layer.extent, size);
						polygons.farmland.push(polygon);
					}
				}
			}
		}

		return polygons;
	}

	private buildRequestURL(x: number, y: number, zoom: number): string {
		return Object.entries({x, y, z: zoom}).reduce((url, [key, value]) => url.replace(`{${key}}`, value.toString()), this.endpointTemplate);
	}
}