/* tiecuo-map: our own map tiles in the R2 bucket tiecuo-tiles. Same idea as meshmoor-upload.
 * Anybody can read (the tiles are OpenStreetMap data, ODbL). Writing needs the short-lived token (OIDC) GitHub signs for a
 * workflow run on main, so there is no password to keep. Who may write what: `rights`, and docs/map-tools.md.
 *   t/<sha256, first 40>.pmtiles   one cut of the map, never replaced or deleted here
 *   v/map.json                     which cut is live: {file, area, timestamp}. Browsers keep it for a minute at most
 *   v/map-test.json                the same for a cut that is being tried; no game reads it
 *   u/<sha256, first 40>.pmtiles   an upload whose contents are not checked yet; gone once it is at t/. Not readable here */
const TIN = 'sunososobro-hub/tin-apocalypse', MAPMOOR = 'sunososobro-hub/mapmoor', MAPMOOR_ID = '1518886706';
const OWNER_ID = '243713070', REF = 'refs/heads/main';
const AUD = 'tiecuo-map', ISS = 'https://token.actions.githubusercontent.com';
const TILES = /^t\/[0-9a-f]{40}\.pmtiles$/, LIVE = 'v/map.json', TEST = 'v/map-test.json', STORE = 'store', SKEW_S = 60, MAX_LIVE_BYTES = 4096;
const SHA256 = /^[0-9a-f]{64}$/;
const MAPMOOR_MAP = `${MAPMOOR}/.github/workflows/map.yml@${REF}`, APPROVED = 'map-live';
/** Only these two workflows of mapmoor may write at all; v/map.json only a job of the first, started by hand, that the owner approved in the environment APPROVED */
const MAPMOOR_WORKFLOWS = {
	[MAPMOOR_MAP]: [STORE, TEST],
	[`${MAPMOOR}/.github/workflows/dem.yml@${REF}`]: [STORE]
};
const TILES_METADATA = {contentType: 'application/vnd.pmtiles', cacheControl: 'public, max-age=31536000, immutable'};
const CORS = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range, If-Match, If-None-Match', 'Access-Control-Expose-Headers': 'ETag, Content-Range, Content-Length', 'Access-Control-Max-Age': '86400'};
const say = (o, status = 200) => Response.json(o, {status, headers: CORS});
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const part = s => JSON.parse(new TextDecoder().decode(bytes(s)));

/** What the workflow run a (verified) token speaks of may write */
function rights(c) {
	if (c.repository_owner_id !== OWNER_ID || c.ref !== REF || !['push', 'workflow_dispatch', 'schedule'].includes(c.event_name)) return [];
	if (c.repository === TIN) return [STORE];                  // the files of its own island; which map is live is no longer up to it (#8)
	if (c.repository !== MAPMOOR || c.repository_id !== MAPMOOR_ID) return [];
	const own = MAPMOOR_WORKFLOWS[c.workflow_ref] || [];
	return c.workflow_ref === MAPMOOR_MAP && c.event_name === 'workflow_dispatch' && c.environment === APPROVED ? [...own, LIVE] : own;
}

/** The claims of the token of a request; nothing when it is not a good one */
async function claims(req) {
	const t = (req.headers.get('authorization') || '').replace(/^Bearer /, '').split('.');
	if (t.length !== 3) return null;
	const h = part(t[0]), c = part(t[1]), now = Date.now() / 1000;
	if (h.alg !== 'RS256') return null;
	const {keys} = await (await fetch(ISS + '/.well-known/jwks', {cf: {cacheTtl: 3600}})).json();
	const jwk = keys.find(k => k.kid === h.kid);
	if (!jwk) return null;
	const key = await crypto.subtle.importKey('jwk', {kty: jwk.kty, n: jwk.n, e: jwk.e}, {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}, false, ['verify']);
	if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(t[2]), new TextEncoder().encode(t[0] + '.' + t[1]))) return null;
	return c.iss === ISS && c.aud === AUD && c.exp > now - SKEW_S && c.nbf < now + SKEW_S ? c : null;
}

