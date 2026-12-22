import 'dotenv/config';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db.js';

const config = loadConfig();
if (config.NODE_ENV === 'production' && config.SESSION_SECRET.startsWith('dev-only')) {
  console.error('SESSION_SECRET を設定してください');
  process.exit(1);
}

const pool = createPool(config.DATABASE_URL);
const app = await buildApp({ config, pool, webRoot: new URL('../../web', import.meta.url).pathname });

try {
  await app.listen({ port: config.PORT, host: '0.0.0.0' });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
