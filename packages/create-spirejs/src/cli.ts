#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = resolve(root, rel);
    mkdirSync(resolve(full, '..'), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
}

function main(): void {
  const targetArg = process.argv[2] ?? 'my-spire-app';
  const targetDir = resolve(process.cwd(), targetArg);
  const appName = basename(targetDir);

  if (existsSync(targetDir)) {
    console.error(`[create-spirejs] Directory "${targetDir}" already exists. Choose a new name.`);
    process.exit(1);
  }

  writeTree(targetDir, {
    'package.json': JSON.stringify(
      {
        name: appName,
        version: '0.1.0',
        private: true,
        type: 'module',
        scripts: {
          generate: 'spire-go generate --project tsconfig.json --out src/generated',
          dev: 'spire-go dev --project tsconfig.json --out src/generated',
          build: 'npm run generate && tsc -p tsconfig.json',
          start: 'node dist/src/main.js',
          'start:bun': 'bun --no-env-file run dist/src/main.js',
          test: 'npm run build && node --test dist/test/app.test.js',
        },
        dependencies: {
          '@spire-ts/config': '^0.2.0',
          '@spire-ts/core': '^0.2.0',
          '@spire-ts/http': '^0.2.0',
        },
        devDependencies: {
          '@spire-ts/testing': '^0.2.0',
          '@types/node': '^22.10.0',
          typescript: '^7.0.2',
        },
      },
      null,
      2,
    ) + '\n',

    'tsconfig.json': JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2023',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          lib: ['ES2023', 'DOM'],
          types: ['node'],
          strict: true,
          esModuleInterop: true,
          skipLibCheck: true,
          experimentalDecorators: false,
          emitDecoratorMetadata: false,
          isolatedModules: true,
          rootDir: '.',
          outDir: 'dist',
        },
        include: ['src', 'test'],
      },
      null,
      2,
    ) + '\n',

    'spire.json': JSON.stringify({ externalProviders: [] }, null, 2) + '\n',

    '.gitignore': 'node_modules/\ndist/\nsrc/generated/\n.env\n',

    'src/contracts.ts': `export interface CreateGreetingInput {
  /** @nonEmpty @maxLength 100 */
  name: string;
  role?: 'admin' | 'member';
}

export interface GreetingResponse {
  message: string;
  role: string;
}

export interface IGreetingService {
  greet(input: CreateGreetingInput): GreetingResponse;
}
`,

    'src/greeting.service.ts': `import { Service } from '@spire-ts/core';
import type { CreateGreetingInput, GreetingResponse, IGreetingService } from './contracts.js';

@Service()
export class GreetingService implements IGreetingService {
  greet(input: CreateGreetingInput): GreetingResponse {
    return {
      message: \`Hello, \${input.name.trim()}! Welcome to SpireJS.\`,
      role: input.role ?? 'member',
    };
  }
}
`,

    'src/greeting.controller.ts': `import { Controller, Get, Post } from '@spire-ts/core';
import type { Body, Query } from '@spire-ts/http';
import type { CreateGreetingInput, GreetingResponse, IGreetingService } from './contracts.js';

@Controller('/greetings')
export class GreetingController {
  constructor(private readonly greetings: IGreetingService) {}

  @Get('/')
  ping(query: Query<{ name?: string }>): GreetingResponse {
    return this.greetings.greet({ name: query.name ?? 'World' });
  }

  @Post('/')
  create(body: Body<CreateGreetingInput>): GreetingResponse {
    return this.greetings.greet(body);
  }
}
`,

    'src/main.ts': `import { ConfigService } from '@spire-ts/config';
import { SpireLogger } from '@spire-ts/core';
import { enableGracefulShutdown, startServer } from '@spire-ts/http';
import { createApp } from './generated/app.gen.js';

async function bootstrap() {
  const config = new ConfigService();
  const logger = new SpireLogger('${appName}');
  const app = createApp({
    http: {
      globalPrefix: { prefix: 'v1' },
      cors: true,
    },
  });

  const port = config.getNumber('PORT', 3000);
  const handle = await startServer(app, { port, hostname: '0.0.0.0' });
  enableGracefulShutdown(handle);

  logger.info(\`Running on \${handle.url} (runtime: \${handle.runtime})\`);
  logger.info(\`Swagger UI: \${handle.url}/docs | DI Graph: \${handle.url}/actuator/graph\`);
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
`,

    'test/app.test.ts': `import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestClient } from '@spire-ts/testing';
import { createApp } from '../src/generated/app.gen.js';

describe('${appName}', () => {
  it('validates plain TypeScript interfaces and responds cleanly', async () => {
    const client = createTestClient(createApp({ http: { globalPrefix: { prefix: 'v1' } } }));

    const bad = await client.post('/v1/greetings', { body: { name: '   ' } });
    assert.equal(bad.status, 400);

    const ok = await client.post<{ message: string }>('/v1/greetings', {
      body: { name: 'SpireJS', role: 'admin' },
    });
    assert.equal(ok.status, 201);
    assert.equal((await ok.json()).message, 'Hello, SpireJS! Welcome to SpireJS.');
  });
});
`,
  });

  console.log(`\n✨ Created SpireJS app at ${targetDir}\n`);
  console.log(`Next steps:`);
  console.log(`  cd ${targetArg}`);
  console.log(`  npm install`);
  console.log(`  npm test`);
  console.log(`  npm run start:bun   # or npm start\n`);
}

main();
