// Red if a published release is not whole. node scripts/check-release.mjs [--commit <sha>] [--base <ref>]
//   (nothing)   every line of versions.json: the commit is on the main line, has every file, and is the build it claims to be
//   --commit    the same for one commit that is about to be published
//   --base      also: names that dist/ had at <ref> are still there
import { readFileSync } from 'node:fs'; import { execFileSync } from 'node:child_process'; import { pathToFileURL } from 'node:url'; import { problems } from './files.mjs';
export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 });
const attempt = f => { try { return f(); } catch { return null; } };
export const fileAt = (cwd, ref, name) => attempt(() => git(cwd, 'show', `${ref}:dist/${name}`));
export function checkCommit(cwd, commit, build) {
  if (attempt(() => git(cwd, 'cat-file', '-t', commit))?.trim() !== 'commit') return [`${commit} is not a commit here`];
  const bad = problems(f => fileAt(cwd, commit, f));
  if (!bad.length && build !== undefined) { const got = JSON.parse(fileAt(cwd, commit, 'manifest.json')).build; if (got !== build) bad.push(`build is ${got}, not ${build}`); }
  return bad;
}
export function checkVersions(cwd, versions, main = 'origin/main') {
  const bad = [];
  for (const [name, v] of Object.entries(versions)) {
    if (v === null) continue;
    if (!/^[0-9a-f]{40}$/.test(v?.commit) || !/^[0-9a-f]{16}$/.test(v?.build)) { bad.push(`${name}: needs a full commit and a build`); continue; }
    if (attempt(() => git(cwd, 'merge-base', '--is-ancestor', v.commit, main)) === null) bad.push(`${name}: ${v.commit} is not on ${main}`);
    bad.push(...checkCommit(cwd, v.commit, v.build).map(p => `${name}: ${p}`));
  }
  return bad;
}
export function lostNames(cwd, base, now) {
  const old = fileAt(cwd, base, 'manifest.json'); if (old === null) return [];
  return JSON.parse(old).exports.filter(n => !now.includes(n));
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cwd = process.cwd(), arg = n => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
  const bad = arg('--commit') ? checkCommit(cwd, arg('--commit')) : checkVersions(cwd, JSON.parse(readFileSync('versions.json', 'utf8')));
  if (arg('--base')) bad.push(...lostNames(cwd, arg('--base'), JSON.parse(readFileSync('dist/manifest.json', 'utf8')).exports).map(n => `${n} was public and is gone`));
  if (bad.length) { console.error('release: ' + bad.join('\nrelease: ')); process.exit(1); }
  console.log('release: ok');
}
