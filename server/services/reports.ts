import type { Q } from '../db/index.ts';
import { D, m, sum } from '../lib/money.ts';
import { STATES } from '../lib/gst.ts';
import { addDays, fyOf, fyRange, today } from '../lib/util.ts';
import { getSetting } from './setup.ts';

/** Costing method used everywhere for profit and stock value (shown to the user):
 *  batch-wise landed cost = purchase taxable value / (qty + free), excluding GST; weighted average within a batch. */
export const COSTING_NOTE = 'Cost = batch purchase rate after discounts, spread over free goods, excluding GST (weighted average within a batch). Lines without a known purchase cost are excluded from profit and listed separately.';

const STOCK_CTE = `st AS (SELECT batch_id, sum(qty) q FROM stock_moves WHERE date <= $1 GROUP BY batch_id)`;

export async function stockSummary(q: Q, opts: { asOf?: string; q?: string; categoryId?: number; onlyInStock?: boolean } = {}) {
  const asOf = opts.asOf ?? today();
  const cfg = await getSetting<any>(q, 'stock');
  const near = addDays(asOf, Number(cfg.nearExpiryDays ?? 90));
  const params: unknown[] = [asOf, near];
  let where = 'WHERE p.active';
  if (opts.q) { params.push(`%${opts.q}%`); where += ` AND (p.name ILIKE $${params.length} OR p.generic ILIKE $${params.length} OR p.code ILIKE $${params.length} OR p.barcode = $${params.length})`; }
  if (opts.categoryId) { params.push(opts.categoryId); where += ` AND EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=p.id AND pc.category_id=$${params.length})`; }
  const rows = await q.query(`WITH ${STOCK_CTE}
    SELECT p.id, p.name, p.packing, p.company, p.hsn, p.gst_rate, p.mrp, p.sale_rate, p.min_stock, p.reorder_qty, p.image_file_id,
      coalesce(sum(st.q),0)::text AS stock,
      coalesce(sum(st.q) FILTER (WHERE b.expiry IS NULL OR b.expiry >= $1),0)::text AS sellable,
      coalesce(sum(st.q) FILTER (WHERE b.expiry < $1),0)::text AS expired,
      coalesce(sum(st.q) FILTER (WHERE b.expiry >= $1 AND b.expiry <= $2),0)::text AS near_expiry,
      coalesce(sum(st.q * coalesce(b.purchase_rate,0)),0)::numeric(14,2)::text AS value,
      count(*) FILTER (WHERE st.q > 0 AND b.purchase_rate IS NULL)::int AS uncosted_batches,
      min(b.expiry) FILTER (WHERE st.q > 0 AND b.expiry >= $1) AS next_expiry
    FROM products p LEFT JOIN batches b ON b.product_id=p.id LEFT JOIN st ON st.batch_id=b.id
    ${where} GROUP BY p.id ORDER BY p.name`, params);
  const out = rows.map((r: any) => ({ ...r, low: D(r.sellable).lte(r.min_stock) && D(r.min_stock).gt(0), out: D(r.sellable).lte(0) }));
  return opts.onlyInStock ? out.filter((r: any) => D(r.stock).gt(0)) : out;
}

export async function batchList(q: Q, opts: { productId?: number; filter?: 'all' | 'instock' | 'near' | 'expired'; asOf?: string }) {
  const asOf = opts.asOf ?? today();
  const cfg = await getSetting<any>(q, 'stock');
  const near = addDays(asOf, Number(cfg.nearExpiryDays ?? 90));
  const params: unknown[] = [asOf, near];
  let where = 'WHERE true';
  if (opts.productId) { params.push(opts.productId); where += ` AND b.product_id=$${params.length}`; }
  if (opts.filter === 'instock') where += ' AND coalesce(st.q,0) > 0';
  if (opts.filter === 'near') where += ' AND coalesce(st.q,0) > 0 AND b.expiry >= $1 AND b.expiry <= $2';
  if (opts.filter === 'expired') where += ' AND coalesce(st.q,0) > 0 AND b.expiry < $1';
  return q.query(`WITH ${STOCK_CTE} SELECT b.*, p.name, p.packing, coalesce(st.q,0)::text AS stock,
      (b.expiry < $1) AS is_expired, (b.expiry >= $1 AND b.expiry <= $2) AS is_near,
      (coalesce(st.q,0) * coalesce(b.purchase_rate,0))::numeric(14,2)::text AS value
    FROM batches b JOIN products p ON p.id=b.product_id LEFT JOIN st ON st.batch_id=b.id ${where} ORDER BY p.name, b.expiry NULLS LAST`, params);
}

