import type { Hono } from 'hono';
import type { DB } from '../db/index.ts';
import { body, intParam, user, actor } from '../app.ts';
import { checkPassword, clientIp, endSession, hashPassword, passwordProblem, requireRole, setupCode, startSession, throttle } from '../lib/auth.ts';
import { bad, conflict } from '../lib/util.ts';
import { audit } from '../services/posting.ts';
import { DEFAULT_SETTINGS } from '../services/setup.ts';
import { validGstin } from '../lib/gst.ts';

const BACKUP_TABLES = ['settings', 'categories', 'files', 'products', 'product_categories', 'product_images', 'product_aliases', 'parties', 'accounts', 'batches', 'counters', 'vouchers', 'voucher_lines',
  'voucher_revisions', 'journal', 'stock_moves', 'allocations', 'orders', 'order_lines', 'imports', 'gst_filings', 'outbox', 'audit_log'];

let dummy: Promise<string> | null = null;
const dummyHash = () => (dummy ??= hashPassword('not-a-real-password-1'));

export function coreRoutes(api: Hono, db: DB) {
  // ---------- first-run setup (creates the owner account once)
  api.get('/setup/status', async (c) => {
    const n = (await db.query('SELECT count(*)::int n FROM users'))[0].n;
    return c.json({ needsSetup: n === 0, tokenRequired: n === 0 && Boolean(await setupCode(db)) });
  });
  api.post('/setup', async (c) => {
    throttle(`setup:${clientIp(c)}`, 10, 15 * 60_000);
    const b = await body(c);
    const code = await setupCode(db);
    if (code && String(b.setupToken ?? '').trim().toUpperCase() !== code.toUpperCase()) throw bad('Setup code is not correct. Find it in Vercel: your project > Logs, search "SETUP CODE".');
    const pp = passwordProblem(b.password); if (pp) throw bad(pp);
    if (!/^[a-z0-9._-]{3,30}$/i.test(b.username ?? '')) throw bad('Username: 3-30 letters/numbers');
    const created = await db.tx(async (q) => {
      const n = (await q.query('SELECT count(*)::int n FROM users'))[0].n;
      if (n > 0) throw conflict('Setup is already complete. Please sign in.');
      const u = (await q.query("INSERT INTO users(username,name,password_hash,role) VALUES ($1,$2,$3,'owner') RETURNING id", [b.username.toLowerCase(), b.name || 'Owner', await hashPassword(b.password)]))[0];
      await q.query("DELETE FROM app_secrets WHERE key='setup_code'"); // one-time: gone once the owner exists
      return u;
    });
    await audit(db, { id: created.id, role: 'owner' }, 'setup', 'user', created.id, null, clientIp(c));
    await startSession(db, c, created.id);
    return c.json({ ok: true });
  });

  // ---------- auth
  api.post('/auth/login', async (c) => {
    const ip = clientIp(c);
    throttle(`login:${ip}`, 20, 15 * 60_000);
    const b = await body(c);
    const u = (await db.query('SELECT * FROM users WHERE username=$1', [String(b.username ?? '').toLowerCase().trim()]))[0];
    const generic = 'Username or password is not correct';
    if (!u || !u.active) { await checkPassword('x', await dummyHash()); throw bad(generic); } // same timing as a real check
    if (u.locked_until && new Date(u.locked_until) > new Date()) throw bad('Too many wrong attempts. This account is locked for 15 minutes.');
    if (!(await checkPassword(String(b.password ?? ''), u.password_hash))) {
      await db.query(`UPDATE users SET failed_logins = failed_logins + 1, locked_until = CASE WHEN failed_logins + 1 >= 5 THEN now() + interval '15 minutes' ELSE NULL END WHERE id=$1`, [u.id]);
      await audit(db, { id: u.id, role: u.role }, 'login_failed', 'user', u.id, null, ip);
      throw bad(generic);
    }
    await db.query('UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=$1', [u.id]);
    await startSession(db, c, u.id);
    await audit(db, { id: u.id, role: u.role }, 'login', 'user', u.id, { ua: c.req.header('user-agent')?.slice(0, 120) }, ip);
    return c.json({ ok: true, user: { id: u.id, username: u.username, name: u.name, role: u.role, mustChangePassword: u.must_change_password } });
  });
  api.post('/auth/logout', async (c) => { await endSession(db, c); return c.json({ ok: true }); });
  api.get('/auth/me', async (c) => {
    const u = c.get('user');
    if (!u) return c.json({ user: null });
    const biz = (await db.query("SELECT value FROM settings WHERE key='business'"))[0]?.value;
    return c.json({ user: u, business: { name: biz?.name ?? 'PRIDE MEDICARE' } });
  });
  api.post('/auth/password', requireRole(), async (c) => {
    const b = await body(c);
    const u = (await db.query('SELECT * FROM users WHERE id=$1', [user(c).id]))[0];
    if (!(await checkPassword(String(b.current ?? ''), u.password_hash))) throw bad('Current password is not correct');
    const pp = passwordProblem(b.password); if (pp) throw bad(pp);
    await db.query('UPDATE users SET password_hash=$2, must_change_password=false WHERE id=$1', [u.id, await hashPassword(b.password)]);
    await db.query('DELETE FROM sessions WHERE user_id=$1', [u.id]); // sign out everywhere else
    await startSession(db, c, u.id);
    await audit(db, actor(c), 'password_change', 'user', u.id, null, clientIp(c));
    return c.json({ ok: true });
  });
  api.get('/auth/sessions', requireRole(), async (c) => c.json(await db.query('SELECT created_at, last_seen, user_agent, ip FROM sessions WHERE user_id=$1 ORDER BY last_seen DESC', [user(c).id])));
  api.post('/auth/logout-all', requireRole(), async (c) => { await db.query('DELETE FROM sessions WHERE user_id=$1', [user(c).id]); return c.json({ ok: true }); });

  // ---------- users (owner)
  api.get('/users', requireRole('owner'), async (c) => c.json(await db.query('SELECT id, username, name, role, active, created_at, must_change_password FROM users ORDER BY id')));
  api.post('/users', requireRole('owner'), async (c) => {
    const b = await body(c);
    if (!['owner', 'staff', 'viewer'].includes(b.role)) throw bad('Choose a role');
    if (!/^[a-z0-9._-]{3,30}$/i.test(b.username ?? '')) throw bad('Username: 3-30 letters/numbers');
    const pp = passwordProblem(b.password); if (pp) throw bad(pp);
    const r = (await db.query('INSERT INTO users(username,name,password_hash,role,must_change_password) VALUES ($1,$2,$3,$4,true) RETURNING id', [b.username.toLowerCase(), b.name || b.username, await hashPassword(b.password), b.role]))[0];
    await audit(db, actor(c), 'create', 'user', r.id, { username: b.username, role: b.role });
    return c.json({ id: r.id });
  });
  api.patch('/users/:id', requireRole('owner'), async (c) => {
    const id = intParam(c); const b = await body(c);
    if (id === user(c).id && (b.active === false || (b.role && b.role !== 'owner'))) throw bad('You cannot disable or demote your own account');
    if (b.role && !['owner', 'staff', 'viewer'].includes(b.role)) throw bad('Invalid role');
    await db.query('UPDATE users SET name=coalesce($2,name), role=coalesce($3,role), active=coalesce($4,active) WHERE id=$1', [id, b.name ?? null, b.role ?? null, b.active ?? null]);
    if (b.password) { const pp = passwordProblem(b.password); if (pp) throw bad(pp); await db.query('UPDATE users SET password_hash=$2, must_change_password=true WHERE id=$1', [id, await hashPassword(b.password)]); }
    if (b.active === false || b.password) await db.query('DELETE FROM sessions WHERE user_id=$1', [id]);
    await audit(db, actor(c), 'update', 'user', id, { ...b, password: b.password ? '(changed)' : undefined });
    return c.json({ ok: true });
  });

  // ---------- settings
  api.get('/settings', requireRole(), async (c) => {
    const rows = await db.query('SELECT key, value FROM settings');
    return c.json(Object.fromEntries(rows.map((r: any) => [r.key, r.value])));
  });
  api.put('/settings/:key', requireRole('owner'), async (c) => {
    const key = c.req.param('key');
    if (!(key in DEFAULT_SETTINGS)) throw bad('Unknown setting');
    const v = await body(c);
    if (key === 'business' && v.gstin && !validGstin(String(v.gstin).toUpperCase())) throw bad('GSTIN is not valid (check digit failed)');
    if (key === 'business' && v.gstin) { v.gstin = String(v.gstin).toUpperCase(); v.stateCode = v.stateCode || v.gstin.slice(0, 2); }
    if (key === 'invoice' && (Number(v.rowsPerPage) < 5 || Number(v.rowsPerPage) > 40)) throw bad('Rows per page must be 5-40');
    const old = (await db.query('SELECT value FROM settings WHERE key=$1', [key]))[0]?.value;
    await db.query('INSERT INTO settings(key,value,updated_at) VALUES ($1,$2,now()) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now()', [key, JSON.stringify(v)]);
    await audit(db, actor(c), 'update', 'settings', key, { before: old, after: v });
    return c.json({ ok: true });
  });

  // ---------- audit
  api.get('/audit', requireRole('owner'), async (c) => {
    const limit = Math.min(500, Number(c.req.query('limit') ?? 200));
    return c.json(await db.query('SELECT a.*, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT $1', [limit]));
  });

  // ---------- backup / restore (owner). Restore only into an empty database, never over existing records.
  api.get('/backup', requireRole('owner'), async (c) => {
    const out: Record<string, unknown[]> = {};
    for (const t of BACKUP_TABLES) out[t] = t === 'files' ? await db.query("SELECT id, sha256, name, mime, size, width, height, encode(data,'base64') AS data_b64, created_at FROM files") : await db.query(`SELECT * FROM ${t}`);
    out.users = await db.query('SELECT id, username, name, role, active, created_at FROM users');
    await audit(db, actor(c), 'backup', 'database', null, { tables: BACKUP_TABLES.length });
    const name = `pride-medicare-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    c.header('Content-Disposition', `attachment; filename="${name}"`);
    return c.json({ format: 'pride-medicare-backup', version: 1, createdAt: new Date().toISOString(), tables: out });
  });
  api.post('/restore', requireRole('owner'), async (c) => {
    const b = await body(c);
    if (b?.format !== 'pride-medicare-backup') throw bad('This is not a PRIDE MEDICARE backup file');
    const has = (await db.query("SELECT (SELECT count(*) FROM vouchers) + (SELECT count(*) FROM products) + (SELECT count(*) FROM parties) AS n"))[0].n;
    if (Number(has) > 0) throw conflict('Restore is only allowed into an empty database, so existing records are never overwritten. Restore into a new database instead.');
    await db.tx(async (q) => {
      // users referenced by records come back disabled with no usable password (the owner re-enables them in Settings)
      for (const r of (b.tables?.users ?? []) as any[])
        await q.query("INSERT INTO users(id,username,name,password_hash,role,active,must_change_password) VALUES ($1,$2,$3,'!restored-disabled',$4,false,true) ON CONFLICT DO NOTHING", [r.id, r.username, r.name, r.role]);
      await q.query("SELECT setval(pg_get_serial_sequence('users','id'), (SELECT max(id) FROM users))");
      for (const t of BACKUP_TABLES) {
        const rows = (b.tables?.[t] ?? []) as any[];
        if (t === 'accounts' || t === 'settings') { for (const r of rows) await q.query(t === 'accounts' ? 'DELETE FROM accounts WHERE code=$1' : 'DELETE FROM settings WHERE key=$1', [t === 'accounts' ? r.code : r.key]); }
        for (const r of rows) {
          if (t === 'files') { r.data = Buffer.from(r.data_b64, 'base64'); delete r.data_b64; }
          const cols = Object.keys(r);
          await q.query(`INSERT INTO ${t}(${cols.map((x) => `"${x}"`).join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')})`, cols.map((k) => (r[k] !== null && typeof r[k] === 'object' && !(r[k] instanceof Buffer) ? JSON.stringify(r[k]) : r[k])));
        }
        if (rows.length && rows[0].id !== undefined) await q.query(`SELECT setval(pg_get_serial_sequence('${t}','id'), (SELECT max(id) FROM ${t}))`);
      }
    });
    await audit(db, actor(c), 'restore', 'database', null, { createdAt: b.createdAt });
    return c.json({ ok: true });
  });
}