async function read(req, env, key) {
	const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') || '');
	const start = match && Number(match[1]), end = match && match[2] ? Number(match[2]) : undefined;
	if (match && end < start) return say({error: 'bad range'}, 416);
	const headers = new Headers({...CORS, 'Accept-Ranges': 'bytes'});
	const fill = o => {
		o.writeHttpMetadata(headers);
		headers.set('ETag', o.httpEtag);
	};
	if (req.method === 'HEAD') {
		const o = await env.BUCKET.head(key);
		if (!o) return say({error: 'not found'}, 404);
		fill(o);
		headers.set('Content-Length', String(o.size));
		return new Response(null, {headers});
	}
	let o;
	try {
		o = await env.BUCKET.get(key, match ? {range: end === undefined ? {offset: start} : {offset: start, length: end - start + 1}} : {});
	} catch (e) {
		return say({error: 'bad range'}, 416);
	}
	if (!o) return say({error: 'not found'}, 404);
	fill(o);
	if (!match) return new Response(o.body, {headers});
	const last = Math.min(end ?? Infinity, o.size - 1);
	if (start > last) return say({error: 'bad range'}, 416);
	headers.set('Content-Range', 'bytes ' + start + '-' + last + '/' + o.size);
	headers.set('Content-Length', String(last - start + 1));
	return new Response(o.body, {status: 206, headers});
}

/** Copies a finished upload to its name. R2 itself compares the sha256 and stores nothing when it is another: a Worker of the free plan has no time to add up 400 MB */
async function store(env, upload, key, sha256) {
	const from = await env.BUCKET.get(upload);
	if (!from) return say({error: 'the upload is not there'}, 400);
	const {size} = await env.BUCKET.put(key, from.body, {sha256, httpMetadata: TILES_METADATA});
	await env.BUCKET.delete(upload).catch(() => {});        // left behind it does no harm
	return say({key, size});
}

async function write(req, env, key, query, repository) {
	if ((key === LIVE || key === TEST) && req.method === 'PUT') {
		const text = await req.text();
		if (text.length > MAX_LIVE_BYTES) return say({error: 'too big'}, 400);
		const {file} = JSON.parse(text);
		if (!TILES.test(file) || !await env.BUCKET.head(file)) return say({error: 'names a file that is not there'}, 400);
		await env.BUCKET.put(key, text, {httpMetadata: {contentType: 'application/json', cacheControl: 'public, max-age=60'}});
		return say({key});
	}
	if (!TILES.test(key)) return say({error: 'bad request'}, 400);
	if (await env.BUCKET.head(key)) return say({key, there: true});
	const id = query.get('uploadId'), sha256 = query.get('sha256');
	if (sha256 === null && repository !== TIN) return say({error: 'needs the sha256 of the file'}, 400);       // upload.py of Tin does not send it, and reads back what it stored
	if (sha256 !== null && !(SHA256.test(sha256) && key === `t/${sha256.slice(0, 40)}.pmtiles`)) return say({error: 'the name is not the sha256'}, 400);
	const upload = sha256 === null ? key : key.replace('t/', 'u/');
	if (req.method === 'POST' && !id) {
		const up = await env.BUCKET.createMultipartUpload(upload, {httpMetadata: TILES_METADATA});
		return say({uploadId: up.uploadId});
	}
	const up = env.BUCKET.resumeMultipartUpload(upload, id);
	if (req.method === 'PUT') return say(await up.uploadPart(Number(query.get('part')), req.body));
	if (req.method === 'POST') {
		const parts = await req.json();
		if (sha256 === null) return say({key, size: (await up.complete(parts)).size});
		// Asked again after an answer that got lost, the parts are one file already: go on with that, its contents are checked anyway
		await up.complete(parts).catch(async e => {
			if (!await env.BUCKET.head(upload)) throw e;
		});
		return store(env, upload, key, sha256);
	}
	return say({error: 'bad request'}, 400);
}

export default {
	async fetch(req, env) {
		const url = new URL(req.url), key = url.pathname.slice(1);
		if (req.method === 'OPTIONS') return new Response(null, {status: 204, headers: CORS});
		if (req.method === 'GET' || req.method === 'HEAD') return key === LIVE || key === TEST || TILES.test(key) ? read(req, env, key) : say({error: 'not found'}, 404);
		const c = await claims(req).catch(() => null);
		if (!c || !rights(c).includes(key === LIVE || key === TEST ? key : STORE)) return say({error: 'not allowed'}, 403);
		return write(req, env, key, url.searchParams, c.repository).catch(e => say({error: String(e)}, 400));
	}
};
