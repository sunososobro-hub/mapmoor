// What a release consists of. A release without one of these must never be published.
import { createHash } from 'node:crypto';
export const FILES = ['mapmoor.js', 'mapmoor.d.ts', 'loader.js', 'loader.d.ts'];
export const sha256 = data => createHash('sha256').update(data).digest('hex');
/** Problems with a release whose files are read by `read(name)` (null if missing); empty if it is whole */
export function problems(read) {
  const text = read('manifest.json'); if (text === null) return ['missing dist/manifest.json'];
  let m; try { m = JSON.parse(text); } catch { return ['dist/manifest.json is not JSON']; }
  const out = [];
  if (!/^[0-9a-f]{16}$/.test(m.build)) out.push('no build in dist/manifest.json');
  for (const f of new Set([...FILES, ...Object.keys(m.files ?? {})])) {
    const data = read(f), want = m.files?.[f];
    if (data === null) out.push(`missing dist/${f}`); else if (!want) out.push(`dist/${f} is not in the manifest`); else if (sha256(data) !== want.sha256) out.push(`dist/${f} is not the file in the manifest`);
  }
  return out;
}
