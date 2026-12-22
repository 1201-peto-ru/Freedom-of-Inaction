import type { FastifyInstance } from 'fastify';

export function registerHealthRoutes(app: FastifyInstance) {
  app.get('/api/v1/health', async () => {
    try {
      await app.pool.query('SELECT 1');
      return { status: 'ok', db: true };
    } catch {
      return { status: 'degraded', db: false };
    }
  });
}
