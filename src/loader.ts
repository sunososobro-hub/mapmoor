// Loads one release of mapmoor for a page and all its workers. The game bundles this file and a local copy of dist/mapmoor.js.
//
// The page downloads the code once and hands the same text to every worker, so they cannot end up on different releases.
// Nothing is used until the page and every worker have run it and agreed; if one cannot, all of them use the local copy.
import type * as Api from './mapmoor.ts';

export type MapmoorApi = typeof Api;
export type MapmoorName = Exclude<keyof MapmoorApi, 'version' | 'build'>;
type Used<N extends MapmoorName> = Pick<MapmoorApi, N | 'version' | 'build'>;

/** One published release: the commit the CDN serves, and the build that commit must turn out to contain */
export interface ReleaseRef {
	commit: string;
	build: string;
}

/** What is needed of a Worker; one that has called receiveMapmoor() at the top of its script */
export interface WorkerLike {
	postMessage(message: unknown, transfer: Transferable[]): void;
}

export interface LoadOptions<N extends MapmoorName> {
	/** The game's line in versions.json, or 'preview' for the newest release that passed its tests */
	channel: string;
	/** Every function the game uses. A release without one of them is not used; calling one not listed is a type error */
	needs: readonly N[];
	/** Text of the bundled dist/mapmoor.js, or how to get it */
	local: string | (() => string | Promise<string>);
	/** Used when the version list cannot be read or names nothing */
	pin?: ReleaseRef;
	workers?: readonly WorkerLike[];
	/** Do not go online */
	localOnly?: boolean;
	/** Longest wait for the version list */
	versionsTimeoutMs?: number;
	/** Longest wait for everything online, workers included */
	timeoutMs?: number;
	/** Longest wait for workers to take the local copy, or for one that is added later */
	workerTimeoutMs?: number;
	/**
	 * A slow worker is not a broken one: the local copy, and a worker added later, are waited for as long as it takes, and
	 * `workerTimeoutMs` is not used. Only what is really wrong fails them: an error, another build, a missing function, or the
	 * `error` event of a worker (its script broke), which is listened for where the worker has `addEventListener`. Default false
	 */
	waitForWorkers?: boolean;
	/** When neither the online release nor the local copy worked: waits so long and goes through both again, once for each number. Default none */
	retryWaitsMs?: readonly number[];
	/**
	 * For a retry: the workers that failed are stopped, and this is asked for ones to use in their place, e.g. the same restarted.
	 * Without it the same ones are asked again, which cannot help one whose script broke
	 */
	newWorkers?: () => readonly WorkerLike[];
	fetch?: typeof fetch;
	evaluate?: (text: string) => Promise<unknown>;
}

export interface LoadTimes {
	/** Version list and code, which overlap */
	downloadMs: number;
	evaluateMs: number;
	workersMs: number;
	totalMs: number;
}

export interface Loaded<N extends MapmoorName> {
	api: Used<N>;
	source: 'online' | 'local';
	/** null for the local copy */
	commit: string | null;
	version: string;
	build: string;
	/** Why the online release was not used */
	onlineError: string | null;
	times: LoadTimes;
	/** Gives a worker made later the same release. Rejects if it does not end up with it */
	addWorker(worker: WorkerLike): Promise<void>;
}

export interface Received<N extends MapmoorName> {
	api: Used<N>;
	source: 'online' | 'local';
	commit: string | null;
	version: string;
	build: string;
}

const Repo = 'sunososobro-hub/mapmoor';
const Versions = `https://raw.githubusercontent.com/${Repo}/main/versions.json`;
const Preview = `https://raw.githubusercontent.com/${Repo}/channels/preview.json`;
const Cdn = `https://cdn.jsdelivr.net/gh/${Repo}@`;
const Hello = 'mapmoor:hello';

type ToWorker =
	{type: 'try'; id: number; text: string; build: string; needs: readonly string[]} |
	{type: 'use'; id: number; source: 'online' | 'local'; commit: string | null} |
	{type: 'stop'; reason: string};
