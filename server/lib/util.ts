export class AppError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}
export const bad = (msg: string, details?: unknown) => new AppError(400, msg, details);
export const notFound = (what = 'Record') => new AppError(404, `${what} not found`);
export const conflict = (msg: string, details?: unknown) => new AppError(409, msg, details);
export const forbidden = (msg = 'You do not have permission for this action') => new AppError(403, msg);

/** Indian financial year label for a date: 2026-11-23 -> "2026-27". */
export function fyOf(date: string): string {
  const [y, mo] = date.split('-').map(Number);
  const start = mo >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}
export function fyRange(fy: string): [string, string] {
  const s = Number(fy.slice(0, 4));
  return [`${s}-04-01`, `${s + 1}-03-31`];
}
export const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); // IST date
export const isoDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
/** "3/28" | "03/2028" | "2028-03" -> last day of that month (YYYY-MM-DD). */
export function parseExpiry(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim();
  let mo: number, y: number;
  let m1 = s.match(/^(\d{1,2})[\/\-.](\d{2}|\d{4})$/);
  if (m1) { mo = +m1[1]; y = +m1[2]; }
  else if ((m1 = s.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/))) { y = +m1[1]; mo = +m1[2]; }
  else return null;
  if (y < 100) y += 2000;
  if (mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return `${y}-${String(mo).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}
/** 2028-03-31 -> "3/28" (Marg print style) */
export const expShort = (d: string | null | undefined) => (d ? `${Number(d.slice(5, 7))}/${d.slice(2, 4)}` : '');
export const ddmmyyyy = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '');
export const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
