// The tests that came from tin-apocalypse with the code of the roads (#5) and the buildings (#7) and the shore (#6) and the bridges (#67), each in its folder. They stay
// as they were written there: each is bundled with the code it asks and gets the names it knows from Jest
import { readdirSync } from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import expect from './expect.ts';

for (const name of ['roads', 'buildings', 'shore', 'bridges']) {
	const folder = fileURLToPath(new URL(name, import.meta.url));

	for (const file of readdirSync(folder).filter(f => f.endsWith('.test.ts')).sort()) {
		const { outputFiles } = buildSync({ entryPoints: [`${folder}/${file}`], bundle: true, write: false, format: 'iife', target: 'es2022', logLevel: 'error' });
		describe(file.replace('.test.ts', ''), () => new Function('describe', 'it', 'test', 'expect', outputFiles[0].text)(describe, test, test, expect));
	}
}
