import type { Hono } from 'hono';
import type { DB, Q } from '../db/index.ts';
import { actor, body, intParam, range } from '../app.ts';
import { requireRole, signToken, verifyToken } from '../lib/auth.ts';
import { calculateBill } from '../lib/gst.ts';
import { D } from '../lib/money.ts';
import { bad, notFound, today } from '../lib/util.ts';
import { renderInvoicePdf, type InvoiceDoc } from '../pdf/invoice.ts';
import { buildEinvoiceJson, generateIrn } from '../services/einvoice.ts';
import { buildPreview, detectHeader, readTable, sha256 } from '../services/imports.ts';
import { convertOrder, pickBatches, saveOrder } from '../services/orders.ts';
import { allocate, audit, cancelVoucher, createExpense, createJournalVoucher, createMoney, createPurchase, createReturn, createSale, reviseSale } from '../services/posting.ts';
import { register } from '../services/reports.ts';
import { getSetting } from '../services/setup.ts';

const istTime = (ts: string | Date) => new Date(new Date(ts).getTime() + 330 * 60000).toISOString().slice(11, 16);

export async function invoiceDocFor(q: Q, voucherId: number): Promise<InvoiceDoc> {
  const v = (await q.query('SELECT * FROM vouchers WHERE id=$1', [voucherId]))[0];
  if (!v || !['sale', 'sale_return', 'purchase_return'].includes(v.vtype)) throw notFound('Bill');
  const p = (await q.query('SELECT * FROM parties WHERE id=$1', [v.party_id]))[0];
  const lines = await q.query('SELECT * FROM voucher_lines WHERE voucher_id=$1 ORDER BY line_no', [voucherId]);
  const [business, template] = await Promise.all([getSetting<any>(q, 'business'), getSetting<any>(q, 'invoice')]);
  const rateSummary = new Map<string, any>();
  for (const l of lines) {
    const e = rateSummary.get(l.gst_rate) ?? { gstRate: l.gst_rate, taxable: D(0), cgst: D(0), sgst: D(0), igst: D(0) };
    e.taxable = e.taxable.plus(l.taxable); e.cgst = e.cgst.plus(l.cgst); e.sgst = e.sgst.plus(l.sgst); e.igst = e.igst.plus(l.igst); rateSummary.set(l.gst_rate, e);
  }
  return {
    kind: v.vtype, business, template: { ...template, title: v.vtype === 'sale' ? template.title : undefined },
    party: { name: p.name, addressLines: (p.address ?? '').split(/\r?\n/).filter(Boolean), stateCode: p.state_code, phone: p.phone ?? '', dlNo: p.dl_no, gstin: p.gstin },
    docNo: v.doc_no, date: v.date, time: istTime(v.created_at), interState: v.inter_state, remark: v.remark, watermark: v.status === 'cancelled' ? 'CANCELLED' : null,
    lines: lines.map((l: any) => ({ name: l.name, packing: l.packing, oldMrp: l.old_mrp, hsn: l.hsn, batchNo: l.batch_no, expiry: l.expiry, qty: l.qty, free: l.free, mrp: l.mrp, rate: l.rate, discPct: l.disc_pct, gstRate: l.gst_rate, amount: l.amount })),
    totals: { subTotal: v.sub_total, schDiscount: v.sch_discount, cashDiscount: v.cash_discount, cgst: v.cgst, sgst: v.sgst, igst: v.igst, roundOff: v.round_off, total: v.total,
      rateSummary: [...rateSummary.values()].map((e) => ({ gstRate: e.gstRate, taxable: e.taxable.toFixed(2), cgst: e.cgst.toFixed(2), sgst: e.sgst.toFixed(2), igst: e.igst.toFixed(2) })) },
  };
}

