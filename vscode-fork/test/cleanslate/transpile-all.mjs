// Transpile the whole src/vs tree into out/ with transpileModule.
//
// The gulp compile-client task typechecks the entire workbench and is killed by
// this container's memory limit, but the Node-level integration tests only need
// runnable JavaScript. transpileModule does no typechecking, so it is fast and
// memory-flat, and experimentalDecorators keeps VS Code's DI metadata intact.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';
import path from 'path';

const FORK = fileURLToPath(new URL('../../', import.meta.url));
const ts = (await import(pathToFileURL(path.join(FORK, 'node_modules/typescript/lib/typescript.js')).href)).default;
const SRC = path.join(FORK, 'src');
const OUT = path.join(FORK, 'out');

function* walk(directory) {
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const full = path.join(directory, entry.name);
		if (entry.isDirectory()) {
			yield* walk(full);
		} else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
			yield full;
		}
	}
}

let count = 0;
let lost = 0;
for (const srcPath of walk(path.join(SRC, 'vs'))) {
	const rel = path.relative(SRC, srcPath);
	const outPath = path.join(OUT, rel.replace(/\.ts$/, '.js'));
	const source = readFileSync(srcPath, 'utf8');
	const result = ts.transpileModule(source, {
		fileName: srcPath,
		compilerOptions: {
			module: ts.ModuleKind.ES2022,
			target: ts.ScriptTarget.ES2022,
			experimentalDecorators: true,
			emitDecoratorMetadata: false,
			useDefineForClassFields: false
		}
	});
	mkdirSync(path.dirname(outPath), { recursive: true });
	writeFileSync(outPath, result.outputText);
	count++;
	if (/@I[A-Za-z]+\s/.test(source) && !/__param/.test(result.outputText)) {
		lost++;
		console.error(`DI LOST: ${rel}`);
	}
}
console.log(`transpiled ${count} files into out/ (${lost} with lost DI metadata)`);
if (lost > 0) {
	process.exitCode = 1;
}
