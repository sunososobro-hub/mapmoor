// Who may write the map files (tools/map/worker.js), and that a file cannot get a name that is not its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readdirSync, readFileSync} from 'node:fs';
import worker from '../tools/map/worker.js';

type Claims = Record<string, string | number | undefined>;
const base64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
const RSA = {name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'};
const github = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']), stranger = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', github.publicKey);
globalThis.fetch = async () => Response.json({keys: [{...jwk, kid: 'one'}]});

async function token(claims: Claims, {key = github.privateKey, alg = 'RS256'} = {}): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	const text = base64({alg, kid: 'one'}) + '.' + base64({iss: 'https://token.actions.githubusercontent.com', aud: 'tiecuo-map', exp: now + 300, nbf: now - 10, ...claims});
	return text + '.' + Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, Buffer.from(text))).toString('base64url');
}

const run = (repo: string, id: string, workflow: string, more: Claims = {}): Claims => ({
	repository: repo, repository_id: id, repository_owner_id: '243713070', ref: 'refs/heads/main', event_name: 'workflow_dispatch',
	workflow_ref: `${repo}/.github/workflows/${workflow}@refs/heads/main`, ...more
});
const tin = (workflow = 'map.yml', more?: Claims): Claims => run('sunososobro-hub/tin-apocalypse', '1', workflow, more);
const mapmoor = (workflow = 'map.yml', more?: Claims): Claims => run('sunososobro-hub/mapmoor', '1518886706', workflow, more);

/** As much of an R2 bucket as the writer uses */
class Bucket {
	files = new Map<string, Buffer>();
	uploads = new Map<string, {key: string; parts: Map<number, Buffer>}>();
	async head(key: string): Promise<object | null> { return this.files.has(key) ? {} : null; }
	async get(key: string): Promise<object | null> {
		const file = this.files.get(key);
		return file ? {body: new Response(new Uint8Array(file)).body, httpEtag: '"x"', writeHttpMetadata: () => {}} : null;
	}
	async put(key: string, body: BodyInit, {sha256}: {sha256?: string} = {}): Promise<{size: number}> {
		const file = Buffer.from(await new Response(body).arrayBuffer());
		if (sha256 && createHash('sha256').update(file).digest('hex') !== sha256) throw new Error('the SHA-256 is another');
		this.files.set(key, file);
		return {size: file.length};
	}
	async delete(key: string): Promise<void> { this.files.delete(key); }
	async createMultipartUpload(key: string): Promise<{uploadId: string}> {
		const uploadId = `up${this.uploads.size}`;
		this.uploads.set(uploadId, {key, parts: new Map()});
		return {uploadId};
	}
	resumeMultipartUpload(key: string, id: string): object {
		return {
			uploadPart: async (n: number, body: BodyInit) => {
				this.uploads.get(id)!.parts.set(n, Buffer.from(await new Response(body).arrayBuffer()));
				return {partNumber: n, etag: 'x'};
			},
			complete: async (parts: {partNumber: number}[]) => {
				const upload = this.uploads.get(id);
				if (!upload || upload.key !== key) throw new Error('no such upload');
				this.uploads.delete(id);
				return this.put(key, new Uint8Array(Buffer.concat(parts.map(p => upload.parts.get(p.partNumber)!))));
			}
		};
	}
}

const [LIVE, TEST] = ['v/map.json', 'v/map-test.json'];
const content = Buffer.from('a map'), sha256 = createHash('sha256').update(content).digest('hex'), name = `t/${sha256.slice(0, 40)}.pmtiles`;
const old = `t/${'1'.repeat(40)}.pmtiles`;

function bucket(): Bucket {
	const own = new Bucket();
	own.files.set(old, Buffer.from('the map of yesterday'));
	own.files.set(LIVE, Buffer.from(JSON.stringify({file: old})));
	return own;
}

async function ask(own: Bucket, method: string, path: string, by: Claims | string | null, body?: string | Uint8Array<ArrayBuffer>): Promise<{status: number; json: Record<string, unknown>}> {
	const authorization = by === null ? undefined : `Bearer ${typeof by === 'string' ? by : await token(by)}`;
	const answer = await worker.fetch(new Request(`https://writer/${path}`, {method, body, headers: authorization ? {authorization} : {}}), {BUCKET: own});
	return {status: answer.status, json: await answer.json() as Record<string, unknown>};
}

const point = (own: Bucket, path: string, by: Claims | string | null): Promise<{status: number}> => ask(own, 'PUT', path, by, JSON.stringify({file: old, area: 'moved'}));

