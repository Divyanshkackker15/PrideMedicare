import type { Q } from '../db/index.ts';
import { calculateBill } from '../lib/gst.ts';
import { D, m, q as q3, r2, sum } from '../lib/money.ts';
import { bad, conflict, fyOf, isoDate, notFound, parseExpiry, today } from '../lib/util.ts';
import { accountId, getSetting } from './setup.ts';

export interface Actor { id: number; role: 'owner' | 'staff' | 'viewer' }
type VType = 'sale' | 'purchase' | 'sale_return' | 'purchase_return' | 'receipt' | 'payment' | 'expense' | 'journal' | 'contra' | 'stock_adjust';

export async function audit(q: Q, user: Actor | null, action: string, entity: string, entityId: string | number | null, details?: unknown, ip?: string) {
  await q.query('INSERT INTO audit_log(user_id,action,entity,entity_id,details,ip) VALUES ($1,$2,$3,$4,$5,$6)',
    [user?.id ?? null, action, entity, entityId === null ? null : String(entityId), details === undefined ? null : JSON.stringify(details), ip ?? null]);
}

async function seriesFor(q: Q, vtype: VType, code?: string) {
  const all = await getSetting<Record<string, { code: string; prefix: string; pad: number }[]>>(q, 'series');
  const list = all[vtype] ?? [];
  const s = code ? list.find((x) => x.code === code) : list[0];
  if (!s) throw bad(`Unknown number series "${code ?? ''}" for ${vtype}`);
  return s;
}
/** Allocates the next number inside the caller's transaction (row lock on the counter). */
export async function nextNumber(q: Q, vtype: VType, seriesCode: string | undefined, date: string) {
  const s = await seriesFor(q, vtype, seriesCode);
  const fy = fyOf(date);
  await q.query('INSERT INTO counters(vtype,series,fy,last) VALUES ($1,$2,$3,0) ON CONFLICT DO NOTHING', [vtype, s.code, fy]);
  const r = await q.query<{ last: number }>('UPDATE counters SET last = last + 1 WHERE vtype=$1 AND series=$2 AND fy=$3 RETURNING last', [vtype, s.code, fy]);
  const n = r[0].last;
  return { series: s.code, fy, number: n, docNo: `${s.prefix}${String(n).padStart(s.pad, '0')}` };
}

