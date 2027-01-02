// The loader without a browser: every way the network or a worker can let us down.
import test from 'node:test';
import assert from 'node:assert/strict';
import {loadMapmoor, pickRelease, receiveMapmoor} from '../src/loader.ts';
import type {LoadOptions, WorkerLike} from '../src/loader.ts';

const Online = {commit: 'a'.repeat(40), build: 'a'.repeat(16)}, Pin = {commit: 'b'.repeat(40), build: 'b'.repeat(16)};
const code = (build: string, names = ['mapmoorInfo']): string =>
	`var Mapmoor={version:'9',build:'${build}',${names.map(n => `${n}:()=>'${build}'`).join(',')}};`;
const Local = code('c'.repeat(16));
const evaluate = async (text: string): Promise<unknown> => new Function(`${text};return Mapmoor`)();
type Answer = string | number | 'hang' | 'down';

/** A network with these answers; anything not named is a 404 */
function network(answers: Record<string, Answer>): {fetch: typeof fetch; asked: string[]} {
	const asked: string[] = [];
	return {asked, fetch: ((url: string, init?: RequestInit) => new Promise((resolve, reject) => {
		asked.push(url);
		const key = Object.keys(answers).find(k => url.includes(k)), a = key === undefined ? 404 : answers[key];
		init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
		if (a === 'down') reject(new Error('offline'));
		else if (a !== 'hang') resolve(typeof a === 'number' ? new Response('', {status: a}) : new Response(a));
	})) as typeof fetch};
}

type Scope = EventTarget & WorkerLike;
/** A worker whose script has not said anything yet */
function scope(): Scope {
	const s = new EventTarget() as Scope;
	s.postMessage = (data, transfer): void => {
		const e = Object.assign(new Event('message', {cancelable: true}), {data, ports: transfer});
		queueMicrotask(() => s.dispatchEvent(e));
	};
	return s;
}
const list = JSON.stringify({default: null, game: Online});
const good = {'versions.json': list, [Online.commit]: code(Online.build), [Pin.commit]: code(Pin.build)};
const load = (answers: Record<string, Answer>, more: Partial<LoadOptions<'mapmoorInfo'>> = {}): ReturnType<typeof loadMapmoor<'mapmoorInfo'>> =>
	loadMapmoor({channel: 'game', needs: ['mapmoorInfo'], local: Local, evaluate, fetch: network(answers).fetch,
		versionsTimeoutMs: 40, timeoutMs: 120, workerTimeoutMs: 80, ...more});

test.before(() => { console.warn = (): void => { /* every fallback says so */ }; });

test('the page and its workers get the release in the list', async () => {
	const a = scope(), b = scope();
	const got = [receiveMapmoor<'mapmoorInfo'>({scope: a, evaluate}), receiveMapmoor<'mapmoorInfo'>({scope: b, evaluate})];
	const page = await load(good, {workers: [a, b]});
	assert.deepEqual([page.source, page.commit, page.build, page.onlineError], ['online', Online.commit, Online.build, null]);
	for (const w of await Promise.all(got)) assert.deepEqual([w.source, w.commit, w.build, w.api.mapmoorInfo()], ['online', Online.commit, Online.build, Online.build]);
});

test('the code is downloaded once, however many workers there are', async () => {
	const net = network(good), workers = [scope(), scope(), scope()];
	const got = workers.map(s => receiveMapmoor({scope: s, evaluate}));
	await load({}, {fetch: net.fetch, workers});
	await Promise.all(got);
	assert.equal(net.asked.filter(u => u.endsWith('mapmoor.js')).length, 1);
});

