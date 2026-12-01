import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import type { DB, Q } from './db/index.ts';
import { AppError, bad, forbidden, notFound, today, fyOf, fyRange, isoDate } from './lib/util.ts';
import { clientIp, initSecrets, requireRole, sessionMiddleware, type SessionUser } from './lib/auth.ts';
import { ensureSystemData } from './services/setup.ts';
import { coreRoutes } from './routes/core.ts';
import { masterRoutes } from './routes/masters.ts';
import { txnRoutes } from './routes/txn.ts';
import { reportRoutes } from './routes/reports.ts';

declare module 'hono' { interface ContextVariableMap { user: SessionUser } }

export interface Ctx { db: DB }
export const user = (c: Context) => c.get('user') as SessionUser;
export const actor = (c: Context) => ({ id: user(c).id, role: user(c).role });
export const intParam = (c: Context, name = 'id') => { const n = Number(c.req.param(name)); if (!Number.isInteger(n) || n <= 0) throw notFound(); return n; };
export const range = (c: Context) => {
  const t = today(); const [fs] = fyRange(fyOf(t));
  const from = c.req.query('from') || fs, to = c.req.query('to') || t;
  if (!isoDate(from) || !isoDate(to)) throw bad('Invalid date range');
  if (from > to) throw bad('"From" date is after "To" date');
  return { from, to };
};
export async function body<T = any>(c: Context): Promise<T> {
  try { return (await c.req.json()) as T; } catch { throw bad('Invalid request body'); }
}

export async function createApp(db: DB) {
  await ensureSystemData(db);
  await initSecrets(db);
  const app = new Hono();
  app.use('*', secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:'],
      fontSrc: ["'self'", 'data:'], connectSrc: ["'self'"], frameSrc: ["'self'", 'blob:'], objectSrc: ["'self'", 'blob:'], workerSrc: ["'self'", 'blob:'], frameAncestors: ["'self'"], baseUri: ["'self'"], formAction: ["'self'"],
    },
    strictTransportSecurity: 'max-age=31536000; includeSubDomains',
    referrerPolicy: 'same-origin',
    crossOriginEmbedderPolicy: false,
  }));
  app.use('/api/*', bodyLimit({ maxSize: 20 * 1024 * 1024, onError: (c) => c.json({ error: 'File too large (max 20 MB)' }, 413) }));
  app.use('/api/*', async (c, next) => { c.header('Cache-Control', 'no-store'); await next(); });
  app.use('/api/*', sessionMiddleware(db));

  // CSRF: every state-changing call must carry a custom header (browsers cannot add it cross-site without CORS, which is not enabled).
  app.use('/api/*', async (c, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && c.req.header('x-pm-client') !== 'web' && !c.req.path.startsWith('/api/public/'))
      throw forbidden('Request blocked (missing client header)');
    await next();
  });

  // Idempotency: a repeated request with the same key (double tap, network retry, offline resend) returns the first result.
  app.use('/api/*', async (c, next) => {
    const key = c.req.header('idempotency-key');
    if (!key || c.req.method === 'GET') return next();
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) throw bad('Bad idempotency key');
    const u = c.get('user');
    const route = `${c.req.method} ${c.req.path}`;
    const claimed = await db.query(`INSERT INTO idempotency(key,user_id,route,status,response) VALUES ($1,$2,$3,0,'{}') ON CONFLICT (key) DO NOTHING RETURNING key`, [key, u?.id ?? null, route]);
    if (!claimed.length) {
      const prev = (await db.query('SELECT * FROM idempotency WHERE key=$1', [key]))[0];
      if (prev.route !== route || prev.user_id !== (u?.id ?? null)) throw bad('Idempotency key reused for a different request');
      if (prev.status === 0) return c.json({ error: 'This request is still being processed. Please wait a moment.' }, 409);
      c.header('Idempotent-Replay', 'true');
      return c.json(prev.response, prev.status);
    }
    try {
      await next();
    } catch (e) {
      await db.query('DELETE FROM idempotency WHERE key=$1', [key]); // failed: allow a corrected retry
      throw e;
    }
    if (c.res.status >= 200 && c.res.status < 300 && c.res.headers.get('content-type')?.includes('json')) {
      const data = await c.res.clone().json();
      await db.query('UPDATE idempotency SET status=$2, response=$3 WHERE key=$1', [key, c.res.status, JSON.stringify(data)]);
    } else await db.query('DELETE FROM idempotency WHERE key=$1', [key]);
  });

  app.get('/api/health', async (c) => { await db.query('SELECT 1'); return c.json({ ok: true, db: db.kind, time: new Date().toISOString() }); });

  const api = new Hono();
  coreRoutes(api, db);
  api.use('*', async (c, next) => {
    if (c.req.path.startsWith('/api/auth/') || c.req.path.startsWith('/api/setup') || c.req.path.startsWith('/api/public/')) return next();
    return requireRole()(c, next);
  });
  // viewers are read-only everywhere
  api.use('*', async (c, next) => {
    const u = c.get('user');
    if (u?.role === 'viewer' && c.req.method !== 'GET' && !c.req.path.startsWith('/api/auth/') && c.req.path !== '/api/export') throw forbidden('Your account is view-only');
    if (u?.mustChangePassword && c.req.method !== 'GET' && !c.req.path.startsWith('/api/auth/')) throw forbidden('Please change your password first');
    await next();
  });
  masterRoutes(api, db);
  txnRoutes(api, db);
  reportRoutes(api, db);
  app.route('/api', api);

  app.notFound((c) => c.req.path.startsWith('/api/') ? c.json({ error: 'Not found' }, 404) : c.text('Not found', 404));
  app.onError(async (err, c) => {
    if (err instanceof AppError) return c.json({ error: err.message, details: err.details ?? null }, err.status as any);
    const pgCode = (err as any)?.code;
    if (pgCode === '23505') return c.json({ error: 'This record already exists (duplicate).', details: (err as any).detail ?? null }, 409);
    if (pgCode === '23503') return c.json({ error: 'This record is linked to other records and cannot be changed this way.' }, 409);
    if (pgCode === '22P02' || pgCode === '22003' || pgCode === '22007' || pgCode === '22008') return c.json({ error: 'Some values are not valid numbers or dates.' }, 400);
    console.error(new Date().toISOString(), c.req.method, c.req.path, clientIp(c), err);
    return c.json({ error: 'Something went wrong on the server. Nothing was saved. Please try again.' }, 500);
  });
  return app;
}

export type { Q };