/** What upload.py does; `full` is the sha256 it says the file has, null for the one of Tin that says nothing */
async function upload(own: Bucket, by: Claims, {file = content, full = sha256 as string | null, key = name} = {}): Promise<{status: number; json: Record<string, unknown>}> {
	const more = full === null ? '' : `sha256=${full}&`;
	const start = await ask(own, 'POST', `${key}?${more}`, by);
	if (start.status !== 200 || start.json.there) return start;
	const parts = [];
	for (const [i, piece] of [file.subarray(0, 2), file.subarray(2)].entries()) {
		parts.push((await ask(own, 'PUT', `${key}?${more}uploadId=${start.json.uploadId}&part=${i + 1}`, by, new Uint8Array(piece))).json);
	}
	return ask(own, 'POST', `${key}?${more}uploadId=${start.json.uploadId}`, by, JSON.stringify(parts));
}

test('Tin only stores, without the sha256: any workflow, any of the three events, but no pointer', async () => {
	for (const by of [tin(), tin('map-island.yml', {event_name: 'push'}), tin('dem.yml', {event_name: 'schedule'})]) {
		const own = bucket();
		assert.deepEqual(await upload(own, by, {full: null}), {status: 200, json: {key: name, size: content.length}});
		assert.deepEqual(await upload(own, by, {full: null}), {status: 200, json: {key: name, there: true}});
		assert.deepEqual([...own.files.keys()], [old, LIVE, name]);
		const before = String(own.files.get(LIVE));
		for (const path of [LIVE, TEST]) assert.equal((await point(own, path, by)).status, 403, path);
		assert.equal(String(own.files.get(LIVE)), before);
	}
});

test('mapmoor: map stores and moves the test pointer, dem only stores', async () => {
	for (const [workflow, status] of [['map.yml', 200], ['dem.yml', 403]] as const) {
		for (const event_name of ['push', 'workflow_dispatch', 'schedule']) {
			const own = bucket(), by = mapmoor(workflow, {event_name});
			assert.deepEqual(await upload(own, by), {status: 200, json: {key: name, size: content.length}});
			assert.deepEqual([...own.files.keys()], [old, LIVE, name], 'nothing is left of the upload');
			assert.deepEqual(await upload(own, by), {status: 200, json: {key: name, there: true}});
			assert.equal((await point(own, TEST, by)).status, status);
			assert.equal(own.files.has(TEST), status === 200);
		}
	}
});

test('mapmoor moves the live map only from map, by hand, in a job that map-live let through', async () => {
	const own = bucket(), before = String(own.files.get(LIVE)), environment = 'map-live';
	const refused = [
		mapmoor(), mapmoor('map.yml', {event_name: 'push'}), mapmoor('map.yml', {environment: 'preview'}), mapmoor('map.yml', {environment: ''}),
		mapmoor('map.yml', {environment, event_name: 'push'}), mapmoor('map.yml', {environment, event_name: 'schedule'}), mapmoor('map.yml', {environment, ref: 'refs/heads/item/8'}),
		tin(), tin('map.yml', {environment}), tin('map-island.yml', {environment}),
		mapmoor('map.yml', {environment, repository_id: '2'}), mapmoor('dem.yml', {environment}), mapmoor('test.yml', {environment}),
		run('sunososobro-hub/meshmoor', '4', 'map.yml', {environment})
	];
	for (const by of refused) assert.equal((await point(own, LIVE, by)).status, 403, JSON.stringify(by));
	assert.equal(String(own.files.get(LIVE)), before);
	assert.equal((await point(own, LIVE, mapmoor('map.yml', {environment}))).status, 200);
	assert.match(String(own.files.get(LIVE)), /moved/);
	assert.equal((await ask(own, 'PUT', LIVE, mapmoor('map.yml', {environment}), JSON.stringify({file: name}))).status, 400, 'a file that is not there');
});

test('everybody else is turned away', async () => {
	const fork = 'someone/mapmoor', now = Date.now() / 1000;
	const others: Record<string, Claims | string | null> = {
		'no token': null,
		'no token at all': 'nonsense',
		'signed by a stranger': await token(mapmoor(), {key: stranger.privateKey}),
		'another way to sign': await token(mapmoor(), {alg: 'none'}),
		'for another service': mapmoor('map.yml', {aud: 'meshmoor'}),
		'from another issuer': mapmoor('map.yml', {iss: 'https://example.com'}),
		'too old': mapmoor('map.yml', {exp: now - 120}),
		'not yet': mapmoor('map.yml', {nbf: now + 120}),
		'another workflow': mapmoor('test.yml'),
		'a workflow whose name ends the same': mapmoor('not-map.yml'),
		'no workflow': mapmoor('map.yml', {workflow_ref: undefined}),
		'the workflow of a branch': mapmoor('map.yml', {workflow_ref: 'sunososobro-hub/mapmoor/.github/workflows/map.yml@refs/heads/item/8'}),
		'a branch': mapmoor('map.yml', {ref: 'refs/heads/item/8'}),
		'a pull request': mapmoor('map.yml', {event_name: 'pull_request', ref: 'refs/pull/9/merge'}),
		'a pull request that runs as main': mapmoor('map.yml', {event_name: 'pull_request_target'}),
		'after another workflow': mapmoor('map.yml', {event_name: 'workflow_run'}),
		'a fork': run(fork, '2', 'map.yml', {repository_owner_id: '3'}),
		'a fork that calls our workflow': run(fork, '2', 'map.yml', {repository_owner_id: '3', workflow_ref: mapmoor().workflow_ref}),
		'the name of mapmoor in other hands': mapmoor('map.yml', {repository_id: '2'}),
		'another owner': mapmoor('map.yml', {repository_owner_id: '3'}),
		'a pull request of Tin': tin('map.yml', {event_name: 'pull_request', ref: 'refs/pull/9/merge'}),
		'dev of Tin': tin('map.yml', {ref: 'refs/heads/dev'}),
		'another repository of ours': run('sunososobro-hub/meshmoor', '4', 'map.yml')
	};
	for (const [who, by] of Object.entries(others)) {
		const own = bucket();
		assert.equal((await upload(own, by as Claims)).status, 403, who);
		for (const path of [LIVE, TEST]) assert.equal((await point(own, path, by)).status, 403, who);
		assert.deepEqual([...own.files.keys()], [old, LIVE], who);
	}
});

