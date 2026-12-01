import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Thin database layer. Production: PostgreSQL via DATABASE_URL (e.g. Neon/Supabase/any managed Postgres).
 * Development/tests: embedded PostgreSQL (PGlite) stored on disk, so no server install is needed.
 * All SQL is parameterised ($1, $2 ...) - never string-concatenated user input.
 */
export interface Q { query<T = any>(sql: string, params?: unknown[]): Promise<T[]> }
export interface DB extends Q { tx<T>(fn: (q: Q) => Promise<T>): Promise<T>; close(): Promise<void>; kind: 'pg' | 'pglite' }

// In the bundled serverless build, files are copied next to the bundle and PM_RESOURCE_DIR points there.
const here = (() => { try { return path.dirname(fileURLToPath(import.meta.url)); } catch { return process.cwd(); } })();
const resources = () => process.env.PM_RESOURCE_DIR;
const NUMERIC = 1700, DATE = 1082, INT8 = 20;

export async function openDb(opts: { url?: string; dir?: string } = {}): Promise<DB> {
  // Vercel's Neon integration may name the variable differently; prefer the pooled connection.
  const url = opts.url ?? process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? process.env.NEON_DATABASE_URL ?? process.env.DATABASE_URL_UNPOOLED ?? process.env.POSTGRES_URL_NON_POOLING;
  let db: DB;
  if (url) {
    const pg = (await import('pg')).default;
    pg.types.setTypeParser(NUMERIC, (v) => v);
    pg.types.setTypeParser(DATE, (v) => v);
    pg.types.setTypeParser(INT8, (v) => Number(v));
    const ssl = /sslmode=disable|localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: true };
    const pool = new pg.Pool({ connectionString: url, max: Number(process.env.DB_POOL ?? 5), ssl });
    db = {
      kind: 'pg',
      async query(sql, params) { return (await pool.query(sql, params as any[])).rows; },
      async tx(fn) {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const r = await fn({ query: async (s, p) => (await c.query(s, p as any[])).rows });
          await c.query('COMMIT');
          return r;
        } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
      },
      async close() { await pool.end(); },
    };
  } else {
    if ((process.env.VERCEL || process.env.NODE_ENV === 'production') && process.env.ALLOW_EMBEDDED_DB !== 'true') throw new Error('DATABASE_URL is not set. A hosted PostgreSQL database is required in production (the embedded database is for local use only).');
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = opts.dir ?? process.env.PGLITE_DIR ?? path.resolve(here, '../../server/data/pglite');
    if (dir !== 'memory://') fs.mkdirSync(dir, { recursive: true });
    const lite = await PGlite.create(dir === 'memory://' ? undefined : dir, {
      parsers: { [NUMERIC]: (v: string) => v, [DATE]: (v: string) => v, [INT8]: (v: string) => Number(v) },
    } as any);
    // PGlite is a single connection: serialise transactions so they never interleave.
    let chain: Promise<unknown> = Promise.resolve();
    const run = <T>(f: () => Promise<T>) => { const p = chain.then(f, f); chain = p.catch(() => {}); return p; };
    db = {
      kind: 'pglite',
      query: (sql, params) => run(async () => (await lite.query<any>(sql, params as any[])).rows),
      tx: (fn) => run(() => lite.transaction(async (t) => fn({ query: async (s, p) => (await t.query<any>(s, p as any[])).rows }))),
      async close() { await lite.close(); },
    };
  }
  await migrate(db);
  return db;
}

async function migrate(db: DB) {
  // One transaction with an advisory lock, so two servers starting at once never apply a migration twice.
  const dir = resources() ? path.join(resources()!, 'migrations') : path.join(here, 'migrations');
  const files = fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort();
  await db.tx(async (q) => {
    if (db.kind === 'pg') await q.query('SELECT pg_advisory_xact_lock(7270011)');
    await q.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await q.query<{ name: string }>('SELECT name FROM schema_migrations')).map((r) => r.name));
    for (const f of files) {
      if (done.has(f)) continue;
      for (const stmt of splitSql(fs.readFileSync(path.join(dir, f), 'utf8'))) await q.query(stmt);
      await q.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
    }
  });
}

function splitSql(sql: string) {
  return sql.split(/;\s*(?:\r?\n|$)/).map((s) => s.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
}
