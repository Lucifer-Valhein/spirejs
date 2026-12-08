#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { analyzeProject } from './analyzer.js';
import { emitApplicationCode } from './emitter.js';

function parseArgs(argv: string[]) {
  const args = argv.slice(2);
  const command = args[0] ?? 'generate';
  let projectPath = 'tsconfig.json';
  let outDir = 'src/generated';

  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--project' && args[i + 1]) {
      projectPath = args[++i]!;
    } else if (args[i] === '--out' && args[i + 1]) {
      outDir = args[++i]!;
    }
  }
  return { command, projectPath, outDir };
}

function main(): void {
  const started = performance.now();
  const { command, projectPath, outDir } = parseArgs(process.argv);

  if (command !== 'generate') {
    console.error(`Unknown command "${command}". Usage: spirejs generate [--project tsconfig.json] [--out src/generated]`);
    process.exit(1);
  }

  const tsConfigFilePath = resolve(process.cwd(), projectPath);
  const projectRoot = dirname(tsConfigFilePath);
  const outFilePath = resolve(projectRoot, outDir, 'app.gen.ts');
  const openApiPath = resolve(projectRoot, outDir, 'openapi.json');

  const analysis = analyzeProject(tsConfigFilePath, projectRoot);
  const emitted = emitApplicationCode(analysis, outFilePath);

  mkdirSync(dirname(outFilePath), { recursive: true });
  writeFileSync(outFilePath, emitted.appGenTs, 'utf8');
  writeFileSync(openApiPath, emitted.openApiJson, 'utf8');

  const routeCount = analysis.orderedComponents.reduce((sum, c) => sum + c.routes.length, 0);
  const nativeCount = analysis.orderedComponents.filter((c) => c.kind === 'native').length;
  const elapsed = (performance.now() - started).toFixed(1);

  console.log(
    `[SpireJS] AOT build succeeded in ${elapsed}ms -> ${analysis.orderedComponents.length} components (${nativeCount} native WASM), ${routeCount} routes.`,
  );
  console.log(`[SpireJS] Emitted ${outFilePath}`);
  console.log(`[SpireJS] Emitted ${openApiPath}`);
}

main();