test('a file only gets the name of its own contents, and a broken upload does not block it', async () => {
	const own = bucket(), by = mapmoor();
	assert.equal((await upload(own, by, {file: Buffer.from('a mop')})).status, 400, 'other contents');
	assert.ok(!own.files.has(name));
	assert.equal((await upload(own, by, {full: null})).status, 400, 'does not say the sha256');
	assert.equal((await upload(own, by, {full: 'f'.repeat(64)})).status, 400, 'the sha256 is not that of the name');
	assert.equal((await upload(own, by, {full: sha256.slice(0, 40)})).status, 400, 'half a sha256');
	assert.equal((await upload(own, by)).status, 200, 'the right one after that');
	assert.deepEqual(own.files.get(name), content);
	assert.deepEqual([...own.files.keys()], [old, LIVE, name]);
});

test('the end of an upload can be asked for again when the answer got lost', async () => {
	const own = bucket(), by = mapmoor(), path = `${name}?sha256=${sha256}`;
	const {uploadId} = (await ask(own, 'POST', path, by)).json;
	const part = (await ask(own, 'PUT', `${path}&uploadId=${uploadId}&part=1`, by, new Uint8Array(content))).json;
	const {put} = own;
	own.put = async (key, ...rest) => { if (key === name) throw new Error('R2 is busy'); return put.call(own, key, ...rest); };
	assert.equal((await ask(own, 'POST', `${path}&uploadId=${uploadId}`, by, JSON.stringify([part]))).status, 400);
	own.put = put;
	assert.equal((await ask(own, 'POST', `${path}&uploadId=${uploadId}`, by, JSON.stringify([part]))).status, 200);
	assert.deepEqual(own.files.get(name), content);
});

test('a pointer only names a file that is there; what is not checked yet cannot be read', async () => {
	const own = bucket();
	for (const file of [name, 'u/x', LIVE]) assert.equal((await ask(own, 'PUT', TEST, mapmoor(), JSON.stringify({file}))).status, 400, file);
	assert.equal((await point(own, TEST, mapmoor())).status, 200);
	assert.deepEqual((await ask(own, 'GET', TEST, null)).json, {file: old, area: 'moved'});
	own.files.set(name.replace('t/', 'u/'), content);
	assert.equal((await ask(own, 'GET', name.replace('t/', 'u/'), null)).status, 404);
});

test('no workflow takes more than it is given: tokens only for map and dem, only when somebody starts them, map-live only for the job that moves the live map', () => {
	const folder = new URL('../.github/workflows/', import.meta.url);
	for (const file of readdirSync(folder)) {
		const text = readFileSync(new URL(file, folder), 'utf8').replace(/^\s*#.*$/gm, '');
		// GitHub makes an environment that is not there, without anybody who has to approve: so only this one, and only there
		const named = [...text.matchAll(/^.*\benvironment\b.*$/gm)].map(m => m[0].trim());
		assert.deepEqual(named, file === 'map.yml' ? ['environment: map-live'] : [], `${file} names an environment`);
		assert.doesNotMatch(text, /pull_request_target/, file);
		if (!['map.yml', 'dem.yml'].includes(file)) assert.doesNotMatch(text, /id-token/, `${file} asks for a token`);
		else assert.match(text, /^on:\s+workflow_dispatch(:|$)(?![\s\S]*^  (push|schedule|pull_request)\b)/m, `${file} starts by itself`);
	}
	const jobs = readFileSync(new URL('map.yml', folder), 'utf8').split(/^jobs:$/m)[1].split(/^  (?=\w+:$)/m).slice(1);
	assert.deepEqual(jobs.filter(job => /point\.py (live|back|"\$)/.test(job)).map(job => job.split(':')[0]), ['approved'], 'who moves the live map');
	assert.match(jobs.find(job => job.startsWith('approved:'))!, /^    environment: map-live$/m);
});