export async function partyBalances(q: Q, kind?: 'customer' | 'supplier') {
  const params: unknown[] = [];
  let w = 'WHERE p.active';
  if (kind) { params.push(kind); w += ` AND (p.kind=$1 OR p.kind='both')`; }
  return q.query(`SELECT p.id, p.name, p.kind, p.phone, p.gstin, p.credit_limit, p.credit_days,
      (p.opening_balance + coalesce((SELECT sum(debit-credit) FROM journal j WHERE j.party_id=p.id),0))::numeric(14,2)::text AS balance,
      (SELECT max(date) FROM vouchers v WHERE v.party_id=p.id AND v.vtype IN ('receipt','payment') AND v.status='posted') AS last_payment,
      (SELECT max(date) FROM vouchers v WHERE v.party_id=p.id AND v.vtype IN ('sale','purchase') AND v.status='posted') AS last_bill
    FROM parties p ${w} ORDER BY p.name`, params);
}

export async function ledger(q: Q, opts: { partyId?: number; accountId?: number; from: string; to: string }) {
  const key = opts.partyId ? 'j.party_id' : 'j.account_id';
  const id = opts.partyId ?? opts.accountId;
  const baseOpen = opts.partyId
    ? D((await q.query('SELECT opening_balance FROM parties WHERE id=$1', [id]))[0]?.opening_balance ?? 0)
    : D((await q.query('SELECT opening_balance FROM accounts WHERE id=$1', [id]))[0]?.opening_balance ?? 0);
  const before = await q.query<{ s: string }>(`SELECT coalesce(sum(debit-credit),0)::text s FROM journal j WHERE ${key}=$1 AND date < $2`, [id, opts.from]);
  let bal = baseOpen.plus(before[0].s);
  const opening = m(bal);
  const rows = await q.query(`SELECT j.date, j.debit, j.credit, j.reversal, j.narration, v.id AS voucher_id, v.vtype, v.doc_no, v.ref_no, v.pay_mode, v.status, v.narration AS vnarration,
      p.name AS party_name, a.name AS account_name
    FROM journal j JOIN vouchers v ON v.id=j.voucher_id LEFT JOIN parties p ON p.id=v.party_id JOIN accounts a ON a.id=j.account_id
    WHERE ${key}=$1 AND j.date BETWEEN $2 AND $3 ORDER BY j.date, j.id`, [id, opts.from, opts.to]);
  const out = rows.map((r: any) => { bal = bal.plus(D(r.debit).minus(r.credit)); return { ...r, balance: m(bal) }; });
  return { opening, closing: m(bal), totalDebit: m(sum(rows.map((r: any) => r.debit))), totalCredit: m(sum(rows.map((r: any) => r.credit))), rows: out };
}

