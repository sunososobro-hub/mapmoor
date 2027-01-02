// Everything a game can call. Names here can only be added, never renamed, removed or given another meaning.

/** Set by scripts/build.mjs. `build` changes with every change of content, so two copies with the same build are the same code. */
declare const __VERSION__: string, __BUILD__: string;

export * from './materials.ts';
export * from './neighbours.ts';
export * from './settlement.ts';
export * from './placement.ts';
export * from './snow.ts';
export * from './forestTypes.ts';
export * from './tones.ts';
export * from './forestRoom.js';
export * from './vector.js';
export * from './earthworks.js';
export * from './terrain.js';
export * from './roads.js';
export * from './buildings.js';
export * from './shore.js';
export * from './bridges.js';
export * from './motorways.js';
export * from './places.js';

export const version: string = __VERSION__;
export const build: string = __BUILD__;

export interface MapmoorInfo {
	name: 'mapmoor';
	version: string;
	build: string;
	/** Has to be visible wherever the map is */
	attribution: string;
}

/** Which copy is running, and the credit the map data asks for */
export function mapmoorInfo(): MapmoorInfo {
	return {name: 'mapmoor', version, build, attribution: '© OpenStreetMap contributors'};
}
