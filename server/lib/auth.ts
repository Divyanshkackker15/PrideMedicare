import { createHash, randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { DB } from '../db/index.ts';
import { AppError } from './util.ts';

export type Role = 'owner' | 'staff' | 'viewer';
export interface SessionUser { id: number; username: string; name: string; role: Role; mustChangePassword: boolean }
export const COOKIE = 'pm_sid';
const IDLE_DAYS = 30, ABSOLUTE_DAYS = 90;

export const hashPassword = (p: string) => bcrypt.hash(p, 12);
export const checkPassword = (p: string, h: string) => bcrypt.compare(p, h);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function passwordProblem(p: string): string | null {
  if (typeof p !== 'string' || p.length < 10) return 'Password must be at least 10 characters';
  if (p.length > 200) return 'Password is too long';
  if (!/[a-zA-Z]/.test(p) || !/[0-9]/.test(p)) return 'Use letters and numbers in the password';
  return null;
}

const secureCookie = (c: Context) => process.env.COOKIE_SECURE === 'true' || (process.env.COOKIE_SECURE !== 'false' && (c.req.header('x-forwarded-proto') === 'https' || c.req.url.startsWith('https:')));

export async function startSession(db: DB, c: Context, userId: number) {
  const raw = randomBytes(32).toString('base64url');
  await db.query(`INSERT INTO sessions(id_hash,user_id,expires_at,user_agent,ip) VALUES ($1,$2,now() + interval '${IDLE_DAYS} days',$3,$4)`,
    [sha(raw), userId, (c.req.header('user-agent') ?? '').slice(0, 300), clientIp(c)]);
  setCookie(c, COOKIE, raw, { httpOnly: true, sameSite: 'Lax', secure: secureCookie(c), path: '/', maxAge: IDLE_DAYS * 86400 });
}
export async function endSession(db: DB, c: Context) {
  const raw = getCookie(c, COOKIE);
  if (raw) await db.query('DELETE FROM sessions WHERE id_hash=$1', [sha(raw)]);
  deleteCookie(c, COOKIE, { path: '/' });
}

export const clientIp = (c: Context) => (c.req.header('x-forwarded-for') ?? '').split(',')[0].trim() || c.req.header('x-real-ip') || 'local';

export function sessionMiddleware(db: DB): MiddlewareHandler {
  return async (c, next) => {
    const raw = getCookie(c, COOKIE);
    if (raw) {
      const r = await db.query(`SELECT u.id, u.username, u.name, u.role, u.must_change_password, s.created_at, s.last_seen FROM sessions s JOIN users u ON u.id=s.user_id
        WHERE s.id_hash=$1 AND s.expires_at > now() AND u.active AND s.created_at > now() - interval '${ABSOLUTE_DAYS} days'`, [sha(raw)]);
      if (r[0]) {
        c.set('user', { id: r[0].id, username: r[0].username, name: r[0].name, role: r[0].role, mustChangePassword: r[0].must_change_password } as SessionUser);
        if (Date.now() - new Date(r[0].last_seen).getTime() > 3600_000)
          await db.query(`UPDATE sessions SET last_seen=now(), expires_at=now() + interval '${IDLE_DAYS} days' WHERE id_hash=$1`, [sha(raw)]);
      }
    }
    await next();
  };
}

export function requireRole(...roles: Role[]): MiddlewareHandler {
  return async (c, next) => {
    const u = c.get('user') as SessionUser | undefined;
    if (!u) throw new AppError(401, 'Please sign in');
    if (roles.length && !roles.includes(u.role)) throw new AppError(403, 'You do not have permission for this action');
    await next();
  };
}

// --- simple in-memory throttle for login attempts per IP (per instance)
const hits = new Map<string, { n: number; t: number }>();
export function throttle(key: string, max: number, windowMs: number) {
  const now = Date.now(), h = hits.get(key);
  if (!h || now - h.t > windowMs) { hits.set(key, { n: 1, t: now }); return; }
  h.n++;
  if (h.n > max) throw new AppError(429, 'Too many attempts. Please wait a few minutes and try again.');
}

// --- signed, expiring links (e.g. a bill PDF link to send to a customer)
let dbSecret: string | null = null;
/** Loads (or creates once) the signing secret and, before the first owner exists, a one-time setup code. */
export async function initSecrets(db: DB) {
  const getOrCreate = async (key: string, make: () => string) => {
    await db.query('INSERT INTO app_secrets(key,value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', [key, make()]);
    return (await db.query<{ value: string }>('SELECT value FROM app_secrets WHERE key=$1', [key]))[0].value;
  };
  dbSecret = await getOrCreate('session_secret', () => randomBytes(48).toString('base64url'));
  const users = (await db.query('SELECT count(*)::int n FROM users'))[0].n;
  if (users === 0 && !process.env.SETUP_TOKEN && (process.env.VERCEL || process.env.NODE_ENV === 'production')) {
    const code = await getOrCreate('setup_code', () => randomBytes(6).toString('hex').toUpperCase());
    console.log(`PRIDE MEDICARE SETUP CODE: ${code}  (needed once to create the owner account; it stops working after that)`);
  }
}
/** The code that must be typed to create the first owner (env SETUP_TOKEN, else the generated one). Null = not required (local use). */
export async function setupCode(db: DB): Promise<string | null> {
  if (process.env.SETUP_TOKEN) return process.env.SETUP_TOKEN;
  if (!(process.env.VERCEL || process.env.NODE_ENV === 'production')) return null;
  return (await db.query<{ value: string }>("SELECT value FROM app_secrets WHERE key='setup_code'"))[0]?.value ?? null;
}
const secret = () => {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (dbSecret) return dbSecret;
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) throw new Error('Signing secret not loaded');
  return 'dev-only-secret-change-me-dev-only-secret';
};
export function signToken(payload: string, ttlSec: number) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const body = `${payload}.${exp}`;
  return `${Buffer.from(body).toString('base64url')}.${createHmac('sha256', secret()).update(body).digest('base64url')}`;
}
export function verifyToken(token: string): string | null {
  const [b, sig] = token.split('.');
  if (!b || !sig) return null;
  const body = Buffer.from(b, 'base64url').toString();
  const expect = createHmac('sha256', secret()).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== expect.length || !timingSafeEqual(got, expect)) return null;
  const i = body.lastIndexOf('.');
  if (Number(body.slice(i + 1)) < Date.now() / 1000) return null;
  return body.slice(0, i);
}