async function orderDetail(q: Q, id: string) {
  const o = (await q.query('SELECT o.*, p.name AS party_name, p.phone AS party_phone, v.doc_no AS invoice_no FROM orders o LEFT JOIN parties p ON p.id=o.party_id LEFT JOIN vouchers v ON v.id=o.invoice_id WHERE o.id=$1', [id]))[0];
  if (!o) throw notFound('Order');
  const lines = await q.query(`SELECT l.*, pr.name, pr.packing, pr.gst_rate, pr.mrp, pr.sale_rate, b.batch_no, b.expiry,
      (SELECT coalesce(sum(s.qty),0)::text FROM stock_moves s JOIN batches bb ON bb.id=s.batch_id WHERE s.product_id=l.product_id AND (bb.expiry IS NULL OR bb.expiry >= $2)) AS sellable
    FROM order_lines l JOIN products pr ON pr.id=l.product_id LEFT JOIN batches b ON b.id=l.batch_id WHERE l.order_id=$1 ORDER BY line_no`, [id, today()]);
  const party = o.party_id ? (await q.query('SELECT state_code, gstin, default_cash_disc FROM parties WHERE id=$1', [o.party_id]))[0] : null;
  const biz = await getSetting<any>(q, 'business');
  const inter = Boolean(party && biz.stateCode && party.state_code && party.state_code !== biz.stateCode);
  const calc = lines.length ? calculateBill({ interState: inter, cashDiscPct: party?.default_cash_disc ?? 0, lines: lines.map((l: any) => ({ qty: l.qty, free: l.free, rate: l.rate ?? l.sale_rate ?? 0, discPct: l.disc_pct, gstRate: l.gst_rate })) }) : null;
  return { ...o, lines, estimate: calc };
}

