import { SqliteTransactionManager } from '@spire-ts/data';
import { startServer } from '@spire-ts/http';
import { createApp } from './generated/app.gen.js';

async function bootstrap() {
  const txManager = new SqliteTransactionManager(':memory:');
  const app = createApp({ txManager });
  const server = await startServer(app, { port: Number(process.env.PORT ?? 3000) });

  console.log(`[SpireJS Demo] Running on ${server.url} (runtime: ${server.runtime})`);
  console.log(`[SpireJS Demo] Health:   ${server.url}/health`);
  console.log(`[SpireJS Demo] DI Graph: ${server.url}/actuator/graph`);
  console.log(`[SpireJS Demo] OpenAPI:  ${server.url}/openapi.json`);
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
