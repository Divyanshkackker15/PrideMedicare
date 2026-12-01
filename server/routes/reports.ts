import type { Hono } from 'hono';
import type { DB } from '../db/index.ts';
import { actor, body, intParam, range } from '../app.ts';
import { requireRole } from '../lib/auth.ts';
import { bad, today } from '../lib/util.ts';
import { tablePdf, toCsv, toXlsx, type TableSpec } from '../pdf/table.ts';
import { audit } from '../services/posting.ts';
import * as R from '../services/reports.ts';
import { getSetting } from '../services/setup.ts';

const period = (p?: string) => { const v = p || today().slice(0, 7); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) throw bad('Period must be YYYY-MM'); return v; };

export function reportRoutes(api: Hono, db: DB) {
  api.get('/dashboard', async (c) => c.json(await R.dashboard(db)));
  api.get('/reports/stock', async (c) => c.json(await R.stockSummary(db, { asOf: c.req.query('asOf') || undefined, q: c.req.query('q') || undefined, categoryId: c.req.query('category') ? Number(c.req.query('category')) : undefined })));
  api.get('/reports/batches', async (c) => c.json(await R.batchList(db, { filter: (c.req.query('filter') as any) || 'instock' })));
  api.get('/reports/movement', async (c) => c.json(await R.movementAnalysis(db, Number(c.req.query('days') ?? 90))));
  api.get('/reports/outstanding', async (c) => c.json(await R.outstanding(db, { kind: c.req.query('kind') === 'supplier' ? 'supplier' : 'customer', asOf: c.req.query('asOf') || undefined, partyId: c.req.query('partyId') ? Number(c.req.query('partyId')) : undefined })));
  api.get('/reports/ledger', async (c) => {
    const { from, to } = range(c);
    const partyId = c.req.query('partyId') ? Number(c.req.query('partyId')) : undefined;
    let accountId = c.req.query('accountId') ? Number(c.req.query('accountId')) : undefined;
    if (c.req.query('account')) accountId = (await db.query('SELECT id FROM accounts WHERE code=$1', [c.req.query('account')]))[0]?.id;
    if (!partyId && !accountId) throw bad('Choose a party or an account');
    return c.json(await R.ledger(db, { partyId, accountId, from, to }));
  });
  api.get('/reports/daybook', async (c) => { const { from, to } = range(c); return c.json(await R.dayBook(db, c.req.query('from') ? from : today(), c.req.query('to') ? to : today())); });
  api.get('/reports/trial-balance', async (c) => c.json(await R.trialBalance(db, c.req.query('asOf') || today())));
  api.get('/reports/pnl', async (c) => { const { from, to } = range(c); return c.json(await R.profitAndLoss(db, from, to)); });
  api.get('/reports/balance-sheet', async (c) => c.json(await R.balanceSheet(db, c.req.query('asOf') || today())));
  api.get('/reports/product-profit', async (c) => { const { from, to } = range(c); return c.json({ rows: await R.productProfit(db, from, to), costing: R.COSTING_NOTE }); });
  api.get('/reports/invoice-profit', async (c) => { const { from, to } = range(c); return c.json({ rows: await R.invoiceProfit(db, from, to), costing: R.COSTING_NOTE }); });
  api.get('/reports/party-sales', async (c) => { const { from, to } = range(c); return c.json(await R.partySales(db, from, to)); });
  api.get('/reports/register', async (c) => {
    const { from, to } = range(c);
    return c.json(await R.register(db, { vtypes: (c.req.query('type') ?? 'sale').split(','), from, to, partyId: c.req.query('partyId') ? Number(c.req.query('partyId')) : undefined, status: c.req.query('status') || undefined, q: c.req.query('q') || undefined }));
  });

  // ---------------- GST
  api.get('/gst/gstr1', async (c) => c.json(await R.gstr1(db, period(c.req.query('period')))));
  api.get('/gst/gstr3b', async (c) => c.json(await R.gstr3b(db, period(c.req.query('period')))));
  api.get('/gst/gstr1-csv/:section', async (c) => {
    const p = period(c.req.query('period'));
    const rows = R.gstr1Csv(await R.gstr1(db, p), c.req.param('section'));
    if (!rows.length) throw bad('Unknown section');
    const csv = '﻿' + rows.map((r) => r.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))).join(',')).join('\r\n');
    return c.body(csv, 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="GSTR1-${p}-${c.req.param('section')}.csv"` });
  });
  api.get('/gst/filings', async (c) => c.json(await db.query('SELECT f.*, u.name AS user_name FROM gst_filings f LEFT JOIN users u ON u.id=f.user_id ORDER BY period DESC, id DESC')));
  api.post('/gst/filings', requireRole('owner'), async (c) => {
    const b = await body(c);
    if (!['GSTR-1', 'GSTR-3B'].includes(b.returnType)) throw bad('Choose the return');
    if (!['prepared', 'exported', 'filed_on_portal'].includes(b.status)) throw bad('Choose a status');
    if (b.status === 'filed_on_portal' && !String(b.arn ?? '').trim()) throw bad('Enter the ARN shown on the GST portal after filing');
    const r = (await db.query('INSERT INTO gst_filings(return_type,period,status,arn,filed_on,summary,note,user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
      [b.returnType, period(b.period), b.status, b.arn || null, b.filedOn || null, JSON.stringify(b.summary ?? null), b.note || null, actor(c).id]))[0];
    await audit(db, actor(c), 'gst_filing_record', 'gst', r.id, { returnType: b.returnType, period: b.period, status: b.status, arn: b.arn });
    return c.json(r);
  });

  // ---------------- accounts
  api.get('/accounts', async (c) => c.json(await db.query('SELECT * FROM accounts WHERE active ORDER BY grp, name')));
  api.post('/accounts', requireRole('owner'), async (c) => {
    const b = await body(c);
    if (!String(b.name ?? '').trim()) throw bad('Name required');
    if (!['asset', 'liability', 'income', 'expense', 'equity'].includes(b.grp)) throw bad('Choose a group');
    const code = `U_${Date.now().toString(36).toUpperCase()}`;
    const r = (await db.query('INSERT INTO accounts(code,name,grp,sub,opening_balance) VALUES ($1,$2,$3,$4,$5) RETURNING *', [code, String(b.name).trim().slice(0, 80), b.grp, b.grp === 'expense' ? 'indirect' : b.sub || 'other', b.openingBalance || 0]))[0];
    await audit(db, actor(c), 'create', 'account', r.id, { name: r.name }); return c.json(r);
  });
  api.patch('/accounts/:id', requireRole('owner'), async (c) => {
    const id = intParam(c); const b = await body(c);
    const a = (await db.query('SELECT * FROM accounts WHERE id=$1', [id]))[0];
    if (!a) throw bad('Unknown account');
    await db.query('UPDATE accounts SET name=coalesce($2,name), opening_balance=coalesce($3,opening_balance) WHERE id=$1', [id, a.system && a.code !== 'BANK' && a.code !== 'CASH' ? null : b.name ?? null, b.openingBalance ?? null]);
    await audit(db, actor(c), 'update', 'account', id, b); return c.json({ ok: true });
  });

  // ---------------- export any on-screen table as PDF / Excel / CSV
  api.post('/export', async (c) => {
    const b = await body<{ format: 'pdf' | 'xlsx' | 'csv'; spec: TableSpec }>(c);
    const spec = b.spec;
    if (!spec?.columns?.length || !Array.isArray(spec.rows)) throw bad('Nothing to export');
    if (spec.rows.length > 100000) throw bad('Too many rows');
    spec.business = (await getSetting<any>(db, 'business')).name || 'PRIDE MEDICARE';
    const safe = spec.title.replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 60) || 'report';
    if (b.format === 'pdf') return c.body(new Uint8Array(await tablePdf(spec)), 200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${safe}.pdf"` });
    if (b.format === 'xlsx') return c.body(new Uint8Array(await toXlsx(spec)), 200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${safe}.xlsx"` });
    return c.body(toCsv(spec), 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${safe}.csv"` });
  });
}
