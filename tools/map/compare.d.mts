export type Same = 'bytes' | 'packing' | 'order' | 'different';
export interface Archive { header: Record<string, unknown>; metadata: Record<string, unknown>; tiles: Map<number, Buffer> }
export interface Comparison { bytes: number; packing: number; order: number; different: number[]; missing: number[]; added: number[] }
export function readArchive(file: Buffer): Archive;
export function contentOf(tile: Uint8Array): string[];
export function compareTiles(a: Buffer, b: Buffer, settings?: {compression?: number; isVector?: boolean}): Same;
export function compareArchives(a: Archive, b: Archive): Comparison;
export function countLayer(archive: Archive, name: string): Map<number, {tiles: number; things: number}>;
export function hasKey(archive: Archive, layer: string, key: string): boolean;
export function differentBeyond(a: Archive, b: Archive, ids: number[], name: string | null, added?: [string, string] | null): number[];
export function withoutNumbers(content: string[], first: number): string[];
export function changesBeyondNumbers(a: Archive, b: Archive, ids: number[], first: number): {tiles: number; layers: Record<string, {tiles: number; gone: number; come: number}>};
