// Publishing: a release with a file missing has to turn CI red (what happened to Partmoor in tin-apocalypse#1022).
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url)), dir = mkdtempSync(path.join(tmpdir(), 'mapmoor-test-'));
test.after(() => rmSync(dir, {recursive: true, force: true}));
const git = (...a: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], {cwd: dir, encoding: 'utf8'}).trim();
const commit = (): string => { git('add', '-A'); git('commit', '-qm', 'x', '--allow-empty'); git('update-ref', 'refs/remotes/origin/main', 'HEAD'); return git('rev-parse', 'HEAD'); };
const run = (script: string, ...a: string[]): {ok: boolean; text: string} => {
	const r = spawnSync(process.execPath, [path.join(root, 'scripts', script), ...a], {cwd: dir, encoding: 'utf8'});
	return {ok: r.status === 0, text: r.stdout + r.stderr};
};
const manifest = JSON.parse(readFileSync(path.join(root, 'dist/manifest.json'), 'utf8'));
const restore = (): void => cpSync(path.join(root, 'dist'), path.join(dir, 'dist'), {recursive: true});
const versions = (v: unknown): void => writeFileSync(path.join(dir, 'versions.json'), JSON.stringify(v));

git('init', '-q');
restore();
versions({default: null, game: null});
const whole = commit();

test('a whole release can be locked, and taken back', () => {
	assert.ok(run('check-release.mjs').ok);
	assert.ok(run('release.mjs', 'game', whole.slice(0, 10)).ok);
	assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'versions.json'), 'utf8')).game, {commit: whole, build: manifest.build});
	assert.ok(run('check-release.mjs').ok);
	assert.ok(run('release.mjs', 'game', 'none').ok);
	assert.equal(JSON.parse(readFileSync(path.join(dir, 'versions.json'), 'utf8')).game, null);
});

for (const file of ['manifest.json', ...Object.keys(manifest.files)]) {
	test(`red without ${file}`, () => {
		rmSync(path.join(dir, 'dist', file));
		const bad = commit();
		assert.match(run('check-release.mjs', '--commit', bad).text, new RegExp(`missing dist/${file}`));
		assert.equal(run('release.mjs', 'game', bad).ok, false);
		versions({game: {commit: bad, build: manifest.build}});
		const r = run('check-release.mjs');
		assert.equal(r.ok, false);
		assert.match(r.text, new RegExp(`game: missing dist/${file}`));
		versions({game: null});
		restore();
		commit();
	});
}

test('red if a file was changed by hand, the build is another, or the commit is not on main', () => {
	writeFileSync(path.join(dir, 'dist/mapmoor.js'), 'var Mapmoor={}');
	assert.match(run('check-release.mjs', '--commit', commit()).text, /not the file in the manifest/);
	restore();
	commit();
	versions({game: {commit: whole, build: '0'.repeat(16)}});
	assert.match(run('check-release.mjs').text, /build is/);
	git('update-ref', 'refs/remotes/origin/main', git('commit-tree', 'HEAD^{tree}', '-m', 'other'));
	versions({game: {commit: whole, build: manifest.build}});
	assert.match(run('check-release.mjs').text, /is not on origin\/main/);
	versions({game: {commit: 'f'.repeat(40), build: manifest.build}});
	assert.match(run('check-release.mjs').text, /is not a commit here/);
	versions({game: null});
});

test('red if a public name is gone', () => {
	const file = path.join(dir, 'dist/manifest.json');
	writeFileSync(file, JSON.stringify({...manifest, exports: manifest.exports.filter((n: string) => n !== 'mapmoorInfo')}));
	assert.match(run('check-release.mjs', '--base', whole).text, /mapmoorInfo was public and is gone/);
	restore();
	assert.ok(run('check-release.mjs', '--base', whole).ok);
});

test('the built code says which build it is', () => {
	const api = vm.runInNewContext(`${readFileSync(path.join(root, 'dist/mapmoor.js'), 'utf8')};Mapmoor`);
	assert.deepEqual({...api.mapmoorInfo()}, {name: 'mapmoor', version: manifest.version, build: manifest.build, attribution: '© OpenStreetMap contributors'});
});