const broken: [string, Record<string, Answer>, RegExp][] = [
	['offline', {'': 'down'}, /no release to load/],
	['the list never answers', {'versions.json': 'hang'}, /no release to load/],
	['the code is missing', {'versions.json': list}, /HTTP 404/],
	['the code never answers', {...good, [Online.commit]: 'hang'}, /no answer in 120 ms/],
	['the commit holds another build', {...good, [Online.commit]: code(Pin.build)}, /wrong build/],
	['a function the game needs is not in the release', {...good, [Online.commit]: code(Online.build, ['other'])}, /missing: mapmoorInfo/],
	['the code is cut short', {...good, [Online.commit]: code(Online.build).slice(0, 30)}, /./],
	['a web page came back instead of code', {...good, [Online.commit]: '<!doctype html>'}, /./]
];
for (const [name, answers, reason] of broken) {
	test(`local copy, for the page and the worker: ${name}`, async () => {
		const s = scope(), got = receiveMapmoor({scope: s, evaluate});
		const page = await load(answers, {workers: [s]}), worker = await got;
		assert.deepEqual([page.source, page.commit, page.build], ['local', null, 'c'.repeat(16)]);
		assert.match(page.onlineError!, reason);
		assert.deepEqual([worker.source, worker.commit, worker.build], ['local', null, page.build]);
	});
}

test('the pin stands in for a list that cannot be read or names nothing', async () => {
	for (const versions of ['down', 'hang', 500, '{', '{"game":null,"default":null}', '{"game":{"commit":"main","build":"x"}}'] as Answer[]) {
		assert.equal((await load({...good, 'versions.json': versions}, {pin: Pin})).commit, Pin.commit, String(versions));
	}
});

test('the list wins over the pin, so going back needs no new game', async () => {
	assert.equal((await load(good, {pin: Pin})).commit, Online.commit);
});

test('preview has a list of its own', async () => {
	const page = await load({'channels/preview.json': JSON.stringify({preview: Online}), 'versions.json': 'down', [Online.commit]: code(Online.build)}, {channel: 'preview'});
	assert.equal(page.commit, Online.commit);
});

test('localOnly does not go online', async () => {
	const net = network(good), page = await load({}, {fetch: net.fetch, localOnly: true});
	assert.deepEqual([page.source, net.asked.length], ['local', 0]);
});

test('one worker that cannot run the online release takes everyone to the local copy', async () => {
	const a = scope(), b = scope();
	const got = [receiveMapmoor({scope: a, evaluate}), receiveMapmoor({scope: b, evaluate: async t => {
		if (t !== Local) throw new Error('no');
		return evaluate(t);
	}})];
	const page = await load(good, {workers: [a, b]});
	assert.equal(page.source, 'local');
	assert.match(page.onlineError!, /worker: no/);
	assert.deepEqual((await Promise.all(got)).map(w => w.build), [page.build, page.build]);
});

test('a worker that insists on another build is stopped', async () => {
	const s = scope(), got = receiveMapmoor({scope: s, evaluate: () => evaluate(code(Pin.build))});
	const refused = assert.rejects(got, /wrong build/);
	await assert.rejects(load(good, {workers: [s]}), /wrong build/);
	await refused;
});

test('a worker that answers with another build is stopped, even if it has no check of its own', async () => {
	const s = scope();
	s.addEventListener('message', e => {
		const port = (e as MessageEvent).ports[0];
		port.onmessage = ({data}): void => { if (data.type === 'try') port.postMessage({id: data.id, build: Pin.build}); else port.close(); };
	});
	await assert.rejects(load(good, {workers: [s]}), /another build: page c+, worker b+/);
});

test('a worker that says nothing does not hold the page for ever', async () => {
	const s = scope();
	let port: MessagePort;
	s.addEventListener('message', e => { port = (e as MessageEvent).ports[0]; });
	await assert.rejects(load(good, {workers: [s]}), /local copy: no answer/);
	port!.close();
});

/** A worker that answers only after `ms`, as one on a busy computer */
const slow = (ms: number): (text: string) => Promise<unknown> => async text => {
	await new Promise(r => setTimeout(r, ms));
	return evaluate(text);
};

test('waitForWorkers: a slow worker is waited for, however long the other limits are', async () => {
	const s = scope(), got = receiveMapmoor({scope: s, evaluate: slow(300)});
	const page = await load(good, {workers: [s], waitForWorkers: true});
	const worker = await got;
	assert.deepEqual([page.source, worker.build], ['local', page.build]);
	assert.match(page.onlineError!, /online release: no answer/);
	const late = scope(), added = receiveMapmoor({scope: late, evaluate: slow(150)});
	await page.addWorker(late);
	assert.equal((await added).build, page.build);
});