interface JRow { account: string | number; party?: number | null; debit?: string; credit?: string; narration?: string }
async function postJournal(q: Q, voucherId: number, date: string, rows: JRow[], reversal = false) {
  const clean = rows.filter((r) => !D(r.debit).isZero() || !D(r.credit).isZero());
  const dr = sum(clean.map((r) => r.debit ?? 0)), cr = sum(clean.map((r) => r.credit ?? 0));
  if (!dr.eq(cr)) throw new Error(`Unbalanced journal for voucher ${voucherId}: Dr ${dr} Cr ${cr}`);
  for (const r of clean) {
    const acc = typeof r.account === 'number' ? r.account : await accountId(q, r.account);
    let d = D(r.debit), c = D(r.credit);
    if (d.lt(0)) { c = c.minus(d); d = D(0); }
    if (c.lt(0)) { d = d.minus(c); c = D(0); }
    await q.query('INSERT INTO journal(voucher_id,date,account_id,party_id,debit,credit,narration,reversal) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [voucherId, date, acc, r.party ?? null, m(d), m(c), r.narration ?? null, reversal]);
  }
}

export async function batchStock(q: Q, batchId: number, lock = false): Promise<string> {
  if (lock) await q.query('SELECT id FROM batches WHERE id=$1 FOR UPDATE', [batchId]);
  const r = await q.query<{ s: string }>('SELECT coalesce(sum(qty),0)::text AS s FROM stock_moves WHERE batch_id=$1', [batchId]);
  return r[0].s;
}

async function getParty(q: Q, id: number | undefined | null, kinds: string[]) {
  if (!id) throw bad('Please select a party');
  const p = (await q.query('SELECT * FROM parties WHERE id=$1', [id]))[0];
  if (!p) throw notFound('Party');
  if (!kinds.includes(p.kind) && p.kind !== 'both') throw bad(`${p.name} is not set up as a ${kinds[0]}`);
  if (!p.active) throw bad(`${p.name} is inactive`);
  return p;
}

export async function partyBalance(q: Q, partyId: number): Promise<string> {
  const r = await q.query<{ b: string }>(
    `SELECT (coalesce((SELECT opening_balance FROM parties WHERE id=$1),0) + coalesce(sum(debit-credit),0))::text AS b FROM journal WHERE party_id=$1`, [partyId]);
  return r[0].b;
}

async function interStateFor(q: Q, party: any) {
  const biz = await getSetting<any>(q, 'business');
  const our = biz.stateCode || (biz.gstin ? String(biz.gstin).slice(0, 2) : '');
  const theirs = party.state_code || (party.gstin ? String(party.gstin).slice(0, 2) : '');
  return { inter: Boolean(our && theirs && our !== theirs), pos: theirs || our || null };
}

// ---------------------------------------------------------------- SALES
export interface SaleLineIn { productId: number; batchId: number; qty: string | number; free?: string | number; rate: string | number; discPct?: string | number; gstRate?: string | number; oldMrp?: string | number | null }
export interface SaleIn {
  date?: string; partyId: number; series?: string; lines: SaleLineIn[]; cashDiscPct?: string | number; schDiscount?: string | number;
  remark?: string; narration?: string; orderId?: string | null; dueDate?: string | null;
  payment?: { amount: string | number; mode: string; refNo?: string } | null; allowOverLimit?: boolean;
}

async function prepareSaleLines(q: Q, lines: SaleLineIn[], date: string, opts: { checkStock: boolean; ignoreVoucherId?: number }) {
  if (!lines?.length) throw bad('Add at least one item');
  const stockCfg = await getSetting<any>(q, 'stock');
  const out: any[] = [];
  const needByBatch = new Map<number, { need: ReturnType<typeof D>; name: string; batch: string }>();
  for (const [i, l] of lines.entries()) {
    const p = (await q.query('SELECT * FROM products WHERE id=$1', [l.productId]))[0];
    if (!p) throw bad(`Line ${i + 1}: product not found`);
    const b = (await q.query('SELECT * FROM batches WHERE id=$1 AND product_id=$2', [l.batchId, l.productId]))[0];
    if (!b) throw bad(`Line ${i + 1} (${p.name}): select a valid batch`);
    const qty = D(l.qty), free = D(l.free ?? 0), rate = D(l.rate), disc = D(l.discPct ?? 0);
    if (qty.lt(0) || free.lt(0) || qty.plus(free).lte(0)) throw bad(`Line ${i + 1} (${p.name}): enter a quantity`);
    if (rate.lt(0)) throw bad(`Line ${i + 1} (${p.name}): rate cannot be negative`);
    if (disc.lt(0) || disc.gt(100)) throw bad(`Line ${i + 1} (${p.name}): discount must be 0-100%`);
    if (stockCfg.blockExpired !== false && b.expiry && b.expiry < date)
      throw bad(`Line ${i + 1}: ${p.name} batch ${b.batch_no} expired on ${b.expiry}. Expired stock cannot be sold.`);
    const e = needByBatch.get(b.id) ?? { need: D(0), name: p.name, batch: b.batch_no };
    e.need = e.need.plus(qty).plus(free); needByBatch.set(b.id, e);
    out.push({ p, b, qty, free, rate, disc, gstRate: D(l.gstRate ?? p.gst_rate), oldMrp: l.oldMrp ?? null });
  }
  if (opts.checkStock && !stockCfg.allowNegative) {
    for (const [batchId, e] of needByBatch) {
      let avail = D(await batchStock(q, batchId, true));
      if (opts.ignoreVoucherId) {
        const back = await q.query<{ s: string }>('SELECT coalesce(-sum(qty),0)::text s FROM stock_moves WHERE batch_id=$1 AND voucher_id=$2', [batchId, opts.ignoreVoucherId]);
        avail = avail.plus(back[0].s);
      }
      if (e.need.gt(avail)) throw conflict(`Not enough stock: ${e.name} batch ${e.batch} has ${avail.toString()} available, bill needs ${e.need.toString()}`, { code: 'STOCK', batchId, available: avail.toString() });
    }
  }
  return out;
}

async function writeSaleBody(q: Q, voucherId: number, date: string, party: any, prepared: Awaited<ReturnType<typeof prepareSaleLines>>, calc: ReturnType<typeof calculateBill>, user: Actor, kind: 'sale' | 'sale_return') {
  for (const [i, l] of prepared.entries()) {
    const c = calc.lines[i];
    await q.query(`INSERT INTO voucher_lines(voucher_id,line_no,product_id,batch_id,name,packing,hsn,batch_no,expiry,qty,free,mrp,old_mrp,rate,disc_pct,amount,gst_rate,taxable,cgst,sgst,igst,cost_rate)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
      [voucherId, i + 1, l.p.id, l.b.id, l.p.name, l.p.packing, l.p.hsn, l.b.batch_no, l.b.expiry, q3(l.qty), q3(l.free), l.b.mrp ?? l.p.mrp, l.oldMrp,
        m(l.rate), l.disc.toFixed(2), c.amount, c.gstRate, c.taxable, c.cgst, c.sgst, c.igst, l.b.purchase_rate]);
    const sign = kind === 'sale' ? -1 : 1;
    await q.query('INSERT INTO stock_moves(date,product_id,batch_id,qty,kind,voucher_id,user_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [date, l.p.id, l.b.id, q3(l.qty.plus(l.free).times(sign)), kind, voucherId, user.id]);
  }
  const ro = D(calc.roundOff);
  const partyRow = { account: 'DEBTORS', party: party.id };
  const rows: JRow[] = kind === 'sale'
    ? [{ ...partyRow, debit: calc.total }, { account: 'SALES', credit: calc.taxable }, { account: 'OUT_CGST', credit: calc.cgst }, { account: 'OUT_SGST', credit: calc.sgst }, { account: 'OUT_IGST', credit: calc.igst },
      ro.gte(0) ? { account: 'ROUND_OFF', credit: m(ro) } : { account: 'ROUND_OFF', debit: m(ro.neg()) }]
    : [{ ...partyRow, credit: calc.total }, { account: 'SALES_RET', debit: calc.taxable }, { account: 'OUT_CGST', debit: calc.cgst }, { account: 'OUT_SGST', debit: calc.sgst }, { account: 'OUT_IGST', debit: calc.igst },
      ro.gte(0) ? { account: 'ROUND_OFF', debit: m(ro) } : { account: 'ROUND_OFF', credit: m(ro.neg()) }];
  await postJournal(q, voucherId, date, rows);
}

export async function createSale(q: Q, user: Actor, input: SaleIn) {
  const date = input.date ?? today();
  if (!isoDate(date)) throw bad('Invalid bill date');
  const party = await getParty(q, input.partyId, ['customer']);
  const prepared = await prepareSaleLines(q, input.lines, date, { checkStock: true });
  const { inter, pos } = await interStateFor(q, party);
  const calc = calculateBill({ interState: inter, cashDiscPct: input.cashDiscPct ?? party.default_cash_disc, schDiscount: input.schDiscount,
    lines: prepared.map((l) => ({ qty: l.qty, free: l.free, rate: l.rate, discPct: l.disc, gstRate: l.gstRate })) });
  if (party.credit_limit && !input.allowOverLimit) {
    const after = D(await partyBalance(q, party.id)).plus(calc.total).minus(input.payment?.amount ?? 0);
    if (after.gt(party.credit_limit)) throw conflict(`${party.name} will exceed the credit limit of Rs ${party.credit_limit} (balance after bill: Rs ${m(after)})`, { code: 'CREDIT_LIMIT' });
  }
  if (input.allowOverLimit && user.role !== 'owner') throw bad('Only the owner can bill over a credit limit');
  const n = await nextNumber(q, 'sale', input.series ?? party.default_series ?? undefined, date);
  const v = (await q.query(`INSERT INTO vouchers(vtype,series,fy,number,doc_no,date,party_id,inter_state,place_of_supply,sub_total,sch_discount,cash_disc_pct,cash_discount,taxable,cgst,sgst,igst,round_off,total,remark,narration,order_id,due_date,created_by)
     VALUES ('sale',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING *`,
    [n.series, n.fy, n.number, n.docNo, date, party.id, inter, pos, calc.subTotal, calc.schDiscount, calc.cashDiscPct, calc.cashDiscount, calc.taxable, calc.cgst, calc.sgst, calc.igst, calc.roundOff, calc.total,
      input.remark ?? null, input.narration ?? null, input.orderId ?? null, input.dueDate ?? (party.credit_days ? new Date(Date.parse(date) + party.credit_days * 864e5).toISOString().slice(0, 10) : null), user.id]))[0];
  await writeSaleBody(q, v.id, date, party, prepared, calc, user, 'sale');
  if (input.payment && D(input.payment.amount).gt(0)) {
    await createMoney(q, user, { kind: 'receipt', date, partyId: party.id, amount: input.payment.amount, mode: input.payment.mode, refNo: input.payment.refNo, allocations: [{ voucherId: v.id, amount: m(D(input.payment.amount).gt(calc.total) ? calc.total : input.payment.amount) }], narration: `Against bill ${n.docNo}` });
  }
  await audit(q, user, 'create', 'sale', v.id, { docNo: n.docNo, total: calc.total });
  return v;
}

/** Revise a posted sale: keeps the bill number, snapshots the old version, reverses old stock/journal and posts the new one. */
export async function reviseSale(q: Q, user: Actor, voucherId: number, input: SaleIn, reason: string) {
  if (user.role !== 'owner') throw bad('Only the owner can edit a posted bill');
  if (!reason?.trim()) throw bad('Please give a reason for editing this bill');
  const v = (await q.query("SELECT * FROM vouchers WHERE id=$1 AND vtype='sale' FOR UPDATE", [voucherId]))[0];
  if (!v) throw notFound('Bill');
  if (v.status !== 'posted') throw bad('A cancelled bill cannot be edited');
  if (v.einv_status === 'generated') throw bad('This bill has an IRN. Cancel the e-invoice first, or issue a credit note.');
  const alloc = await q.query<{ s: string }>('SELECT coalesce(sum(amount),0)::text s FROM allocations WHERE to_voucher_id=$1 AND active', [voucherId]);
  const date = input.date ?? v.date;
  if (fyOf(date) !== v.fy) throw bad('The bill date must stay in the same financial year');
  const party = await getParty(q, input.partyId ?? v.party_id, ['customer']);
  const prepared = await prepareSaleLines(q, input.lines, date, { checkStock: true, ignoreVoucherId: voucherId });
  const { inter, pos } = await interStateFor(q, party);
  const calc = calculateBill({ interState: inter, cashDiscPct: input.cashDiscPct ?? v.cash_disc_pct, schDiscount: input.schDiscount ?? v.sch_discount,
    lines: prepared.map((l) => ({ qty: l.qty, free: l.free, rate: l.rate, discPct: l.disc, gstRate: l.gstRate })) });
  if (D(alloc[0].s).gt(calc.total)) throw bad(`Payments of Rs ${alloc[0].s} are already adjusted against this bill; the new total cannot be lower`);
  const oldLines = await q.query('SELECT * FROM voucher_lines WHERE voucher_id=$1 ORDER BY line_no', [voucherId]);
  await q.query('INSERT INTO voucher_revisions(voucher_id,revision,snapshot,reason,user_id) VALUES ($1,$2,$3,$4,$5)', [voucherId, v.revision, JSON.stringify({ voucher: v, lines: oldLines }), reason, user.id]);
  await reverseEffects(q, user, v, date, 'revision');
  await q.query('DELETE FROM voucher_lines WHERE voucher_id=$1', [voucherId]);
  await q.query(`UPDATE vouchers SET date=$2,party_id=$3,inter_state=$4,place_of_supply=$5,sub_total=$6,sch_discount=$7,cash_disc_pct=$8,cash_discount=$9,taxable=$10,cgst=$11,sgst=$12,igst=$13,round_off=$14,total=$15,remark=$16,revision=revision+1 WHERE id=$1`,
    [voucherId, date, party.id, inter, pos, calc.subTotal, calc.schDiscount, calc.cashDiscPct, calc.cashDiscount, calc.taxable, calc.cgst, calc.sgst, calc.igst, calc.roundOff, calc.total, input.remark ?? v.remark]);
  await writeSaleBody(q, voucherId, date, party, prepared, calc, user, 'sale');
  await audit(q, user, 'revise', 'sale', voucherId, { docNo: v.doc_no, reason, oldTotal: v.total, newTotal: calc.total });
  return (await q.query('SELECT * FROM vouchers WHERE id=$1', [voucherId]))[0];
}

async function reverseEffects(q: Q, user: Actor, v: any, date: string, why: string) {
  // net effect per batch of everything this voucher has done so far (original + earlier revisions)
  const moves = await q.query("SELECT product_id, batch_id, sum(qty)::text AS qty FROM stock_moves WHERE voucher_id=$1 GROUP BY product_id, batch_id HAVING sum(qty) <> 0", [v.id]);
  for (const mv of moves) {
    if (D(mv.qty).gt(0)) { // reversing an inward move: make sure the stock is still there
      const avail = D(await batchStock(q, mv.batch_id, true));
      if (avail.lt(mv.qty)) throw conflict(`Cannot ${why}: stock from this voucher has already been sold (batch needs ${mv.qty}, only ${avail} left)`);
    }
    await q.query('INSERT INTO stock_moves(date,product_id,batch_id,qty,kind,voucher_id,note,user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [date, mv.product_id, mv.batch_id, q3(D(mv.qty).neg()), `${v.vtype}_reversal`, v.id, why, user.id]);
  }
  const j = await q.query('SELECT * FROM journal WHERE voucher_id=$1 AND NOT reversal', [v.id]);
  const prevRev = await q.query('SELECT * FROM journal WHERE voucher_id=$1 AND reversal', [v.id]);
  // net out everything currently effective for this voucher
  const net = new Map<string, { account: number; party: number | null; amt: ReturnType<typeof D> }>();
  for (const r of [...j, ...prevRev]) {
    const k = `${r.account_id}:${r.party_id ?? ''}`;
    const e = net.get(k) ?? { account: r.account_id, party: r.party_id, amt: D(0) };
    e.amt = e.amt.plus(D(r.debit).minus(r.credit)); net.set(k, e);
  }
  await postJournal(q, v.id, date, [...net.values()].map((e) => ({ account: e.account, party: e.party, debit: e.amt.lt(0) ? m(e.amt.neg()) : '0', credit: e.amt.gt(0) ? m(e.amt) : '0', narration: why })), true);
}

export async function cancelVoucher(q: Q, user: Actor, voucherId: number, reason: string) {
  if (user.role !== 'owner') throw bad('Only the owner can cancel a posted voucher');
  if (!reason?.trim()) throw bad('Please give a reason for cancelling');
  const v = (await q.query('SELECT * FROM vouchers WHERE id=$1 FOR UPDATE', [voucherId]))[0];
  if (!v) throw notFound('Voucher');
  if (v.status === 'cancelled') return v; // idempotent
  if (v.einv_status === 'generated') throw bad('Cancel the e-invoice (IRN) on the IRP first, then cancel the bill.');
  const against = await q.query<{ s: string }>('SELECT coalesce(sum(amount),0)::text s FROM allocations WHERE to_voucher_id=$1 AND active', [voucherId]);
  if (D(against[0].s).gt(0)) throw bad(`Rs ${against[0].s} of payments are adjusted against this bill. Cancel or re-adjust those receipts first.`);
  await reverseEffects(q, user, v, today() < v.date ? v.date : today(), 'cancellation');
  await q.query('UPDATE allocations SET active=false WHERE from_voucher_id=$1', [voucherId]);
  await q.query('UPDATE vouchers SET status=$2,cancelled_by=$3,cancelled_at=now(),cancel_reason=$4 WHERE id=$1', [voucherId, 'cancelled', user.id, reason]);
  if (v.order_id) await q.query("UPDATE orders SET status='confirmed', invoice_id=NULL, version=version+1, updated_at=now() WHERE id=$1 AND invoice_id=$2", [v.order_id, voucherId]);
  await audit(q, user, 'cancel', v.vtype, voucherId, { docNo: v.doc_no, reason });
  return (await q.query('SELECT * FROM vouchers WHERE id=$1', [voucherId]))[0];
}

// ---------------------------------------------------------------- PURCHASES
export interface PurchaseLineIn { productId: number; batchNo: string; expiry: string; mfg?: string | null; qty: string | number; free?: string | number; rate: string | number; discPct?: string | number; gstRate?: string | number; mrp?: string | number; saleRate?: string | number | null }
export interface PurchaseIn { date?: string; partyId: number; refNo: string; refDate?: string; lines: PurchaseLineIn[]; cashDiscPct?: string | number; schDiscount?: string | number; narration?: string; importId?: number | null; dueDate?: string | null }

export async function createPurchase(q: Q, user: Actor, input: PurchaseIn) {
  const date = input.date ?? today();
  if (!isoDate(date)) throw bad('Invalid date');
  if (!input.refNo?.trim()) throw bad("Enter the supplier's bill number");
  const party = await getParty(q, input.partyId, ['supplier']);
  const dup = await q.query("SELECT doc_no FROM vouchers WHERE vtype='purchase' AND status='posted' AND party_id=$1 AND upper(ref_no)=upper($2)", [party.id, input.refNo.trim()]);
  if (dup[0]) throw conflict(`Bill ${input.refNo} from ${party.name} is already entered as ${dup[0].doc_no}`, { code: 'DUPLICATE_BILL' });
  if (!input.lines?.length) throw bad('Add at least one item');
  const prepared: any[] = [];
  for (const [i, l] of input.lines.entries()) {
    const p = (await q.query('SELECT * FROM products WHERE id=$1', [l.productId]))[0];
    if (!p) throw bad(`Line ${i + 1}: product not found`);
    const exp = parseExpiry(l.expiry);
    if (!l.batchNo?.trim()) throw bad(`Line ${i + 1} (${p.name}): enter the batch number`);
    if (!exp) throw bad(`Line ${i + 1} (${p.name}): enter a valid expiry (MM/YY)`);
    const qty = D(l.qty), free = D(l.free ?? 0);
    if (qty.lt(0) || free.lt(0) || qty.plus(free).lte(0)) throw bad(`Line ${i + 1} (${p.name}): enter a quantity`);
    if (D(l.rate).lt(0)) throw bad(`Line ${i + 1}: rate cannot be negative`);
    prepared.push({ p, l, exp, qty, free });
  }
  const { inter, pos } = await interStateFor(q, party);
  const calc = calculateBill({ interState: inter, cashDiscPct: input.cashDiscPct, schDiscount: input.schDiscount,
    lines: prepared.map(({ p, l, qty, free }) => ({ qty, free, rate: l.rate, discPct: l.discPct ?? 0, gstRate: l.gstRate ?? p.gst_rate })) });
  const n = await nextNumber(q, 'purchase', undefined, date);
  const v = (await q.query(`INSERT INTO vouchers(vtype,series,fy,number,doc_no,date,party_id,inter_state,place_of_supply,sub_total,sch_discount,cash_disc_pct,cash_discount,taxable,cgst,sgst,igst,round_off,total,ref_no,ref_date,narration,import_id,due_date,created_by)
     VALUES ('purchase',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) RETURNING *`,
    [n.series, n.fy, n.number, n.docNo, date, party.id, inter, pos, calc.subTotal, calc.schDiscount, calc.cashDiscPct, calc.cashDiscount, calc.taxable, calc.cgst, calc.sgst, calc.igst, calc.roundOff, calc.total,
      input.refNo.trim(), input.refDate ?? date, input.narration ?? null, input.importId ?? null, input.dueDate ?? null, user.id]))[0];
  for (const [i, { p, l, exp, qty, free }] of prepared.entries()) {
    const c = calc.lines[i];
    const landed = r2(D(c.taxable).div(qty.plus(free))); // cost per unit incl. free goods, excl. GST
    const mrp = l.mrp ?? p.mrp;
    let b = (await q.query('SELECT * FROM batches WHERE product_id=$1 AND batch_no=$2 AND expiry=$3', [p.id, l.batchNo.trim().toUpperCase(), exp]))[0];
    if (!b) {
      b = (await q.query('INSERT INTO batches(product_id,batch_no,expiry,mfg,mrp,purchase_rate,sale_rate) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
        [p.id, l.batchNo.trim().toUpperCase(), exp, parseExpiry(l.mfg) ?? null, mrp, m(landed), l.saleRate ?? p.sale_rate]))[0];
    } else {
      // existing batch: weighted average landed cost so profit stays honest
      const have = D(await batchStock(q, b.id, true));
      const cost = have.gt(0) && b.purchase_rate ? r2(D(b.purchase_rate).times(have).plus(landed.times(qty.plus(free))).div(have.plus(qty).plus(free))) : landed;
      await q.query('UPDATE batches SET purchase_rate=$2, mrp=coalesce($3,mrp) WHERE id=$1', [b.id, m(cost), mrp]);
    }
    await q.query(`INSERT INTO voucher_lines(voucher_id,line_no,product_id,batch_id,name,packing,hsn,batch_no,expiry,qty,free,mrp,rate,disc_pct,amount,gst_rate,taxable,cgst,sgst,igst,cost_rate)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
      [v.id, i + 1, p.id, b.id, p.name, p.packing, p.hsn, b.batch_no, exp, q3(qty), q3(free), mrp, m(l.rate), D(l.discPct ?? 0).toFixed(2), c.amount, c.gstRate, c.taxable, c.cgst, c.sgst, c.igst, m(landed)]);
    await q.query('INSERT INTO stock_moves(date,product_id,batch_id,qty,kind,voucher_id,user_id) VALUES ($1,$2,$3,$4,$5,$6,$7)', [date, p.id, b.id, q3(qty.plus(free)), 'purchase', v.id, user.id]);
    await q.query('UPDATE products SET purchase_rate=$2, updated_at=now() WHERE id=$1', [p.id, m(l.rate)]);
  }
  const ro = D(calc.roundOff);
  await postJournal(q, v.id, date, [
    { account: 'CREDITORS', party: party.id, credit: calc.total }, { account: 'PURCHASE', debit: calc.taxable },
    { account: 'IN_CGST', debit: calc.cgst }, { account: 'IN_SGST', debit: calc.sgst }, { account: 'IN_IGST', debit: calc.igst },
    ro.gte(0) ? { account: 'ROUND_OFF', debit: m(ro) } : { account: 'ROUND_OFF', credit: m(ro.neg()) },
  ]);
  if (input.importId) await q.query("UPDATE imports SET status='committed', voucher_id=$2 WHERE id=$1", [input.importId, v.id]);
  await audit(q, user, 'create', 'purchase', v.id, { docNo: n.docNo, refNo: input.refNo, total: calc.total });
  return v;
}

// ---------------------------------------------------------------- RETURNS
export interface ReturnIn { kind: 'sale_return' | 'purchase_return'; date?: string; partyId: number; lines: { productId: number; batchId: number; qty: string | number; free?: string | number; rate: string | number; discPct?: string | number; gstRate?: string | number }[]; againstVoucherId?: number | null; narration?: string }
export async function createReturn(q: Q, user: Actor, input: ReturnIn) {
  const date = input.date ?? today();
  const party = await getParty(q, input.partyId, [input.kind === 'sale_return' ? 'customer' : 'supplier']);
  const prepared = await prepareSaleLines(q, input.lines as SaleLineIn[], '0000-00-00', { checkStock: input.kind === 'purchase_return' });
  const { inter, pos } = await interStateFor(q, party);
  const calc = calculateBill({ interState: inter, lines: prepared.map((l) => ({ qty: l.qty, free: l.free, rate: l.rate, discPct: l.disc, gstRate: l.gstRate })) });
  const n = await nextNumber(q, input.kind, undefined, date);
  const v = (await q.query(`INSERT INTO vouchers(vtype,series,fy,number,doc_no,date,party_id,inter_state,place_of_supply,sub_total,taxable,cgst,sgst,igst,round_off,total,narration,created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
    [input.kind, n.series, n.fy, n.number, n.docNo, date, party.id, inter, pos, calc.subTotal, calc.taxable, calc.cgst, calc.sgst, calc.igst, calc.roundOff, calc.total, input.narration ?? null, user.id]))[0];
  if (input.kind === 'sale_return') {
    await writeSaleBody(q, v.id, date, party, prepared, calc, user, 'sale_return');
  } else {
    for (const [i, l] of prepared.entries()) {
      const c = calc.lines[i];
      await q.query(`INSERT INTO voucher_lines(voucher_id,line_no,product_id,batch_id,name,packing,hsn,batch_no,expiry,qty,free,mrp,rate,disc_pct,amount,gst_rate,taxable,cgst,sgst,igst,cost_rate)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
        [v.id, i + 1, l.p.id, l.b.id, l.p.name, l.p.packing, l.p.hsn, l.b.batch_no, l.b.expiry, q3(l.qty), q3(l.free), l.b.mrp, m(l.rate), l.disc.toFixed(2), c.amount, c.gstRate, c.taxable, c.cgst, c.sgst, c.igst, l.b.purchase_rate]);
      await q.query('INSERT INTO stock_moves(date,product_id,batch_id,qty,kind,voucher_id,user_id) VALUES ($1,$2,$3,$4,$5,$6,$7)', [date, l.p.id, l.b.id, q3(l.qty.plus(l.free).neg()), 'purchase_return', v.id, user.id]);
    }
    const ro = D(calc.roundOff);
    await postJournal(q, v.id, date, [
      { account: 'CREDITORS', party: party.id, debit: calc.total }, { account: 'PURCH_RET', credit: calc.taxable },
      { account: 'IN_CGST', credit: calc.cgst }, { account: 'IN_SGST', credit: calc.sgst }, { account: 'IN_IGST', credit: calc.igst },
      ro.gte(0) ? { account: 'ROUND_OFF', credit: m(ro) } : { account: 'ROUND_OFF', debit: m(ro.neg()) },
    ]);
  }
  if (input.againstVoucherId) await allocate(q, v.id, [{ voucherId: input.againstVoucherId, amount: calc.total }], party.id);
  await audit(q, user, 'create', input.kind, v.id, { docNo: n.docNo, total: calc.total });
  return v;
}

// ---------------------------------------------------------------- MONEY (receipts / payments)
export interface MoneyIn { kind: 'receipt' | 'payment'; date?: string; partyId: number; amount: string | number; mode: string; refNo?: string; narration?: string; allocations?: { voucherId: number; amount: string | number }[] }
export async function createMoney(q: Q, user: Actor, input: MoneyIn) {
  const date = input.date ?? today();
  if (!isoDate(date)) throw bad('Invalid date');
  const amt = D(input.amount);
  if (amt.lte(0)) throw bad('Enter an amount greater than zero');
  const party = await getParty(q, input.partyId, [input.kind === 'receipt' ? 'customer' : 'supplier']);
  const modes = await getSetting<{ code: string; label: string; account: string }[]>(q, 'payModes');
  const mode = modes.find((x) => x.code === input.mode);
  if (!mode) throw bad('Select a payment mode');
  const accId = await accountId(q, mode.account);
  const n = await nextNumber(q, input.kind, undefined, date);
  const v = (await q.query(`INSERT INTO vouchers(vtype,series,fy,number,doc_no,date,party_id,total,pay_mode,account_id,ref_no,narration,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [input.kind, n.series, n.fy, n.number, n.docNo, date, party.id, m(amt), mode.code, accId, input.refNo ?? null, input.narration ?? null, user.id]))[0];
  const ctrl = input.kind === 'receipt' ? 'DEBTORS' : 'CREDITORS';
  await postJournal(q, v.id, date, input.kind === 'receipt'
    ? [{ account: accId, debit: m(amt) }, { account: ctrl, party: party.id, credit: m(amt) }]
    : [{ account: ctrl, party: party.id, debit: m(amt) }, { account: accId, credit: m(amt) }]);
  if (input.allocations?.length) await allocate(q, v.id, input.allocations, party.id);
  await audit(q, user, 'create', input.kind, v.id, { docNo: n.docNo, amount: m(amt), mode: mode.code });
  return v;
}

export async function allocate(q: Q, fromId: number, allocs: { voucherId: number; amount: string | number }[], partyId: number) {
  const from = (await q.query('SELECT * FROM vouchers WHERE id=$1', [fromId]))[0];
  const used = await q.query<{ s: string }>('SELECT coalesce(sum(amount),0)::text s FROM allocations WHERE from_voucher_id=$1 AND active', [fromId]);
  let left = D(from.total).minus(used[0].s);
  for (const a of allocs) {
    const amt = D(a.amount);
    if (amt.lte(0)) continue;
    const bill = (await q.query('SELECT * FROM vouchers WHERE id=$1 FOR UPDATE', [a.voucherId]))[0];
    if (!bill || bill.party_id !== partyId || bill.status !== 'posted') throw bad('Invalid bill for adjustment');
    const paid = await q.query<{ s: string }>('SELECT coalesce(sum(amount),0)::text s FROM allocations WHERE to_voucher_id=$1 AND active', [bill.id]);
    const due = D(bill.total).minus(paid[0].s);
    if (amt.gt(due)) throw bad(`Bill ${bill.doc_no} has only Rs ${m(due)} pending`);
    if (amt.gt(left)) throw bad('Adjusted amount is more than the voucher amount');
    await q.query('INSERT INTO allocations(from_voucher_id,to_voucher_id,amount) VALUES ($1,$2,$3)', [fromId, bill.id, m(amt)]);
    left = left.minus(amt);
  }
}

// ---------------------------------------------------------------- EXPENSE / JOURNAL / CONTRA
export async function createExpense(q: Q, user: Actor, input: { date?: string; accountId: number; amount: string | number; gstRate?: string | number; mode: string; partyId?: number | null; refNo?: string; narration?: string }) {
  const date = input.date ?? today();
  const net = D(input.amount);
  if (net.lte(0)) throw bad('Enter an amount');
  const acc = (await q.query("SELECT * FROM accounts WHERE id=$1 AND grp='expense'", [input.accountId]))[0];
  if (!acc) throw bad('Select an expense head');
  const gst = r2(net.times(D(input.gstRate ?? 0)).div(100));
  const total = net.plus(gst);
  const modes = await getSetting<any[]>(q, 'payModes');
  const n = await nextNumber(q, 'expense', undefined, date);
  let creditRow: JRow;
  if (input.mode === 'credit') {
    if (!input.partyId) throw bad('Select the supplier for a credit expense');
    await getParty(q, input.partyId, ['supplier']);
    creditRow = { account: 'CREDITORS', party: input.partyId, credit: m(total) };
  } else {
    const mode = modes.find((x) => x.code === input.mode); if (!mode) throw bad('Select a payment mode');
    creditRow = { account: mode.account, credit: m(total) };
  }
  const v = (await q.query(`INSERT INTO vouchers(vtype,series,fy,number,doc_no,date,party_id,taxable,cgst,sgst,total,pay_mode,ref_no,narration,created_by)
     VALUES ('expense',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [n.series, n.fy, n.number, n.docNo, date, input.partyId ?? null, m(net), m(gst.div(2)), m(gst.minus(r2(gst.div(2)))), m(total), input.mode, input.refNo ?? null, input.narration ?? acc.name, user.id]))[0];
  await postJournal(q, v.id, date, [{ account: acc.id, debit: m(net) }, { account: 'IN_CGST', debit: m(r2(gst.div(2))) }, { account: 'IN_SGST', debit: m(gst.minus(r2(gst.div(2)))) }, creditRow]);
  await audit(q, user, 'create', 'expense', v.id, { docNo: n.docNo, total: m(total) });
  return v;
}

export async function createJournalVoucher(q: Q, user: Actor, input: { date?: string; vtype?: 'journal' | 'contra'; rows: { accountId: number; partyId?: number | null; debit?: string | number; credit?: string | number }[]; narration?: string }) {
  if (user.role !== 'owner') throw bad('Only the owner can pass journal entries');
  const date = input.date ?? today();
  const rows = input.rows ?? [];
  if (rows.length < 2) throw bad('A journal needs at least two lines');
  const dr = sum(rows.map((r) => r.debit ?? 0)), cr = sum(rows.map((r) => r.credit ?? 0));
  if (!dr.eq(cr) || dr.lte(0)) throw bad(`Debit (${m(dr)}) and credit (${m(cr)}) must be equal`);
  for (const r of rows) {
    const acc = (await q.query('SELECT code FROM accounts WHERE id=$1', [r.accountId]))[0];
    if (!acc) throw bad('Unknown account');
    if ((acc.code === 'DEBTORS' || acc.code === 'CREDITORS') && !r.partyId) throw bad('Select the party for Sundry Debtors/Creditors lines');
  }
  const vt = input.vtype ?? 'journal';
  const n = await nextNumber(q, vt, undefined, date);
  const v = (await q.query(`INSERT INTO vouchers(vtype,series,fy,number,doc_no,date,total,narration,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [vt, n.series, n.fy, n.number, n.docNo, date, m(dr), input.narration ?? null, user.id]))[0];
  await postJournal(q, v.id, date, rows.map((r) => ({ account: r.accountId, party: r.partyId ?? null, debit: m(D(r.debit ?? 0)), credit: m(D(r.credit ?? 0)) })));
  await audit(q, user, 'create', vt, v.id, { docNo: n.docNo, amount: m(dr) });
  return v;
}

// ---------------------------------------------------------------- STOCK ADJUSTMENT / OPENING
export async function adjustStock(q: Q, user: Actor, input: { date?: string; batchId: number; qty: string | number; reason: string; kind?: 'adjust' | 'opening' | 'expiry_writeoff' }) {
  if (user.role === 'viewer') throw bad('Not allowed');
  if (!input.reason?.trim()) throw bad('Give a reason for the stock adjustment');
  const date = input.date ?? today();
  const b = (await q.query('SELECT b.*, p.name FROM batches b JOIN products p ON p.id=b.product_id WHERE b.id=$1', [input.batchId]))[0];
  if (!b) throw notFound('Batch');
  const qty = D(input.qty);
  if (qty.isZero()) throw bad('Quantity cannot be zero');
  const have = D(await batchStock(q, b.id, true));
  if (have.plus(qty).lt(0)) throw bad(`Only ${have} in stock for ${b.name} batch ${b.batch_no}`);
  const n = await nextNumber(q, 'stock_adjust', undefined, date);
  const value = r2(qty.abs().times(b.purchase_rate ?? 0));
  const v = (await q.query(`INSERT INTO vouchers(vtype,series,fy,number,doc_no,date,total,narration,created_by) VALUES ('stock_adjust',$1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [n.series, n.fy, n.number, n.docNo, date, m(value), `${input.kind ?? 'adjust'}: ${input.reason}`, user.id]))[0];
  await q.query('INSERT INTO stock_moves(date,product_id,batch_id,qty,kind,voucher_id,note,user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [date, b.product_id, b.id, q3(qty), input.kind ?? 'adjust', v.id, input.reason, user.id]);
  await audit(q, user, 'stock_adjust', 'batch', b.id, { qty: qty.toString(), reason: input.reason, docNo: n.docNo });
  return v;
}
