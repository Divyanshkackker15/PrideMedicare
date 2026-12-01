/** Vercel serverless entry: one function serves every /api route. Bundled by scripts/build-vercel.mjs. */
import { getRequestListener } from '@hono/node-server';
import { openDb } from './db/index.ts';
import { createApp } from './app.ts';

process.env.PM_RESOURCE_DIR ??= __dirname; // fonts and migrations are copied next to this bundle
let appPromise: Promise<{ fetch: (r: Request) => Response | Promise<Response> }> | null = null;
const getApp = () => (appPromise ??= openDb().then((db) => createApp(db)).catch((e) => { appPromise = null; throw e; }));

const listener = getRequestListener(async (req) => {
  let app;
  try { app = await getApp(); } catch (e: any) {
    console.error('startup failed', e);
    const msg = /DATABASE_URL/.test(e?.message ?? '') ? 'Database not connected: add a Neon Postgres database to this Vercel project (Storage tab) so DATABASE_URL is set, then redeploy.'
      : `Server could not start: ${e?.message ?? e}`;
    return new Response(JSON.stringify({ error: msg, setupProblem: true }), { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  }
  return app.fetch(req);
});
export default function handler(req: any, res: any) {
  // routes rewrite /api/<path> -> /api?__pm=/api/<path>; restore the original path for the router
  const u = new URL(req.url, 'http://x');
  const orig = u.searchParams.get('__pm');
  if (orig) { u.searchParams.delete('__pm'); const qs = u.searchParams.toString(); req.url = orig + (qs ? `?${qs}` : ''); }
  return listener(req, res);
}
