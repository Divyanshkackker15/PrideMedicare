import type { Q } from '../db/index.ts';
import { D, q as q3, m } from '../lib/money.ts';
import { bad, conflict, notFound, today } from '../lib/util.ts';
import { audit, createSale, type Actor, type SaleLineIn } from './posting.ts';
import { getSetting } from './setup.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface OrderIn {
  id: string; version?: number; date?: string; partyId: number | null; series?: string | null; notes?: string; status?: 'draft' | 'confirmed';
  lines: { productId: number; batchId?: number | null; qty: string | number; free?: string | number; rate?: string | number | null; discPct?: string | number; note?: string }[];
  device?: string;
}

/** Orders are drafts: they never change stock, ledgers or GST. Safe to save repeatedly (client-generated id + version). */
export async function saveOrder(q: Q, user: Actor, input: OrderIn) {
  if (!UUID.test(input.id ?? '')) throw bad('Invalid order id');
  if (user.role === 'viewer') throw bad('Not allowed');
  for (const [i, l] of (input.lines ?? []).entries()) {
    if (!(await q.query('SELECT 1 FROM products WHERE id=$1', [l.productId]))[0]) throw bad(`Line ${i + 1}: product not found`);
    if (D(l.qty).plus(D(l.free ?? 0)).lte(0)) throw bad(`Line ${i + 1}: enter a quantity`);
    if (l.batchId && !(await q.query('SELECT 1 FROM batches WHERE id=$1 AND product_id=$2', [l.batchId, l.productId]))[0]) throw bad(`Line ${i + 1}: invalid batch`);
  }
  if (input.partyId && !(await q.query('SELECT 1 FROM parties WHERE id=$1', [input.partyId]))[0]) throw bad('Customer not found');
  const existing = (await q.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [input.id]))[0];
  let row;
  if (existing) {
    if (existing.status === 'invoiced' || existing.status === 'cancelled') throw conflict(`This order is already ${existing.status}`, { code: 'ORDER_CLOSED', order: existing });
    if (input.version !== undefined && input.version !== existing.version)
      throw conflict('This order was changed on another device. Reload to see the latest version.', { code: 'VERSION', current: existing.version });
    row = (await q.query(`UPDATE orders SET date=$2, party_id=$3, series=$4, notes=$5, status=$6, version=version+1, updated_at=now(), updated_by=$7, source_device=$8 WHERE id=$1 RETURNING *`,
      [input.id, input.date ?? existing.date, input.partyId, input.series ?? null, input.notes ?? null, input.status ?? existing.status, user.id, input.device ?? null]))[0];
    await q.query('DELETE FROM order_lines WHERE order_id=$1', [input.id]);
  } else {
    await q.query("INSERT INTO counters(vtype,series,fy,last) VALUES ('order','ORD','all',0) ON CONFLICT DO NOTHING");
    const n = (await q.query("UPDATE counters SET last=last+1 WHERE vtype='order' AND series='ORD' AND fy='all' RETURNING last"))[0].last;
    row = (await q.query(`INSERT INTO orders(id,number,date,party_id,status,series,notes,created_by,updated_by,source_device) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9) RETURNING *`,
      [input.id, `ORD-${String(n).padStart(5, '0')}`, input.date ?? today(), input.partyId, input.status ?? 'draft', input.series ?? null, input.notes ?? null, user.id, input.device ?? null]))[0];
  }
  for (const [i, l] of (input.lines ?? []).entries()) {
    await q.query('INSERT INTO order_lines(order_id,line_no,product_id,batch_id,qty,free,rate,disc_pct,note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [input.id, i + 1, l.productId, l.batchId ?? null, q3(l.qty), q3(l.free ?? 0), l.rate === null || l.rate === undefined || l.rate === '' ? null : m(l.rate), D(l.discPct ?? 0).toFixed(2), l.note ?? null]);
  }
  await audit(q, user, existing ? 'update' : 'create', 'order', input.id, { number: row.number, lines: input.lines?.length ?? 0 });
  return row;
}