type FromWorker = {id: number; build: string} | {id: number; error: string};

const message = (e: unknown): string => e instanceof Error ? e.message : String(e);

function isRef(v: unknown): v is ReleaseRef {
	const r = v as ReleaseRef | null | undefined;
	return !!r && typeof r === 'object' && /^[0-9a-f]{40}$/.test(r.commit) && /^[0-9a-f]{16}$/.test(r.build);
}

/** The game's own line, else "default" */
export function pickRelease(versions: unknown, channel: string): ReleaseRef | null {
	if (!versions || typeof versions !== 'object') return null;
	const v = versions as Record<string, unknown>;
	const own = Object.prototype.hasOwnProperty.call(v, channel) ? v[channel] : null;
	return isRef(own) ? own : isRef(v.default) ? v.default : null;
}

/** Rejects after `ms`. `stop` is called then, so nothing goes on in the background */
function within<T>(ms: number, what: string, work: Promise<T>, stop?: () => void): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			reject(new Error(`${what}: no answer in ${ms} ms`));
			stop?.();
		}, ms);
		work.then(resolve, reject).finally(() => clearTimeout(timer));
	});
}

/** Runs the code of a release in a page, a classic worker or a module worker, without leaving a global behind */
export async function evaluateText(text: string): Promise<unknown> {
	const host = globalThis as unknown as Record<string, unknown> & {importScripts?: (url: string) => void};
	const slot = `__mapmoor_${Math.random().toString(36).slice(2)}`;
	const url = URL.createObjectURL(new Blob(
		[`globalThis.${slot}=(()=>{${text}\nreturn Mapmoor;})();`], {type: 'text/javascript'}));
	try {
		if (typeof document !== 'undefined') {
			await new Promise<void>((resolve, reject) => {
				const script = document.createElement('script');
				script.onload = (): void => { script.remove(); resolve(); };
				script.onerror = (): void => { script.remove(); reject(new Error('the code could not be run')); };
				script.src = url;
				document.head.append(script);
			});
		} else {
			let isModule = typeof host.importScripts !== 'function';
			if (!isModule) {
				try {
					host.importScripts!(url);
				} catch (e) {
					// module workers have the function too, but it only throws
					if (!(e instanceof TypeError)) throw e;
					isModule = true;
				}
			}
			if (isModule) await import(/* webpackIgnore: true */ /* @vite-ignore */ url);
		}
		if (!host[slot]) throw new Error('the code could not be run');
		return host[slot];
	} finally {
		delete host[slot];
		URL.revokeObjectURL(url);
	}
}

/** Throws unless `candidate` is the expected build and has everything the game uses */
function checked(candidate: unknown, build: string | null, needs: readonly string[]): MapmoorApi {
	const api = candidate as Record<string, unknown> | null;
	if (!api || typeof api.build !== 'string' || typeof api.version !== 'string') throw new Error('not a mapmoor release');
	if (build !== null && api.build !== build) throw new Error(`wrong build: wanted ${build}, got ${api.build}`);
	const missing = needs.filter(name => typeof api[name] !== 'function');
	if (missing.length) throw new Error(`missing: ${missing.join(', ')}`);
	return api as unknown as MapmoorApi;
}

/** The page's end of the line to one worker */
class Link {
	private readonly port: MessagePort;
	private readonly waiting = new Map<number, (answer: FromWorker) => void>();

	/** Rejects if the worker says `error`; null where that is not listened for */
	private readonly broken: Promise<never> | null = null;

	public constructor(worker: WorkerLike, watch = false) {
		const target = worker as WorkerLike & Partial<Pick<EventTarget, 'addEventListener'>>;
		if (watch && typeof target.addEventListener === 'function') {
			this.broken = new Promise<never>((_, reject) => {
				target.addEventListener!('error', e => reject(new Error(`worker: ${(e as Partial<ErrorEvent>).message || 'broke'}`)));
			});
			this.broken.catch(() => { /* whoever asks the worker something is told */ });
		}
		const {port1, port2} = new MessageChannel();
		this.port = port1;
		port1.onmessage = (e: MessageEvent<FromWorker>): void => {
			this.waiting.get(e.data.id)?.(e.data);
			this.waiting.delete(e.data.id);
		};
		worker.postMessage({type: Hello}, [port2]);
	}