export function txnRoutes(api: Hono, db: DB) {
  const staff = requireRole('owner', 'staff');

  // ---------------- live calculation (UI shows the exact server numbers before saving)
  api.post('/calc', async (c) => {
    const b = await body(c);
    let inter = Boolean(b.interState);
    if (b.partyId) {
      const p = (await db.query('SELECT state_code FROM parties WHERE id=$1', [b.partyId]))[0];
      const biz = await getSetting<any>(db, 'business');
      inter = Boolean(p?.state_code && biz.stateCode && p.state_code !== biz.stateCode);
    }
    return c.json({ ...calculateBill({ interState: inter, cashDiscPct: b.cashDiscPct ?? 0, schDiscount: b.schDiscount ?? 0, lines: (b.lines ?? []).map((l: any) => ({ qty: l.qty || 0, free: l.free || 0, rate: l.rate || 0, discPct: l.discPct || 0, gstRate: l.gstRate || 0 })) }), interState: inter });
  });

  // ---------------- orders (drafts: never touch stock or accounts)
  api.get('/orders', async (c) => {
    const st = c.req.query('status');
    return c.json(await db.query(`SELECT o.id, o.number, o.date, o.status, o.version, o.updated_at, o.source_device, p.name AS party_name, v.doc_no AS invoice_no, o.invoice_id,
        (SELECT count(*)::int FROM order_lines l WHERE l.order_id=o.id) AS items, u.name AS created_by_name
      FROM orders o LEFT JOIN parties p ON p.id=o.party_id LEFT JOIN vouchers v ON v.id=o.invoice_id LEFT JOIN users u ON u.id=o.created_by
      WHERE ($1::text IS NULL OR o.status=$1) ORDER BY o.updated_at DESC LIMIT 500`, [st || null]));
  });
  api.get('/orders/:id', async (c) => c.json(await orderDetail(db, c.req.param('id'))));
  api.put('/orders/:id', staff, async (c) => {
    const b = await body(c);
    const o = await db.tx((q) => saveOrder(q, actor(c), { ...b, id: c.req.param('id') }));
    return c.json(await orderDetail(db, o.id));
  });
  api.post('/orders/:id/cancel', staff, async (c) => {
    const id = c.req.param('id');
    await db.tx(async (q) => {
      const o = (await q.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [id]))[0];
      if (!o) throw notFound('Order');
      if (o.status === 'invoiced') throw bad('This order is already billed. Cancel the bill instead.');
      await q.query("UPDATE orders SET status='cancelled', version=version+1, updated_at=now() WHERE id=$1", [id]);
      await audit(q, actor(c), 'cancel', 'order', id, { number: o.number });
    });
    return c.json({ ok: true });
  });
  api.get('/orders/:id/suggest', async (c) => {
    const o = await orderDetail(db, c.req.param('id'));
    const out: any[] = [];
    for (const l of o.lines) {
      const r = await pickBatches(db, l.product_id, D(l.qty).plus(l.free), today());
      out.push({ lineNo: l.line_no, productId: l.product_id, short: r.short.toString(), splits: r.splits.map((s) => ({ batchId: s.batchId, qty: s.take.toString() })) });
    }
    return c.json(out);
  });
  api.post('/orders/:id/convert', staff, async (c) => {
    const b = await body(c);
    const r = await db.tx((q) => convertOrder(q, actor(c), c.req.param('id'), b));
    return c.json(r);
  });
  api.get('/orders/:id/pdf', async (c) => {
    const o = await orderDetail(db, c.req.param('id'));
    const p = o.party_id ? (await db.query('SELECT * FROM parties WHERE id=$1', [o.party_id]))[0] : null;
    const [business, template] = await Promise.all([getSetting<any>(db, 'business'), getSetting<any>(db, 'invoice')]);
    const est = o.estimate ?? calculateBill({ interState: false, lines: [] });
    const pdf = await renderInvoicePdf({
      kind: 'order', business, template: { ...template, title: 'ORDER', terms: ['This is an order confirmation, not a tax invoice.', 'Prices and stock are confirmed when the bill is made.'], interestTerm: undefined },
      party: { name: p?.name ?? 'Customer not selected', addressLines: (p?.address ?? '').split(/\r?\n/).filter(Boolean), stateCode: p?.state_code, phone: p?.phone ?? '', dlNo: p?.dl_no, gstin: p?.gstin },
      docNo: o.number, date: o.date, time: istTime(o.updated_at), interState: false, remark: o.notes,
      lines: o.lines.map((l: any, i: number) => ({ name: l.name, packing: l.packing, hsn: null, batchNo: l.batch_no, expiry: l.expiry, qty: l.qty, free: l.free, mrp: l.mrp, rate: l.rate ?? l.sale_rate ?? '0', discPct: l.disc_pct, gstRate: l.gst_rate, amount: est.lines[i]?.amount ?? '0' })),
      totals: est,
    });
    return c.body(new Uint8Array(pdf), 200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${o.number}.pdf"` });
  });

  // ---------------- sales
  api.post('/sales', staff, async (c) => { const b = await body(c); return c.json(await db.tx((q) => createSale(q, actor(c), b))); });
  api.put('/sales/:id', requireRole('owner'), async (c) => { const b = await body(c); return c.json(await db.tx((q) => reviseSale(q, actor(c), intParam(c), b, b.reason))); });
  api.post('/returns', staff, async (c) => { const b = await body(c); return c.json(await db.tx((q) => createReturn(q, actor(c), b))); });
  api.post('/purchases', staff, async (c) => { const b = await body(c); return c.json(await db.tx((q) => createPurchase(q, actor(c), b))); });
  api.post('/receipts', staff, async (c) => { const b = await body(c); return c.json(await db.tx((q) => createMoney(q, actor(c), { ...b, kind: 'receipt' }))); });
  api.post('/payments', staff, async (c) => { const b = await body(c); return c.json(await db.tx((q) => createMoney(q, actor(c), { ...b, kind: 'payment' }))); });
  api.post('/expenses', staff, async (c) => { const b = await body(c); return c.json(await db.tx((q) => createExpense(q, actor(c), b))); });
  api.post('/journals', requireRole('owner'), async (c) => { const b = await body(c); return c.json(await db.tx((q) => createJournalVoucher(q, actor(c), b))); });
  api.post('/vouchers/:id/allocate', staff, async (c) => {
    const id = intParam(c); const b = await body(c);
    await db.tx(async (q) => {
      const v = (await q.query('SELECT * FROM vouchers WHERE id=$1 FOR UPDATE', [id]))[0];
      if (!v || !['receipt', 'payment', 'sale_return', 'purchase_return'].includes(v.vtype)) throw bad('Only receipts, payments and notes can be adjusted against bills');
      await allocate(q, id, b.allocations ?? [], v.party_id);
      await audit(q, actor(c), 'allocate', v.vtype, id, b.allocations);
    });
    return c.json({ ok: true });
  });

  api.get('/vouchers', async (c) => {
    const { from, to } = range(c);
    const types = (c.req.query('type') ?? 'sale').split(',');
    return c.json(await register(db, { vtypes: types, from, to, partyId: c.req.query('partyId') ? Number(c.req.query('partyId')) : undefined, q: c.req.query('q') || undefined, status: c.req.query('status') || undefined, series: c.req.query('series') || undefined }));
  });
  api.get('/vouchers/:id', async (c) => {
    const id = intParam(c);
    const v = (await db.query('SELECT v.*, p.name AS party_name, p.phone AS party_phone, p.gstin AS party_gstin, u.name AS created_by_name, cu.name AS cancelled_by_name FROM vouchers v LEFT JOIN parties p ON p.id=v.party_id LEFT JOIN users u ON u.id=v.created_by LEFT JOIN users cu ON cu.id=v.cancelled_by WHERE v.id=$1', [id]))[0];
    if (!v) throw notFound('Voucher');
    const [lines, journal, allocTo, allocFrom, revisions] = await Promise.all([
      db.query('SELECT * FROM voucher_lines WHERE voucher_id=$1 ORDER BY line_no', [id]),
      db.query('SELECT j.*, a.name AS account_name, p.name AS party_name FROM journal j JOIN accounts a ON a.id=j.account_id LEFT JOIN parties p ON p.id=j.party_id WHERE voucher_id=$1 ORDER BY j.id', [id]),
      db.query('SELECT a.amount, a.active, v.id, v.doc_no, v.date, v.vtype FROM allocations a JOIN vouchers v ON v.id=a.from_voucher_id WHERE a.to_voucher_id=$1', [id]),
      db.query('SELECT a.amount, a.active, v.id, v.doc_no, v.date, v.vtype FROM allocations a JOIN vouchers v ON v.id=a.to_voucher_id WHERE a.from_voucher_id=$1', [id]),
      db.query('SELECT r.revision, r.reason, r.at, u.name AS user_name FROM voucher_revisions r LEFT JOIN users u ON u.id=r.user_id WHERE voucher_id=$1 ORDER BY r.id', [id]),
    ]);
    const paid = allocTo.filter((a: any) => a.active).reduce((s: any, a: any) => s.plus(a.amount), D(0));
    return c.json({ ...v, lines, journal, payments: allocTo, adjustedAgainst: allocFrom, revisions, pending: D(v.total).minus(paid).toFixed(2) });
  });
  api.post('/vouchers/:id/cancel', requireRole('owner'), async (c) => { const b = await body(c); return c.json(await db.tx((q) => cancelVoucher(q, actor(c), intParam(c), b.reason))); });
  api.get('/vouchers/:id/pdf', async (c) => {
    const doc = await invoiceDocFor(db, intParam(c));
    const pdf = await renderInvoicePdf(doc);
    const disp = c.req.query('download') ? 'attachment' : 'inline';
    return c.body(new Uint8Array(pdf), 200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `${disp}; filename="${doc.docNo}.pdf"` });
  });

  // ---------------- bill format preview with made-up sample items (Settings > Bill format)
  api.get('/invoice-preview', async (c) => {
    const [business, template] = await Promise.all([getSetting<any>(db, 'business'), getSetting<any>(db, 'invoice')]);
    const sample = Array.from({ length: Number(c.req.query('rows') ?? 3) }, (_, i) => ({ qty: 10 + i * 5, free: i % 2 ? 2 : 0, rate: (60 + i * 7.35).toFixed(2), discPct: 0, gstRate: 5 }));
    const calc = calculateBill({ interState: false, cashDiscPct: 2, lines: sample });
    const pdf = await renderInvoicePdf({ kind: 'sale', business, template, docNo: 'R-000000', date: today(), time: '10:30', interState: false, watermark: 'SAMPLE',
      party: { name: 'SAMPLE MEDICAL STORE', addressLines: ['SHOP 1, SAMPLE MARKET', 'SAMPLE CITY'], stateCode: business.stateCode || '23', phone: '0000000000', dlNo: '00/00/0000', gstin: null },
      lines: sample.map((l, i) => ({ name: `SAMPLE ITEM ${i + 1} TAB`, packing: '1*10', hsn: '30049099', batchNo: `SMP00${i + 1}`, expiry: '2028-06-30', qty: String(l.qty), free: String(l.free), mrp: '100.00', rate: l.rate, discPct: '0', gstRate: '5', amount: calc.lines[i].amount })),
      totals: calc });
    return c.body(new Uint8Array(pdf), 200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="sample-bill.pdf"' });
  });

  // ---------------- share: a signed link to one bill PDF (expires), and a WhatsApp click-to-chat text the user sends themselves
  api.post('/vouchers/:id/share', staff, async (c) => {
    const id = intParam(c);
    const v = (await db.query('SELECT v.*, p.name, p.phone FROM vouchers v LEFT JOIN parties p ON p.id=v.party_id WHERE v.id=$1', [id]))[0];
    if (!v) throw notFound('Bill');
    const base = (process.env.PUBLIC_BASE_URL ?? new URL(c.req.url).origin).replace(/\/$/, '');
    const token = signToken(`v:${id}`, 7 * 86400);
    const link = `${base}/api/public/bill/${token}`;
    const biz = await getSetting<any>(db, 'business');
    const text = `${biz.name || 'PRIDE MEDICARE'}\nBill ${v.doc_no} dated ${v.date.split('-').reverse().join('-')}\nAmount: Rs ${v.total}\nPDF (valid 7 days): ${link}`;
    const phone = String(v.phone ?? '').replace(/\D/g, '').slice(-10);
    await db.query("INSERT INTO outbox(channel,to_party_id,to_address,template,payload,status) VALUES ('whatsapp_link',$1,$2,'bill',$3,'handed_to_user')", [v.party_id, phone || null, JSON.stringify({ voucherId: id, docNo: v.doc_no })]);
    await audit(db, actor(c), 'share_link', v.vtype, id, { docNo: v.doc_no });
    return c.json({ link, text, whatsapp: `https://wa.me/${phone ? '91' + phone : ''}?text=${encodeURIComponent(text)}`,
      note: 'WhatsApp opens with the message ready. You press Send yourself; delivery is not tracked until the WhatsApp Business API is connected.' });
  });
  api.get('/public/bill/:token', async (c) => {
    const payload = verifyToken(c.req.param('token'));
    if (!payload?.startsWith('v:')) return c.text('This link has expired or is not valid. Please ask for a new one.', 410);
    const doc = await invoiceDocFor(db, Number(payload.slice(2)));
    const pdf = await renderInvoicePdf(doc);
    return c.body(new Uint8Array(pdf), 200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${doc.docNo}.pdf"`, 'X-Robots-Tag': 'noindex' });
  });

  // ---------------- e-invoice
  api.get('/einvoice/:id', async (c) => c.json(await buildEinvoiceJson(db, intParam(c))));
  api.post('/einvoice/:id/generate', requireRole('owner'), async (c) => c.json(await db.tx((q) => generateIrn(q, intParam(c)))));
  api.post('/einvoice/:id/record', requireRole('owner'), async (c) => {
    // IRN obtained by the owner on the official IRP portal, recorded here (clearly labelled as entered manually)
    const id = intParam(c); const b = await body(c);
    if (!/^[0-9a-f]{64}$/i.test(String(b.irn ?? ''))) throw bad('IRN must be the 64-character code from the IRP');
    if (!/^\d{10,20}$/.test(String(b.ackNo ?? ''))) throw bad('Enter the acknowledgement number');
    await db.query("UPDATE vouchers SET einv_status='generated', irn=$2, ack_no=$3, ack_date=$4 WHERE id=$1 AND vtype IN ('sale','sale_return')", [id, b.irn.toLowerCase(), b.ackNo, b.ackDate || new Date().toISOString()]);
    await audit(db, actor(c), 'einvoice_recorded_manually', 'sale', id, { irn: b.irn, ackNo: b.ackNo });
    return c.json({ ok: true });
  });

  // ---------------- purchase import: upload -> preview -> (user corrects) -> commit as a normal purchase
  api.post('/imports/purchase', staff, async (c) => {
    const form = await c.req.parseBody();
    const f = form.file as File | undefined;
    if (!f || typeof f === 'string') throw bad('Choose a file');
    const buf = Buffer.from(await f.arrayBuffer());
    const hash = sha256(buf);
    const supplierId = form.supplierId ? Number(form.supplierId) : null;
    const prev = await db.query("SELECT id, status, created_at, voucher_id FROM imports WHERE sha256=$1 AND status='committed'", [hash]);
    const { table, kind, warnings } = await readTable(f.name, buf);
    const detected = detectHeader(table);
    const mapping = form.mapping ? JSON.parse(String(form.mapping)) : detected.mapping;
    const headerRow = form.headerRow !== undefined && form.headerRow !== '' ? Number(form.headerRow) : detected.headerRow;
    const lines = await buildPreview(db, { table, headerRow, mapping, supplierId });
    const refGuess = table.slice(0, 15).flat().map((s) => s.match(/(?:inv(?:oice)?|bill)\s*(?:no\.?|number|#)\s*[:\-]?\s*([A-Z0-9\-/]{3,})/i)?.[1]).find(Boolean) ?? null;
    const imp = (await db.query("INSERT INTO imports(kind,file_name,sha256,status,party_id,ref_no,preview,user_id) VALUES ($1,$2,$3,'preview',$4,$5,$6,$7) RETURNING id", [kind, f.name.slice(0, 200), hash, supplierId, refGuess,
      JSON.stringify({ headerRow, mapping, columns: table[headerRow] ?? [], sample: table }), actor(c).id]))[0];
    return c.json({ importId: imp.id, kind, warnings, headerRow, mapping, columns: table[headerRow] ?? [], refNo: refGuess, lines,
      duplicateFile: prev[0] ? `This exact file was already imported on ${String(prev[0].created_at).slice(0, 10)}` : null, rowsRead: table.length });
  });
  api.post('/imports/:id/remap', staff, async (c) => {
    const id = intParam(c); const b = await body(c);
    const imp = (await db.query("SELECT * FROM imports WHERE id=$1 AND status='preview'", [id]))[0]; if (!imp) throw notFound('Import');
    const lines = await buildPreview(db, { table: imp.preview.sample, headerRow: Number(b.headerRow ?? imp.preview.headerRow), mapping: b.mapping ?? imp.preview.mapping, supplierId: b.supplierId ?? imp.party_id });
    return c.json({ lines });
  });
  api.post('/imports/:id/commit', staff, async (c) => {
    const id = intParam(c); const b = await body(c);
    const imp = (await db.query('SELECT * FROM imports WHERE id=$1', [id]))[0]; if (!imp) throw notFound('Import');
    if (imp.status === 'committed') return c.json({ alreadyCommitted: true, voucherId: imp.voucher_id });
    const lines = (b.lines ?? []).filter((l: any) => !l.skip);
    const unresolved = lines.filter((l: any) => !l.productId);
    if (unresolved.length) throw bad(`${unresolved.length} row(s) are not matched to a product`);
    const v = await db.tx(async (q) => {
      const pv = await createPurchase(q, actor(c), { date: b.date, partyId: b.supplierId, refNo: b.refNo, refDate: b.refDate, importId: id, cashDiscPct: b.cashDiscPct, schDiscount: b.schDiscount, narration: `Imported from ${imp.file_name}`,
        lines: lines.map((l: any) => ({ productId: l.productId, batchNo: l.batchNo, expiry: l.expiry, qty: l.qty, free: l.free, rate: l.rate, discPct: l.discPct, gstRate: l.gstRate, mrp: l.mrp })) });
      if (b.rememberNames) for (const l of lines) if (l.name && l.productId) await q.query('INSERT INTO product_aliases(supplier_id,alias,product_id) VALUES ($1,$2,$3) ON CONFLICT (supplier_id, alias) DO UPDATE SET product_id=$3', [b.supplierId, String(l.name).toUpperCase(), l.productId]);
      return pv;
    });
    if (b.expectedTotal && !D(b.expectedTotal).minus(v.total).abs().lte(1)) {
      await audit(db, actor(c), 'import_total_mismatch', 'purchase', v.id, { expected: b.expectedTotal, posted: v.total });
    }
    return c.json({ voucher: v, totalCheck: b.expectedTotal ? { expected: b.expectedTotal, posted: v.total, matches: D(b.expectedTotal).minus(v.total).abs().lte(1) } : null });
  });
}