export async function outstanding(q: Q, opts: { kind: 'customer' | 'supplier'; asOf?: string; partyId?: number }) {
  const asOf = opts.asOf ?? today();
  const vt = opts.kind === 'customer' ? 'sale' : 'purchase';
  const params: unknown[] = [vt, asOf];
  let w = '';
  if (opts.partyId) { params.push(opts.partyId); w = ` AND v.party_id=$3`; }
  const bills = await q.query(`SELECT v.id, v.doc_no, v.ref_no, v.date, v.due_date, v.total, p.id AS party_id, p.name AS party_name, p.phone, p.credit_days,
      (v.total - coalesce((SELECT sum(amount) FROM allocations a WHERE a.to_voucher_id=v.id AND a.active),0))::numeric(14,2)::text AS pending
    FROM vouchers v JOIN parties p ON p.id=v.party_id WHERE v.vtype=$1 AND v.status='posted' AND v.date <= $2 ${w}`, params);
  const open = bills.filter((b: any) => D(b.pending).gt(0)).map((b: any) => {
    const days = Math.floor((Date.parse(asOf) - Date.parse(b.date)) / 864e5);
    const due = b.due_date ?? (b.credit_days ? addDays(b.date, b.credit_days) : null);
    return { ...b, days, due_date: due, overdue: due ? due < asOf : false, bucket: days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+' };
  }).sort((a: any, b: any) => a.date.localeCompare(b.date));
  const balances = await partyBalances(q, opts.kind);
  const sign = opts.kind === 'customer' ? 1 : -1;
  const parties = balances.filter((p: any) => !opts.partyId || p.id === opts.partyId).map((p: any) => {
    const mine = open.filter((b: any) => b.party_id === p.id);
    const billPending = sum(mine.map((b: any) => b.pending));
    const bal = D(p.balance).times(sign);
    const buckets: Record<string, string> = { '0-30': '0.00', '31-60': '0.00', '61-90': '0.00', '90+': '0.00' };
    for (const b of mine) buckets[b.bucket] = m(D(buckets[b.bucket]).plus(b.pending));
    return { ...p, balance: m(bal), billPending: m(billPending), unadjusted: m(billPending.minus(bal)), bills: mine.length, buckets,
      overLimit: p.credit_limit ? bal.gt(p.credit_limit) : false, oldest: mine[0]?.date ?? null };
  }).filter((p: any) => !D(p.balance).isZero() || !D(p.billPending).isZero()).sort((a: any, b: any) => D(b.balance).cmp(a.balance));
  return { asOf, kind: opts.kind, total: m(sum(parties.map((p: any) => p.balance))), parties, bills: open };
}

export async function register(q: Q, opts: { vtypes: string[]; from: string; to: string; partyId?: number; q?: string; status?: string; series?: string }) {
  const params: unknown[] = [opts.vtypes, opts.from, opts.to];
  let w = 'WHERE v.vtype = ANY($1) AND v.date BETWEEN $2 AND $3';
  if (opts.partyId) { params.push(opts.partyId); w += ` AND v.party_id=$${params.length}`; }
  if (opts.status) { params.push(opts.status); w += ` AND v.status=$${params.length}`; }
  if (opts.series) { params.push(opts.series); w += ` AND v.series=$${params.length}`; }
  if (opts.q) { params.push(`%${opts.q}%`); w += ` AND (v.doc_no ILIKE $${params.length} OR v.ref_no ILIKE $${params.length} OR p.name ILIKE $${params.length})`; }
  const rows = await q.query(`SELECT v.id, v.vtype, v.series, v.doc_no, v.date, v.status, v.ref_no, v.sub_total, v.cash_discount, v.sch_discount, v.taxable, v.cgst, v.sgst, v.igst, v.round_off, v.total, v.pay_mode, v.einv_status, v.order_id, v.revision,
      p.id AS party_id, p.name AS party_name, p.gstin,
      (v.total - coalesce((SELECT sum(amount) FROM allocations a WHERE a.to_voucher_id=v.id AND a.active),0))::numeric(14,2)::text AS pending
    FROM vouchers v LEFT JOIN parties p ON p.id=v.party_id ${w} ORDER BY v.date DESC, v.id DESC LIMIT 5000`, params);
  const posted = rows.filter((r: any) => r.status === 'posted');
  const tot = (k: string) => m(sum(posted.map((r: any) => r[k])));
  return { rows, totals: { count: posted.length, taxable: tot('taxable'), cgst: tot('cgst'), sgst: tot('sgst'), igst: tot('igst'), total: tot('total') } };
}

export async function dayBook(q: Q, from: string, to: string) {
  const vouchers = await q.query(`SELECT v.id, v.vtype, v.doc_no, v.date, v.status, v.total, v.pay_mode, v.narration, v.ref_no, p.name AS party_name FROM vouchers v LEFT JOIN parties p ON p.id=v.party_id
    WHERE v.date BETWEEN $1 AND $2 ORDER BY v.date, v.id`, [from, to]);
  const lines = await q.query(`SELECT j.voucher_id, a.name AS account, pa.name AS party, j.debit, j.credit, j.reversal FROM journal j JOIN accounts a ON a.id=j.account_id LEFT JOIN parties pa ON pa.id=j.party_id
    JOIN vouchers v ON v.id=j.voucher_id WHERE v.date BETWEEN $1 AND $2 ORDER BY j.id`, [from, to]);
  const by = new Map<number, any[]>();
  for (const l of lines) { const a = by.get(l.voucher_id) ?? []; a.push(l); by.set(l.voucher_id, a); }
  return vouchers.map((v: any) => ({ ...v, entries: by.get(v.id) ?? [] }));
}

async function stockValueAt(q: Q, date: string, kinds?: string[]) {
  const r = await q.query<{ v: string }>(`SELECT coalesce(sum(s.qty * coalesce(b.purchase_rate,0)),0)::numeric(14,2)::text v FROM stock_moves s JOIN batches b ON b.id=s.batch_id WHERE s.date <= $1 ${kinds ? 'AND s.kind = ANY($2)' : ''}`, kinds ? [date, kinds] : [date]);
  return D(r[0].v);
}

export async function trialBalance(q: Q, asOf: string) {
  const rows = await q.query(`SELECT a.id, a.code, a.name, a.grp, a.sub, (a.opening_balance + coalesce(sum(j.debit - j.credit),0))::numeric(14,2)::text AS bal
    FROM accounts a LEFT JOIN journal j ON j.account_id=a.id AND j.date <= $1 GROUP BY a.id ORDER BY a.grp, a.name`, [asOf]);
  const partyOpen = await q.query<{ dr: string; cr: string }>(`SELECT coalesce(sum(opening_balance) FILTER (WHERE kind<>'supplier'),0)::text dr, coalesce(sum(opening_balance) FILTER (WHERE kind='supplier'),0)::text cr FROM parties`);
  const openingStock = await stockValueAt(q, asOf, ['opening']);
  for (const r of rows as any[]) {
    if (r.code === 'DEBTORS') r.bal = m(D(r.bal).plus(partyOpen[0].dr));
    if (r.code === 'CREDITORS') r.bal = m(D(r.bal).plus(partyOpen[0].cr));
  }
  const totalOpen = sum((await q.query('SELECT opening_balance FROM accounts')).map((r: any) => r.opening_balance)).plus(partyOpen[0].dr).plus(partyOpen[0].cr).plus(openingStock);
  const ob = rows.find((r: any) => r.code === 'OPENING') as any;
  if (ob) ob.bal = m(D(ob.bal).minus(totalOpen));
  const st = rows.find((r: any) => r.code === 'STOCK') as any;
  if (st) st.bal = m(D(st.bal).plus(openingStock)); // opening stock only; closing stock is shown in P&L / balance sheet
  const list = rows.filter((r: any) => !D(r.bal).isZero()).map((r: any) => ({ ...r, debit: D(r.bal).gt(0) ? r.bal : '0.00', credit: D(r.bal).lt(0) ? m(D(r.bal).neg()) : '0.00' }));
  return { asOf, rows: list, totalDebit: m(sum(list.map((r) => r.debit))), totalCredit: m(sum(list.map((r) => r.credit))) };
}

export async function profitAndLoss(q: Q, from: string, to: string) {
  const acc = await q.query(`SELECT a.code, a.name, a.grp, a.sub, coalesce(sum(j.credit - j.debit),0)::numeric(14,2)::text AS net
    FROM accounts a LEFT JOIN journal j ON j.account_id=a.id AND j.date BETWEEN $1 AND $2 WHERE a.grp IN ('income','expense') GROUP BY a.id ORDER BY a.name`, [from, to]);
  const get = (c: string) => D((acc.find((a: any) => a.code === c) as any)?.net ?? 0);
  const sales = get('SALES').plus(get('SALES_RET'));        // returns are debits, so this nets them
  const purchases = get('PURCHASE').plus(get('PURCH_RET')).neg();
  const openingStock = await stockValueAt(q, addDays(from, -1));
  const closingStock = await stockValueAt(q, to);
  const cogs = openingStock.plus(purchases).minus(closingStock);
  const gross = sales.minus(cogs);
  const indirect = acc.filter((a: any) => a.grp === 'expense' && a.sub === 'indirect' && !D(a.net).isZero()).map((a: any) => ({ name: a.name, amount: m(D(a.net).neg()) }));
  const otherIncome = acc.filter((a: any) => a.grp === 'income' && !['SALES', 'SALES_RET'].includes(a.code) && !D(a.net).isZero()).map((a: any) => ({ name: a.name, amount: a.net }));
  const net = gross.minus(sum(indirect.map((x) => x.amount))).plus(sum(otherIncome.map((x) => x.amount)));
  return { from, to, sales: m(sales), purchases: m(purchases), openingStock: m(openingStock), closingStock: m(closingStock), cogs: m(cogs), grossProfit: m(gross),
    grossMarginPct: sales.isZero() ? '0.00' : gross.div(sales).times(100).toFixed(2), indirect, otherIncome, netProfit: m(net), costing: COSTING_NOTE,
    expenseNote: indirect.length ? null : 'No expenses have been recorded for this period, so net profit equals gross profit. Record rent, salary and other costs under Accounts > Expenses for a true net profit.' };
}

export async function balanceSheet(q: Q, asOf: string) {
  const tb = await trialBalance(q, asOf);
  const fy = fyOf(asOf); const [fyStart] = fyRange(fy);
  const pl = await profitAndLoss(q, '1900-01-01', asOf);
  const bal = (code: string) => D((tb.rows.find((r: any) => r.code === code) as any)?.bal ?? 0);
  const closingStock = D(pl.closingStock);
  const assets = [
    { name: 'Cash in Hand', amount: bal('CASH') }, { name: 'Bank', amount: bal('BANK') }, { name: 'Sundry Debtors (receivable)', amount: bal('DEBTORS') },
    { name: 'GST Input Credit', amount: bal('IN_CGST').plus(bal('IN_SGST')).plus(bal('IN_IGST')) }, { name: 'Closing Stock', amount: closingStock },
  ];
  const liabilities = [
    { name: 'Sundry Creditors (payable)', amount: bal('CREDITORS').neg() },
    { name: 'GST Output Payable', amount: bal('OUT_CGST').plus(bal('OUT_SGST')).plus(bal('OUT_IGST')).neg() },
    { name: 'Capital Account', amount: bal('CAPITAL').neg() },
    { name: 'Opening Balances (incl. opening stock)', amount: bal('OPENING').neg().plus(bal('STOCK')) },
    { name: 'Profit & Loss (books to date)', amount: D(pl.netProfit) },
  ];
  const ta = sum(assets.map((a) => a.amount)), tl = sum(liabilities.map((a) => a.amount));
  const f = (xs: { name: string; amount: any }[]) => xs.filter((x) => !D(x.amount).isZero()).map((x) => ({ name: x.name, amount: m(x.amount) }));
  return { asOf, fyStart, assets: f(assets), liabilities: f(liabilities), totalAssets: m(ta), totalLiabilities: m(tl), difference: m(ta.minus(tl)) };
}

export async function productProfit(q: Q, from: string, to: string) {
  return q.query(`SELECT l.product_id, max(l.name) AS name, sum(l.qty)::text AS qty, sum(l.free)::text AS free,
      sum(l.taxable)::numeric(14,2)::text AS sales,
      sum((l.qty + l.free) * l.cost_rate) FILTER (WHERE l.cost_rate IS NOT NULL)::numeric(14,2)::text AS cost,
      (sum(l.taxable) FILTER (WHERE l.cost_rate IS NOT NULL) - sum((l.qty + l.free) * l.cost_rate) FILTER (WHERE l.cost_rate IS NOT NULL))::numeric(14,2)::text AS profit,
      count(*) FILTER (WHERE l.cost_rate IS NULL)::int AS uncosted_lines,
      sum(l.amount - l.taxable)::numeric(14,2)::text AS cash_discount_given
    FROM voucher_lines l JOIN vouchers v ON v.id=l.voucher_id WHERE v.vtype='sale' AND v.status='posted' AND v.date BETWEEN $1 AND $2
    GROUP BY l.product_id ORDER BY sum(l.taxable) DESC`, [from, to]);
}
export async function invoiceProfit(q: Q, from: string, to: string) {
  return q.query(`SELECT v.id, v.doc_no, v.date, p.name AS party_name, v.taxable, v.total,
      sum((l.qty + l.free) * l.cost_rate) FILTER (WHERE l.cost_rate IS NOT NULL)::numeric(14,2)::text AS cost,
      (v.taxable - coalesce(sum((l.qty + l.free) * l.cost_rate) FILTER (WHERE l.cost_rate IS NOT NULL),0))::numeric(14,2)::text AS profit,
      count(*) FILTER (WHERE l.cost_rate IS NULL)::int AS uncosted_lines
    FROM vouchers v JOIN voucher_lines l ON l.voucher_id=v.id LEFT JOIN parties p ON p.id=v.party_id
    WHERE v.vtype='sale' AND v.status='posted' AND v.date BETWEEN $1 AND $2 GROUP BY v.id, p.name ORDER BY v.date DESC, v.id DESC`, [from, to]);
}
export async function partySales(q: Q, from: string, to: string) {
  return q.query(`SELECT p.id, p.name, count(*)::int AS bills, sum(v.taxable)::numeric(14,2)::text AS taxable, sum(v.total)::numeric(14,2)::text AS total, sum(v.cash_discount)::numeric(14,2)::text AS discount
    FROM vouchers v JOIN parties p ON p.id=v.party_id WHERE v.vtype='sale' AND v.status='posted' AND v.date BETWEEN $1 AND $2 GROUP BY p.id ORDER BY sum(v.total) DESC`, [from, to]);
}

export async function movementAnalysis(q: Q, days = 90, asOf = today()) {
  const from = addDays(asOf, -days);
  const rows = await q.query(`WITH sold AS (SELECT l.product_id, sum(l.qty + l.free) q, max(v.date) last FROM voucher_lines l JOIN vouchers v ON v.id=l.voucher_id
      WHERE v.vtype='sale' AND v.status='posted' AND v.date BETWEEN $1 AND $2 GROUP BY l.product_id),
    lastsale AS (SELECT l.product_id, max(v.date) last FROM voucher_lines l JOIN vouchers v ON v.id=l.voucher_id WHERE v.vtype='sale' AND v.status='posted' GROUP BY l.product_id),
    stk AS (SELECT s.product_id, sum(s.qty) q, sum(s.qty * coalesce(b.purchase_rate,0)) val FROM stock_moves s JOIN batches b ON b.id=s.batch_id GROUP BY s.product_id)
    SELECT p.id, p.name, p.packing, coalesce(sold.q,0)::text AS sold_qty, ls.last AS last_sale, coalesce(stk.q,0)::text AS stock, coalesce(stk.val,0)::numeric(14,2)::text AS stock_value
    FROM products p LEFT JOIN sold ON sold.product_id=p.id LEFT JOIN lastsale ls ON ls.product_id=p.id LEFT JOIN stk ON stk.product_id=p.id WHERE p.active`, [from, asOf]);
  const movers = rows.filter((r: any) => D(r.sold_qty).gt(0)).sort((a: any, b: any) => D(b.sold_qty).cmp(a.sold_qty));
  const cut = Math.max(1, Math.ceil(movers.length * 0.2));
  return {
    days, from, asOf,
    rows: rows.map((r: any) => {
      const rank = movers.findIndex((x: any) => x.id === r.id);
      const cls = D(r.sold_qty).gt(0) ? (rank < cut ? 'fast' : rank >= movers.length - cut && movers.length > 2 ? 'slow' : 'normal') : D(r.stock).gt(0) ? 'dead' : 'none';
      const daysCover = D(r.sold_qty).gt(0) ? D(r.stock).div(D(r.sold_qty).div(days)).toFixed(0) : null;
      return { ...r, class: cls, days_of_stock: daysCover };
    }).sort((a: any, b: any) => D(b.sold_qty).cmp(a.sold_qty)),
  };
}

export async function dashboard(q: Q) {
  const t = today(); const [fyStart] = fyRange(fyOf(t)); const monthStart = t.slice(0, 8) + '01';
  const sumOf = async (vt: string, from: string, to: string) => (await q.query<{ s: string; n: number }>(`SELECT coalesce(sum(total),0)::numeric(14,2)::text s, count(*)::int n FROM vouchers WHERE vtype=$1 AND status='posted' AND date BETWEEN $2 AND $3`, [vt, from, to]))[0];
  const [todaySales, todayPurch, monthSales, monthPurch, fySales, fyPurch] = await Promise.all([sumOf('sale', t, t), sumOf('purchase', t, t), sumOf('sale', monthStart, t), sumOf('purchase', monthStart, t), sumOf('sale', fyStart, t), sumOf('purchase', fyStart, t)]);
  const collections = await q.query(`SELECT pay_mode, coalesce(sum(total),0)::numeric(14,2)::text s FROM vouchers WHERE vtype='receipt' AND status='posted' AND date=$1 GROUP BY pay_mode`, [t]);
  const bal = await partyBalances(q);
  const receivable = sum(bal.filter((p: any) => p.kind !== 'supplier' && D(p.balance).gt(0)).map((p: any) => p.balance));
  const payable = sum(bal.filter((p: any) => p.kind !== 'customer' && D(p.balance).lt(0)).map((p: any) => D(p.balance).neg()));
  const overLimit = bal.filter((p: any) => p.credit_limit && D(p.balance).gt(p.credit_limit)).map((p: any) => ({ id: p.id, name: p.name, balance: p.balance, limit: p.credit_limit }));
  const stock = await stockSummary(q);
  const stockValue = sum(stock.map((s: any) => s.value));
  const nearB = await batchList(q, { filter: 'near' });
  const expB = await batchList(q, { filter: 'expired' });
  const mv = await movementAnalysis(q, 30, t);
  const recent = await q.query(`SELECT v.id, v.vtype, v.doc_no, v.date, v.total, v.status, p.name AS party_name FROM vouchers v LEFT JOIN parties p ON p.id=v.party_id WHERE v.vtype IN ('sale','purchase','receipt','payment') ORDER BY v.created_at DESC LIMIT 30`);
  const orders = await q.query(`SELECT o.id, o.number, o.date, o.status, o.updated_at, p.name AS party_name, (SELECT count(*)::int FROM order_lines l WHERE l.order_id=o.id) AS items FROM orders o LEFT JOIN parties p ON p.id=o.party_id WHERE o.status IN ('draft','confirmed') ORDER BY o.updated_at DESC LIMIT 20`);
  const trend = await q.query(`SELECT d::date::text AS day, coalesce((SELECT sum(total) FROM vouchers WHERE vtype='sale' AND status='posted' AND date=d::date),0)::numeric(14,2)::text AS sales,
      coalesce((SELECT sum(total) FROM vouchers WHERE vtype='purchase' AND status='posted' AND date=d::date),0)::numeric(14,2)::text AS purchases
    FROM generate_series($1::date - 29, $1::date, interval '1 day') d ORDER BY d`, [t]);
  const pl = await profitAndLoss(q, monthStart, t);
  const pp = await productProfit(q, monthStart, t);
  return {
    today: t, todaySales, todayPurch, monthSales, monthPurch, fySales, fyPurch,
    collections: Object.fromEntries(collections.map((c: any) => [c.pay_mode, c.s])),
    receivable: m(receivable), payable: m(payable), overLimit,
    stockValue: m(stockValue), uncostedStock: stock.filter((s: any) => s.uncosted_batches > 0).length,
    lowStock: stock.filter((s: any) => s.low || (s.out && D(s.min_stock).gt(0))).map((s: any) => ({ id: s.id, name: s.name, sellable: s.sellable, min: s.min_stock })),
    outOfStock: stock.filter((s: any) => s.out).length, productCount: stock.length,
    nearExpiry: nearB.slice(0, 30), expired: expB.slice(0, 30), nearExpiryCount: nearB.length, expiredCount: expB.length,
    fastMoving: mv.rows.filter((r: any) => r.class === 'fast').slice(0, 8),
    deadStock: mv.rows.filter((r: any) => r.class === 'dead').slice(0, 8),
    recentInvoices: recent.filter((r: any) => r.vtype === 'sale').slice(0, 8), recentPurchases: recent.filter((r: any) => r.vtype === 'purchase').slice(0, 5),
    recentPayments: recent.filter((r: any) => r.vtype === 'receipt' || r.vtype === 'payment').slice(0, 6),
    pendingOrders: orders, trend,
    profit: { month: { sales: pl.sales, grossProfit: pl.grossProfit, margin: pl.grossMarginPct, netProfit: pl.netProfit, expenseNote: pl.expenseNote },
      uncostedLines: pp.reduce((a: number, r: any) => a + r.uncosted_lines, 0), costing: COSTING_NOTE },
  };
}

// ------------------------------------------------------------------ GST
const posLabel = (code: string | null) => (code ? `${code}-${STATES[code] ?? ''}` : '');
const gstDate = (d: string) => { const [y, mo, dd] = d.split('-'); return `${dd}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+mo - 1]}-${y}`; };

export async function gstr1(q: Q, period: string) {
  const from = `${period}-01`; const to = new Date(Date.UTC(+period.slice(0, 4), +period.slice(5, 7), 0)).toISOString().slice(0, 10);
  const lines = await q.query(`SELECT v.id, v.vtype, v.doc_no, v.date, v.total, v.inter_state, v.place_of_supply, p.name AS party_name, p.gstin, l.gst_rate, l.hsn, l.qty, l.free, l.taxable, l.cgst, l.sgst, l.igst, l.name AS item
    FROM vouchers v JOIN voucher_lines l ON l.voucher_id=v.id LEFT JOIN parties p ON p.id=v.party_id
    WHERE v.vtype IN ('sale','sale_return') AND v.status='posted' AND v.date BETWEEN $1 AND $2 ORDER BY v.date, v.id`, [from, to]);
  const key = (...a: unknown[]) => a.join('|');
  const b2b = new Map<string, any>(), b2cs = new Map<string, any>(), b2cl = new Map<string, any>(), cdnr = new Map<string, any>(), cdnur = new Map<string, any>(), hsnB2B = new Map<string, any>(), hsnB2C = new Map<string, any>();
  const add = (map: Map<string, any>, k: string, base: any, l: any) => {
    const e = map.get(k) ?? { ...base, taxable: D(0), cgst: D(0), sgst: D(0), igst: D(0), qty: D(0) };
    e.taxable = e.taxable.plus(l.taxable); e.cgst = e.cgst.plus(l.cgst); e.sgst = e.sgst.plus(l.sgst); e.igst = e.igst.plus(l.igst); e.qty = e.qty.plus(l.qty).plus(l.free);
    map.set(k, e);
  };
  for (const l of lines) {
    const reg = Boolean(l.gstin);
    const sign = l.vtype === 'sale_return' ? -1 : 1;
    const base = { gstin: l.gstin, party: l.party_name, docNo: l.doc_no, date: l.date, value: l.total, pos: posLabel(l.place_of_supply), rate: l.gst_rate };
    if (l.vtype === 'sale') {
      if (reg) add(b2b, key(l.id, l.gst_rate), base, l);
      else if (l.inter_state && D(l.total).gt(100000)) add(b2cl, key(l.id, l.gst_rate), base, l);
      else add(b2cs, key(l.place_of_supply, l.gst_rate), { pos: base.pos, rate: l.gst_rate, type: 'OE' }, l);
    } else {
      add(reg ? cdnr : cdnur, key(l.id, l.gst_rate), { ...base, noteType: 'C' }, l);
    }
    const hl = { ...l, taxable: D(l.taxable).times(sign), cgst: D(l.cgst).times(sign), sgst: D(l.sgst).times(sign), igst: D(l.igst).times(sign), qty: D(l.qty).times(sign), free: D(l.free).times(sign) };
    add(reg ? hsnB2B : hsnB2C, key(l.hsn, l.gst_rate), { hsn: l.hsn, rate: l.gst_rate, uqc: 'NOS-NUMBERS' }, hl);
  }
  const fin = (map: Map<string, any>) => [...map.values()].map((e) => ({ ...e, taxable: m(e.taxable), cgst: m(e.cgst), sgst: m(e.sgst), igst: m(e.igst), qty: e.qty.toString(), total: m(e.taxable.plus(e.cgst).plus(e.sgst).plus(e.igst)) }));
  const docs = await q.query(`SELECT vtype, series, min(doc_no) AS from_no, max(doc_no) AS to_no, count(*)::int AS total, count(*) FILTER (WHERE status='cancelled')::int AS cancelled
    FROM vouchers WHERE vtype IN ('sale','sale_return') AND date BETWEEN $1 AND $2 GROUP BY vtype, series ORDER BY vtype, series`, [from, to]);
  const sections = { b2b: fin(b2b), b2cl: fin(b2cl), b2cs: fin(b2cs), cdnr: fin(cdnr), cdnur: fin(cdnur), hsnB2B: fin(hsnB2B), hsnB2C: fin(hsnB2C), docs };
  const issues: string[] = [];
  for (const r of sections.b2b) if (!/^[0-9]{2}[A-Z0-9]{13}$/.test(r.gstin)) issues.push(`Invalid GSTIN for ${r.party} on ${r.docNo}`);
  for (const r of [...sections.hsnB2B, ...sections.hsnB2C]) if (!r.hsn || !/^\d{4,8}$/.test(r.hsn)) issues.push(`Missing/invalid HSN on items at ${r.rate}% GST`);
  const totals = (xs: any[]) => ({ taxable: m(sum(xs.map((x) => x.taxable))), tax: m(sum(xs.map((x) => D(x.cgst).plus(x.sgst).plus(x.igst)))) });
  return { period, from, to, sections, issues, summary: { b2b: totals(sections.b2b), b2cs: totals(sections.b2cs), b2cl: totals(sections.b2cl), cdnr: totals(sections.cdnr), cdnur: totals(sections.cdnur) } };
}

/** Rows in the column layout of the GST offline utility templates (b2b / b2cs / hsn / docs). */
export function gstr1Csv(r: Awaited<ReturnType<typeof gstr1>>, section: string): string[][] {
  const s = r.sections as any;
  if (section === 'b2b') return [['GSTIN/UIN of Recipient', 'Receiver Name', 'Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Reverse Charge', 'Applicable % of Tax Rate', 'Invoice Type', 'E-Commerce GSTIN', 'Rate', 'Taxable Value', 'Cess Amount'],
    ...s.b2b.map((x: any) => [x.gstin, x.party, x.docNo, gstDate(x.date), x.value, x.pos, 'N', '', 'Regular B2B', '', D(x.rate).toFixed(2), x.taxable, '0'])];
  if (section === 'b2cl') return [['Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
    ...s.b2cl.map((x: any) => [x.docNo, gstDate(x.date), x.value, x.pos, '', D(x.rate).toFixed(2), x.taxable, '0', ''])];
  if (section === 'b2cs') return [['Type', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'], ...s.b2cs.map((x: any) => ['OE', x.pos, '', D(x.rate).toFixed(2), x.taxable, '0', ''])];
  if (section === 'cdnr') return [['GSTIN/UIN of Recipient', 'Receiver Name', 'Note Number', 'Note Date', 'Note Type', 'Place Of Supply', 'Reverse Charge', 'Note Supply Type', 'Note Value', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount'],
    ...s.cdnr.map((x: any) => [x.gstin, x.party, x.docNo, gstDate(x.date), 'C', x.pos, 'N', 'Regular B2B', x.value, '', D(x.rate).toFixed(2), x.taxable, '0'])];
  if (section === 'hsn_b2b' || section === 'hsn_b2c') return [['HSN', 'Description', 'UQC', 'Total Quantity', 'Total Value', 'Rate', 'Taxable Value', 'Integrated Tax Amount', 'Central Tax Amount', 'State/UT Tax Amount', 'Cess Amount'],
    ...(section === 'hsn_b2b' ? s.hsnB2B : s.hsnB2C).map((x: any) => [x.hsn, '', x.uqc, x.qty, x.total, D(x.rate).toFixed(2), x.taxable, x.igst, x.cgst, x.sgst, '0'])];
  if (section === 'docs') return [['Nature of Document', 'Sr. No. From', 'Sr. No. To', 'Total Number', 'Cancelled'],
    ...s.docs.map((x: any) => [x.vtype === 'sale' ? 'Invoices for outward supply' : 'Credit Note', x.from_no, x.to_no, String(x.total), String(x.cancelled)])];
  return [];
}

export async function gstr3b(q: Q, period: string) {
  const from = `${period}-01`; const to = new Date(Date.UTC(+period.slice(0, 4), +period.slice(5, 7), 0)).toISOString().slice(0, 10);
  const agg = async (types: string[]) => (await q.query(`SELECT coalesce(sum(taxable),0)::numeric(14,2)::text taxable, coalesce(sum(cgst),0)::numeric(14,2)::text cgst, coalesce(sum(sgst),0)::numeric(14,2)::text sgst, coalesce(sum(igst),0)::numeric(14,2)::text igst
     FROM vouchers WHERE vtype = ANY($1) AND status='posted' AND date BETWEEN $2 AND $3`, [types, from, to]))[0];
  const [sales, sret, pur, pret, exp] = await Promise.all([agg(['sale']), agg(['sale_return']), agg(['purchase']), agg(['purchase_return']), agg(['expense'])]);
  const net = (a: any, b: any) => ({ taxable: m(D(a.taxable).minus(b.taxable)), cgst: m(D(a.cgst).minus(b.cgst)), sgst: m(D(a.sgst).minus(b.sgst)), igst: m(D(a.igst).minus(b.igst)) });
  const outward = net(sales, sret);
  const itc = { taxable: m(D(pur.taxable).minus(pret.taxable).plus(exp.taxable)), cgst: m(D(pur.cgst).minus(pret.cgst).plus(exp.cgst)), sgst: m(D(pur.sgst).minus(pret.sgst).plus(exp.sgst)), igst: m(D(pur.igst).minus(pret.igst).plus(exp.igst)) };
  // Utilisation order per GST rules: IGST credit first against IGST, then CGST, then SGST; CGST/SGST credit cross-use is not allowed.
  let iI = D(itc.igst), iC = D(itc.cgst), iS = D(itc.sgst);
  let oI = D(outward.igst), oC = D(outward.cgst), oS = D(outward.sgst);
  const use = (credit: ReturnType<typeof D>, liab: ReturnType<typeof D>) => { const u = credit.lt(liab) ? credit : liab; return [credit.minus(u), liab.minus(u)]; };
  [iI, oI] = use(iI, oI); [iI, oC] = use(iI, oC); [iI, oS] = use(iI, oS);
  [iC, oC] = use(iC, oC); [iS, oS] = use(iS, oS);
  return { period, from, to, outward, itc, itcBreakup: { purchases: pur, purchaseReturns: pret, expenses: exp },
    cashPayable: { igst: m(oI.lt(0) ? 0 : oI), cgst: m(oC.lt(0) ? 0 : oC), sgst: m(oS.lt(0) ? 0 : oS) },
    creditCarriedForward: { igst: m(iI), cgst: m(iC), sgst: m(iS) },
    note: 'Prepared from posted vouchers. Compare with GSTR-2B on the GST portal before filing: ITC can only be claimed for invoices your suppliers have reported.' };
}