	public async try(id: number, text: string, build: string, needs: readonly string[]): Promise<void> {
		const asked = new Promise<FromWorker>(resolve => {
			this.waiting.set(id, resolve);
			this.send({type: 'try', id, text, build, needs});
		});
		const answer = await (this.broken ? Promise.race([asked, this.broken]) : asked);
		if ('error' in answer) throw new Error(`worker: ${answer.error}`);
		if (answer.build !== build) throw new Error(`worker runs another build: page ${build}, worker ${answer.build}`);
	}

	/** The worker closes the line after either of these */
	public use(id: number, source: 'online' | 'local', commit: string | null): void {
		this.send({type: 'use', id, source, commit});
	}

	public stop(reason: string): void {
		this.send({type: 'stop', reason});
		this.port.close(); // one that broke never closes its end
	}

	private send(m: ToWorker): void {
		this.port.postMessage(m);
	}
}

/** Reads the version list and the code. The pin is fetched at the same time, because it is usually the answer */
async function download(request: typeof fetch, channel: string, pin: ReleaseRef | undefined, versionsTimeoutMs: number,
	signal: AbortSignal): Promise<{ref: ReleaseRef; text: string}> {
	const code = async (ref: ReleaseRef): Promise<string> => {
		const response = await request(`${Cdn}${ref.commit}/dist/mapmoor.js`, {signal, cache: 'force-cache'});
		if (!response.ok) throw new Error(`code: HTTP ${response.status}`);
		return response.text();
	};
	const list = async (): Promise<unknown> => {
		const stop = new AbortController();
		const cancel = (): void => stop.abort();
		signal.addEventListener('abort', cancel, {once: true});
		try {
			return await within(versionsTimeoutMs, 'version list', (async () => {
				const response = await request(channel === 'preview' ? Preview : Versions, {signal: stop.signal, cache: 'no-cache'});
				return response.ok ? response.json() : null;
			})(), cancel);
		} catch {
			return null; // the pin is still good
		} finally {
			signal.removeEventListener('abort', cancel);
		}
	};
	const early = pin && code(pin);
	early?.catch(() => { /* reported below, if it is the one wanted */ });
	const ref = pickRelease(await list(), channel) ?? pin;
	if (!ref) throw new Error('no release to load');
	return {ref, text: await (early && ref.commit === pin!.commit ? early : code(ref))};
}

/**
 * Call before anything uses mapmoor. The release never changes afterwards.
 * Rejects only if the local copy does not work either, or a worker does not end up with the same build.
 */
