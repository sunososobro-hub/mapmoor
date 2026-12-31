import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

/** The built code, as a game runs it */
export const load = (): any => new Function(`${readFileSync(new URL('../dist/mapmoor.js', import.meta.url), 'utf8')}\nreturn Mapmoor;`)();

/** Code that is not public yet, from src/ */
export function inside(contents: string): any {
	const { outputFiles } = buildSync({
		stdin: { contents, resolveDir: fileURLToPath(new URL('../src', import.meta.url)), loader: 'ts' }, bundle: true, write: false, format: 'iife', globalName: 'Inside', target: 'es2020'
	});
	return new Function(`${outputFiles[0].text}\nreturn Inside;`)();
}
