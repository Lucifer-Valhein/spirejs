import { SqliteTransactionManager } from '@aether/data';
import { startServer } from '@aether/http';
import { createApp } from './generated/app.gen.js';

async function bootstrap() {
  const txManager = new SqliteTransactionManager(':memory:');
  const app = createApp({ txManager });
  const server = await startServer(app, { port: Number(process.env.PORT ?? 3000) });

  console.log(`[Aether Demo] Running on ${server.url} (runtime: ${server.runtime})`);
  console.log(`[Aether Demo] Health:   ${server.url}/health`);
  console.log(`[Aether Demo] DI Graph: ${server.url}/actuator/graph`);
  console.log(`[Aether Demo] OpenAPI:  ${server.url}/openapi.json`);
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