/** FEFO: earliest-expiring unexpired batches with stock first. Returns splits, or the shortfall. */
export async function pickBatches(q: Q, productId: number, need: ReturnType<typeof D>, date: string) {
  const rows = await q.query(`SELECT b.id, b.batch_no, b.expiry, coalesce(sum(s.qty),0)::text AS stock FROM batches b LEFT JOIN stock_moves s ON s.batch_id=b.id
    WHERE b.product_id=$1 AND (b.expiry IS NULL OR b.expiry >= $2) GROUP BY b.id HAVING coalesce(sum(s.qty),0) > 0 ORDER BY b.expiry NULLS LAST, b.id`, [productId, date]);
  const out: { batchId: number; take: ReturnType<typeof D> }[] = [];
  let left = need;
  for (const r of rows) {
    if (left.lte(0)) break;
    const take = D(r.stock).lt(left) ? D(r.stock) : left;
    out.push({ batchId: r.id, take }); left = left.minus(take);
  }
  return { splits: out, short: left.gt(0) ? left : D(0) };
}

export async function convertOrder(q: Q, user: Actor, orderId: string, opts: { series?: string; cashDiscPct?: string | number; payment?: { amount: string | number; mode: string; refNo?: string } | null; date?: string; allowOverLimit?: boolean }) {
  if (user.role === 'viewer') throw bad('Not allowed');
  const o = (await q.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [orderId]))[0];
  if (!o) throw notFound('Order');
  if (o.status === 'invoiced' && o.invoice_id) return { alreadyInvoiced: true, invoice: (await q.query('SELECT * FROM vouchers WHERE id=$1', [o.invoice_id]))[0] };
  if (o.status === 'cancelled') throw bad('This order is cancelled');
  if (!o.party_id) throw bad('Select the customer before making the bill');
  const lines = await q.query('SELECT ol.*, p.name, p.sale_rate, p.gst_rate FROM order_lines ol JOIN products p ON p.id=ol.product_id WHERE order_id=$1 ORDER BY line_no', [orderId]);
  if (!lines.length) throw bad('The order has no items');
  const date = opts.date ?? today();
  const saleLines: SaleLineIn[] = [];
  for (const l of lines) {
    const rate = l.rate ?? null;
    const splitRate = async (batchId: number) => rate ?? (await q.query('SELECT coalesce(sale_rate,$2) r FROM batches WHERE id=$1', [batchId, l.sale_rate]))[0].r;
    if (l.batch_id) { saleLines.push({ productId: l.product_id, batchId: l.batch_id, qty: l.qty, free: l.free, rate: await splitRate(l.batch_id), discPct: l.disc_pct }); continue; }
    const { splits, short } = await pickBatches(q, l.product_id, D(l.qty).plus(l.free), date);
    if (short.gt(0)) throw conflict(`Not enough stock for ${l.name}: short by ${short.toString()}`, { code: 'STOCK', productId: l.product_id });
    let paidLeft = D(l.qty), freeLeft = D(l.free);
    for (const s of splits) {
      const paid = paidLeft.lt(s.take) ? paidLeft : s.take; paidLeft = paidLeft.minus(paid);
      const free = s.take.minus(paid); freeLeft = freeLeft.minus(free);
      const r = await splitRate(s.batchId);
      if (rate === null && r === null) throw bad(`Set a sale rate for ${l.name}`);
      saleLines.push({ productId: l.product_id, batchId: s.batchId, qty: paid.toString(), free: free.toString(), rate: r, discPct: l.disc_pct });
    }
  }
  const inv = await createSale(q, user, { date, partyId: o.party_id, series: opts.series ?? o.series ?? undefined, lines: saleLines, cashDiscPct: opts.cashDiscPct, orderId, payment: opts.payment, allowOverLimit: opts.allowOverLimit });
  await q.query("UPDATE orders SET status='invoiced', invoice_id=$2, version=version+1, updated_at=now(), updated_by=$3 WHERE id=$1", [orderId, inv.id, user.id]);
  await audit(q, user, 'convert', 'order', orderId, { invoice: inv.doc_no });
  return { alreadyInvoiced: false, invoice: inv };
}

export async function stockCfg(q: Q) { return getSetting<any>(q, 'stock'); }