export async function loadMapmoor<N extends MapmoorName>(options: LoadOptions<N>): Promise<Loaded<N>> {
	const {channel, needs, local, pin, workers = [], localOnly = false, versionsTimeoutMs = 5000, timeoutMs = 12000,
		workerTimeoutMs = 5000, waitForWorkers = false, retryWaitsMs = [], newWorkers,
		fetch: request = fetch.bind(globalThis), evaluate = evaluateText} = options;
	if (pin && !isRef(pin)) throw new Error('mapmoor: pin needs a 40-character commit and a 16-character build');
	const started = performance.now();
	const link = (w: WorkerLike): Link => new Link(w, waitForWorkers);
	let links = workers.map(link);
	let lastId = 0;

	const attempt = async (get: () => Promise<{ref: ReleaseRef | null; text: string}>): Promise<{
		id: number; api: MapmoorApi; ref: ReleaseRef | null; text: string; times: Omit<LoadTimes, 'totalMs'>;
	}> => {
		const id = ++lastId, to = links;
		const t0 = performance.now();
		const {ref, text} = await get();
		const t1 = performance.now();
		const api = checked(await evaluate(text), ref && ref.build, needs);
		const t2 = performance.now();
		await Promise.all(to.map(l => l.try(id, text, api.build, needs)));
		return {id, api, ref, text, times: {downloadMs: t1 - t0, evaluateMs: t2 - t1, workersMs: performance.now() - t2}};
	};
	const patiently = <T>(what: string, work: Promise<T>): Promise<T> =>
		waitForWorkers ? work : within(workerTimeoutMs, what, work);

	let onlineError: string | null = null;
	let done: Awaited<ReturnType<typeof attempt>> | null = null;
	for (let round = 0; !done; round++) {
		onlineError = localOnly ? 'local copy asked for' : null;
		if (!localOnly) {
			const abort = new AbortController();
			try {
				done = await within(timeoutMs, 'online release',
					attempt(() => download(request, channel, pin, versionsTimeoutMs, abort.signal)));
			} catch (e) {
				onlineError = message(e);
				console.warn('mapmoor: using the local copy;', onlineError);
			} finally {
				abort.abort();
			}
		}
		if (done) break;
		try {
			done = await patiently('local copy', attempt(async () => ({
				ref: null,
				text: typeof local === 'string' ? local : await local()
			})));
		} catch (e) {
			const reason = `mapmoor: ${message(e)}`, wait = retryWaitsMs[round];
			if (wait === undefined || newWorkers) for (const l of links) l.stop(reason);
			if (wait === undefined) throw new Error(reason);
			console.warn(`${reason}; trying again in ${wait} ms`);
			await new Promise(resolve => setTimeout(resolve, wait));
			if (newWorkers) links = newWorkers().map(link);
		}
	}

	const {id, api, ref, text, times} = done;
	const source = ref ? 'online' : 'local', commit = ref && ref.commit;
	for (const l of links) l.use(id, source, commit);
	return {
		api, source, commit, version: api.version, build: api.build, onlineError,
		times: {...times, totalMs: performance.now() - started},
		addWorker: async (worker): Promise<void> => {
			const added = link(worker), late = ++lastId;
			try {
				await patiently('worker', added.try(late, text, api.build, needs));
			} catch (e) {
				const reason = `mapmoor: ${message(e)}`;
				added.stop(reason);
				throw new Error(reason);
			}
			added.use(late, source, commit);
		}
	};
}

/**
 * The worker's half. Call it at the top of the worker's script, before its own message listener is added:
 * the hello from the page is taken out of the way there. Resolves once the page has settled on a release.
 */
export function receiveMapmoor<N extends MapmoorName>(options: {
	/** What this worker uses itself, besides what the page asks for */
	needs?: readonly N[];
	scope?: EventTarget;
	evaluate?: (text: string) => Promise<unknown>;
} = {}): Promise<Received<N>> {
	const {needs: own = [], scope = globalThis as unknown as EventTarget, evaluate = evaluateText} = options;
	return new Promise((resolve, reject) => {
		const tried = new Map<number, MapmoorApi>();
		const hello = (event: Event): void => {
			const e = event as MessageEvent;
			if (e.data?.type !== Hello) return;
			e.stopImmediatePropagation();
			scope.removeEventListener('message', hello);
			const port = e.ports[0];
			const answer = (m: FromWorker): void => port.postMessage(m);
			port.onmessage = async ({data: m}: MessageEvent<ToWorker>): Promise<void> => {
				if (m.type === 'try') {
					try {
						const api = checked(await evaluate(m.text), m.build, [...m.needs, ...own]);
						tried.set(m.id, api);
						answer({id: m.id, build: api.build});
					} catch (error) {
						answer({id: m.id, error: message(error)});
					}
					return;
				}
				port.close();
				if (m.type === 'stop') return reject(new Error(m.reason));
				const api = tried.get(m.id)!;
				tried.clear();
				resolve({api, source: m.source, commit: m.commit, version: api.version, build: api.build});
			};
		};
		scope.addEventListener('message', hello);
	});
}
