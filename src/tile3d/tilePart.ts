import type Tile3DFeature from './features/Tile3DFeature.ts';
import type Handler from './handlers/Handler.ts';
import type {RequestedHeightParams} from './handlers/Handler.ts';

/** A piece of a tile that is made in two steps: it asks for heights, then gives what there is */
export interface TilePart {
	getRequestedHeightPositions(): RequestedHeightParams | null;
	getFeatures(): Tile3DFeature[];
}

/** The heights of all handlers in one question */
export function join(handlers: Handler[]): TilePart {
	return {
		getRequestedHeightPositions: (): RequestedHeightParams | null => {
			const asked = handlers.map(handler => handler.getRequestedHeightPositions()).filter(Boolean);

			if (asked.length === 0) {
				return null;
			}

			const positions = new Float64Array(asked.reduce((sum, one) => sum + one.positions.length, 0));
			let at = 0;

			for (const one of asked) {
				positions.set(one.positions, at);
				at += one.positions.length;
			}

			return {
				positions,
				callback: (heights): void => {
					let from = 0;

					for (const {positions: {length}, callback} of asked) {
						callback(heights.slice(from, from += length / 2));
					}
				}
			};
		},
		getFeatures: (): Tile3DFeature[] => handlers.flatMap(handler => handler.getFeatures())
	};
}

export function withScale<T extends Handler>(handler: T, scale: number): T {
	handler.setMercatorScale(scale);

	return handler;
}
