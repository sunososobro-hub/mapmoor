// Locks a game, or "default", to a release: node scripts/release.mjs <game|default> <commit|none>. Then open a PR with versions.json.
// Going back is the same command with the previous commit. Preview is not here: it follows main by itself.
import { readFileSync, writeFileSync } from 'node:fs'; import { checkVersions, fileAt, git } from './check-release.mjs';
const [name, want] = process.argv.slice(2), cwd = process.cwd(), fail = m => { console.error(m); process.exit(1); };
if (!/^[a-z0-9-]{1,32}$/.test(name || '') || name === 'preview' || !/^([0-9a-f]{7,40}|none)$/.test(want || '')) fail('usage: node scripts/release.mjs <game|default> <commit|none>');
const v = JSON.parse(readFileSync('versions.json', 'utf8'));
if (want === 'none') v[name] = null; else {
  let commit; try { commit = git(cwd, 'rev-parse', '--verify', `${want}^{commit}`).trim(); } catch { fail(`not a commit here: ${want}`); }
  const manifest = fileAt(cwd, commit, 'manifest.json'); if (manifest === null) fail(`${commit} has no dist/manifest.json`);
  v[name] = { commit, build: JSON.parse(manifest).build };
}
const bad = checkVersions(cwd, v); if (bad.length) fail(bad.join('\n'));
writeFileSync('versions.json', JSON.stringify(v, null, 2) + '\n'); console.log(v);