test('without waitForWorkers the same slow worker fails, as it always did', async () => {
	const s = scope(), got = receiveMapmoor({scope: s, evaluate: slow(300)});
	const refused = assert.rejects(got, /local copy: no answer/);
	await assert.rejects(load(good, {workers: [s]}), /local copy: no answer in 80 ms/);
	await refused;
});

test('waitForWorkers: a worker whose script broke is not waited for', async () => {
	const s = scope();
	setTimeout(() => s.dispatchEvent(new Event('error')), 20);
	await assert.rejects(load(good, {workers: [s], waitForWorkers: true}), /mapmoor: worker: broke/);
});

test('a retry goes through online and local again, with the same workers', async () => {
	let tries = 0;
	const s = scope(), got = receiveMapmoor({scope: s, evaluate});
	const page = await load({'': 'down'}, {workers: [s], retryWaitsMs: [10, 10], local: () => ++tries < 2 ? 'nonsense(' : Local});
	assert.deepEqual([page.source, page.build, tries], ['local', 'c'.repeat(16), 2]);
	assert.equal((await got).build, page.build);
});

test('newWorkers: a worker whose script broke is replaced for the retry, and the online release is tried first again', async () => {
	const dead = scope(), fresh = scope();
	const stopped = assert.rejects(receiveMapmoor({scope: dead, evaluate: () => new Promise(() => { /* never */ })}), /worker: broke/);
	setTimeout(() => dead.dispatchEvent(new Event('error')), 20);
	let got: Promise<unknown>;
	const page = await load(good, {workers: [dead], waitForWorkers: true, timeoutMs: 40, retryWaitsMs: [10], newWorkers: () => {
		got = receiveMapmoor({scope: fresh, evaluate});
		return [fresh];
	}});
	assert.deepEqual([page.source, page.commit], ['online', Online.commit]);
	await Promise.all([got!, stopped]);
});

test('retries end: after the last one the workers are stopped and it is an error', async () => {
	let tries = 0;
	const s = scope(), got = receiveMapmoor({scope: s, evaluate});
	const refused = assert.rejects(got, /mapmoor:/);
	await assert.rejects(load({'': 'down'}, {workers: [s], retryWaitsMs: [5, 5, 5], local: () => { tries++; return 'nonsense('; }}), /mapmoor:/);
	assert.equal(tries, 4);
	await refused;
});

test('a worker added later gets the same release, or is refused', async () => {
	const page = await load(good), late = scope(), odd = scope();
	const got = receiveMapmoor({scope: late, evaluate});
	await page.addWorker(late);
	assert.equal((await got).build, page.build);
	const refused = assert.rejects(receiveMapmoor({scope: odd, evaluate: () => evaluate(code(Pin.build))}), /wrong build/);
	await assert.rejects(page.addWorker(odd), /wrong build/);
	await refused;
});

test('the worker\'s own messages are left alone, and the hello is not seen by its listener', async () => {
	const s = scope(), seen: unknown[] = [], got = receiveMapmoor({scope: s, evaluate});
	s.addEventListener('message', e => { seen.push((e as MessageEvent).data); });
	s.postMessage('before', []);
	await load(good, {workers: [s]});
	await got;
	s.postMessage('after', []);
	await new Promise(r => setTimeout(r));
	assert.deepEqual(seen, ['before', 'after']);
});

test('a broken local copy is an error, not half a map', async () => {
	await assert.rejects(load({}, {local: 'nonsense('}), /mapmoor:/);
	await assert.rejects(load({}, {local: code('c'.repeat(16), ['other'])}), /missing: mapmoorInfo/);
});

test('pickRelease: own line, else default, and only whole references', () => {
	assert.deepEqual(pickRelease({default: Pin, game: Online}, 'game'), Online);
	assert.deepEqual(pickRelease({default: Pin, game: null}, 'game'), Pin);
	assert.deepEqual(pickRelease({default: Pin}, 'toString'), Pin);
	for (const v of [null, 'x', {}, {default: null}, {game: {commit: Online.commit}}, {game: Online.commit}]) assert.equal(pickRelease(v, 'game'), null);
});
