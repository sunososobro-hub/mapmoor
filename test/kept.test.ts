import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// The piece cache of the map files, moved from tin-apocalypse with its tests (#4). The built code, as a game runs it
const code = readFileSync(new URL('../dist/mapmoor.js', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/** A fresh copy with its own browser store and server */
function setup({ hasStore = true } = {}) {
	const kept = new Map<string, ArrayBuffer>(), opened: string[] = [], asked: string[] = [];
	let fail = false, puts = 0, isFull = false;
	const store = {
		match: async (key: string) => kept.has(key) ? new Response(kept.get(key)!.slice(0)) : undefined,
		put: async (key: string, answer: Response) => { puts++; if (isFull) { isFull = false; throw new Error('QuotaExceededError'); } kept.set(key, await answer.arrayBuffer()); },
		keys: async () => [...kept.keys()],
		delete: async (key: string) => kept.delete(key)
	};
	const fetch = async (url: string, options: { headers: Headers }) => {
		const range = new Headers(options.headers).get('range')!;
		asked.push(`${url} ${range}`);
		if (fail) { fail = false; return new Response('', { status: 429 }); }
		const [, from, to] = /bytes=(\d+)-(\d+)/.exec(range)!;
		return new Response(new Uint8Array(+to - +from + 1).fill(+from % 256), { status: 206 });
	};
	const caches = hasStore ? { open: async (name: string) => { opened.push(name); return store; } } : undefined;
	const api = new Function('fetch', 'caches', `${code}\nreturn Mapmoor;`)(fetch, caches);
	const source = (url = 'https://map.test/a.pmtiles', name?: string) => api.createKeptSource(url, name);
	const read = async (offset: number, from = source()) => new Uint8Array((await from.getBytes(offset, 9)).data)[0];
	return { kept, opened, asked, source, read, failNext: () => { fail = true; }, fillStore: () => { isFull = true; }, puts: () => puts };
}

test('a piece is downloaded once, also for the next page, in the store the caller names', async () => {
	const s = setup(), from = s.source(undefined, 'some-game');
	assert.equal(await s.read(7, from), 7);
	await settle();
	assert.equal(await s.read(7, from), 7);
	assert.equal(await s.read(7, s.source(undefined, 'some-game')), 7);
	assert.equal(s.asked.length, 1);
	assert.deepEqual(s.opened, ['some-game']);
});

test('another file and another piece are not mixed up', async () => {
	const s = setup();
	await s.read(7);
	await settle();
	await s.read(8);
	await s.read(7, s.source('https://map.test/b.pmtiles'));
	assert.equal(s.asked.length, 3);
});

test('an error of the server is passed on and not kept', async () => {
	const s = setup();
	s.failNext();
	await assert.rejects(s.read(7), /429/);
	await settle();
	assert.equal(s.kept.size, 0);
	assert.equal(await s.read(7), 7);
});

test('the oldest go when there are too many', async () => {
	const s = setup(), from = s.source();
	for (let i = 0; i < 3100; i++) await s.read(i, from);
	await settle();
	assert.equal(s.kept.size, 2400);
	assert.equal(s.kept.has('https://map.test/a.pmtiles?piece=0-9'), false);
});

test('without a store, or with a full one, the map loads as before', async () => {
	const s = setup();
	s.fillStore();
	await s.read(1);
	await settle();
	await s.read(2);
	await settle();
	assert.equal(s.puts(), 1);
	assert.equal(await setup({ hasStore: false }).read(3), 3);
});
