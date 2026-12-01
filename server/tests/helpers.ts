import { openDb, type DB } from '../db/index.ts';
import { ensureSystemData } from '../services/setup.ts';
import type { Actor } from '../services/posting.ts';

/** Fresh in-memory Postgres with SYNTHETIC test data only (no real business records in the repo). */
export async function freshDb(): Promise<{ db: DB; owner: Actor; staff: Actor }> {
  const db = await openDb({ dir: 'memory://' });
  await ensureSystemData(db);
  await db.query(`UPDATE settings SET value = jsonb_set(value, '{stateCode}', '"23"') WHERE key='business'`);
  const o = (await db.query("INSERT INTO users(username,name,password_hash,role) VALUES ('owner','Test Owner','x','owner') RETURNING id"))[0];
  const s = (await db.query("INSERT INTO users(username,name,password_hash,role) VALUES ('staff','Test Staff','x','staff') RETURNING id"))[0];
  return { db, owner: { id: o.id, role: 'owner' }, staff: { id: s.id, role: 'staff' } };
}

export async function mkProduct(db: DB, name: string, gst = '5', extra: Record<string, unknown> = {}) {
  return (await db.query('INSERT INTO products(name,packing,hsn,gst_rate,mrp,sale_rate,min_stock) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
    [name, extra.packing ?? '1*10', extra.hsn ?? '30049099', gst, extra.mrp ?? '100.00', extra.sale_rate ?? '70.00', extra.min_stock ?? 0]))[0];
}
export async function mkParty(db: DB, name: string, kind: 'customer' | 'supplier', extra: Record<string, unknown> = {}) {
  return (await db.query('INSERT INTO parties(name,kind,state_code,phone,credit_limit,default_cash_disc) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
    [name, kind, extra.state_code ?? '23', extra.phone ?? null, extra.credit_limit ?? null, extra.default_cash_disc ?? 0]))[0];
}
export const stockOf = async (db: DB, productId: number) => (await db.query('SELECT coalesce(sum(qty),0)::text s FROM stock_moves WHERE product_id=$1', [productId]))[0].s;
export const balanceOf = async (db: DB, partyId: number) => (await db.query('SELECT coalesce(sum(debit-credit),0)::numeric(14,2)::text b FROM journal WHERE party_id=$1', [partyId]))[0].b;
