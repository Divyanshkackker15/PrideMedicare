import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from './db/index.ts';
import { createApp } from './app.ts';

const db = await openDb();
const app = await createApp(db);

// In production the built web app (dist/) is served by the same server, so one URL serves everything.
const dist = path.resolve('dist');
if (fs.existsSync(dist)) {
  app.use('/assets/*', async (c, next) => { await next(); c.header('Cache-Control', 'public, max-age=31536000, immutable'); });
  app.use('/*', serveStatic({ root: './dist' }));
  app.get('*', (c) => (c.req.path.startsWith('/api/') ? c.json({ error: 'Not found' }, 404) : c.html(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'))));
}

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? '0.0.0.0' }, () => console.log(`PRIDE MEDICARE API on http://localhost:${port} (database: ${db.kind})`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await db.close(); process.exit(0); });
