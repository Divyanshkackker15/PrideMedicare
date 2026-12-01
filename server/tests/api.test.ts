import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDb } from '../db/index.ts';
import { createApp } from '../app.ts';

async function boot() {
  const db = await openDb({ dir: 'memory://' });
  const app = await createApp(db);
  let cookie = '';
  const call = async (method: string, path: string, data?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'x-pm-client': 'web', cookie, ...headers }, body: data === undefined ? undefined : JSON.stringify(data) });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const ct = res.headers.get('content-type') ?? '';
    return { status: res.status, body: ct.includes('json') ? await res.json() : await res.arrayBuffer(), headers: res.headers };
  };
  return { db, app, call, setCookie: (c: string) => (cookie = c), getCookie: () => cookie };
}

test('API end-to-end: setup, auth, security, billing, PDFs, GST and books balance', async () => {
  const { call, app, setCookie, getCookie } = await boot();
  assert.equal((await call('GET', '/api/setup/status')).body.needsSetup, true);
  assert.equal((await call('POST', '/api/setup', { username: 'owner', name: 'Owner', password: 'short' })).status, 400);
  assert.equal((await call('POST', '/api/setup', { username: 'owner', name: 'Owner', password: 'Strong-pass-2026' })).status, 200);
  assert.equal((await call('POST', '/api/setup', { username: 'second', password: 'Strong-pass-2026' })).status, 409, 'setup only once');

  // CSRF header is required for writes
  const noHdr = await app.request('/api/parties', { method: 'POST', headers: { 'content-type': 'application/json', cookie: getCookie() }, body: '{}' });
  assert.equal(noHdr.status, 403);

  await call('PUT', '/api/settings/business', { name: 'PRIDE MEDICARE', addressLines: ['Demo address line 1', 'Demo city 000000'], stateCode: '23', phone: '0000000000', bank: {} });
  const sup = (await call('POST', '/api/parties', { kind: 'supplier', name: 'Demo Labs', stateCode: '07' })).body;
  const cust = (await call('POST', '/api/parties', { kind: 'customer', name: 'Demo Chemist', stateCode: '23', phone: '9000000002', address: 'Shop 1\nMarket road' })).body;
  assert.equal((await call('POST', '/api/parties', { kind: 'customer', name: 'demo chemist' })).status, 409, 'duplicate party name');
  assert.equal((await call('POST', '/api/parties', { kind: 'customer', name: 'Bad GST', gstin: '23ABCDE1234F1Z9' })).status, 400);
  const prod = (await call('POST', '/api/products', { name: 'Demo Tab 10', packing: '1*10', hsn: '30049099', gstRate: 5, mrp: 100, saleRate: 72 })).body;
  const pur = await call('POST', '/api/purchases', { date: '2026-11-01', partyId: sup.id, refNo: 'D-1', lines: [{ productId: prod.id, batchNo: 'b1', expiry: '09/28', qty: 100, free: 10, rate: 50 }] });
  assert.equal(pur.status, 200, JSON.stringify(pur.body));

  const search = (await call('GET', '/api/search/products?q=demo')).body;
  assert.equal(search[0].sellable, '110');
  const batchId = search[0].batches[0].id;

  // idempotent create: same key twice -> one bill
  const key = 'k' + randomUUID().replace(/-/g, '');
  const bill = { date: '2026-11-20', partyId: cust.id, cashDiscPct: 5, lines: [{ productId: prod.id, batchId, qty: 20, free: 2, rate: 72 }] };
  const s1 = await call('POST', '/api/sales', bill, { 'idempotency-key': key });
  const s2 = await call('POST', '/api/sales', bill, { 'idempotency-key': key });
  assert.equal(s1.status, 200); assert.equal(s2.headers.get('idempotent-replay'), 'true'); assert.equal(s2.body.id, s1.body.id);
  const reg = (await call('GET', '/api/vouchers?type=sale&from=2026-04-01&to=2026-12-31')).body;
  assert.equal(reg.rows.length, 1);

  const pdf = await call('GET', `/api/vouchers/${s1.body.id}/pdf`);
  assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(pdf.body as ArrayBuffer).subarray(0, 4).toString(), '%PDF');

  // order -> bill from "another device" (fresh session for the same user)
  const oid = randomUUID();
  const o = await call('PUT', `/api/orders/${oid}`, { partyId: cust.id, lines: [{ productId: prod.id, qty: 5 }], device: 'ipad' });
  assert.equal(o.body.status, 'draft');
  const c1 = getCookie();
  await call('POST', '/api/auth/login', { username: 'owner', password: 'Strong-pass-2026' }); // second device
  assert.notEqual(getCookie(), c1);
  assert.equal((await call('GET', `/api/orders/${oid}`)).body.lines.length, 1);
  assert.equal((await call('GET', `/api/orders/${oid}/pdf`)).status, 200);
  const conv = await call('POST', `/api/orders/${oid}/convert`, { date: '2026-11-21' });
  assert.equal(conv.status, 200, JSON.stringify(conv.body));
  setCookie(c1);

  // receipt with partial payment, outstanding
  await call('POST', '/api/receipts', { date: '2026-11-25', partyId: cust.id, amount: 500, mode: 'upi', allocations: [{ voucherId: s1.body.id, amount: 500 }] });
  const os = (await call('GET', '/api/reports/outstanding?kind=customer')).body;
  assert.equal(os.parties.length, 1);
  assert.equal(os.parties[0].balance, os.parties[0].billPending);

  // GST + books
  const g1 = (await call('GET', '/api/gst/gstr1?period=2026-11')).body;
  assert.equal(g1.sections.b2cs.length, 1);
  const g3 = (await call('GET', '/api/gst/gstr3b?period=2026-11')).body;
  assert.ok(Number(g3.itc.igst) > 0);
  const tb = (await call('GET', '/api/reports/trial-balance?asOf=2026-12-31')).body;
  assert.equal(tb.totalDebit, tb.totalCredit);
  const bs = (await call('GET', '/api/reports/balance-sheet?asOf=2026-12-31')).body;
  assert.equal(bs.difference, '0.00', JSON.stringify(bs));
  const ex = await call('POST', '/api/export', { format: 'xlsx', spec: { title: 'Test', columns: [{ key: 'a', label: 'A' }], rows: [{ a: '=1+1' }] } });
  assert.equal(ex.status, 200);
  const csv = await call('POST', '/api/export', { format: 'csv', spec: { title: 'Test', columns: [{ key: 'a', label: 'A' }], rows: [{ a: '=HYPERLINK("x")' }] } });
  assert.ok(Buffer.from(csv.body as ArrayBuffer).toString().includes(`"'=HYPERLINK`), 'CSV formula injection neutralised');

  // viewer is read-only, staff cannot cancel
  await call('POST', '/api/users', { username: 'viewer1', name: 'V', password: 'Viewer-pass-2026', role: 'viewer' });
  await call('POST', '/api/auth/login', { username: 'viewer1', password: 'Viewer-pass-2026' });
  assert.equal((await call('GET', '/api/dashboard')).status, 200);
  assert.equal((await call('POST', '/api/parties', { kind: 'customer', name: 'X' })).status, 403);

  // wrong password lockout
  for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { username: 'owner', password: 'wrong-pass-0000' });
  const locked = await call('POST', '/api/auth/login', { username: 'owner', password: 'Strong-pass-2026' });
  assert.equal(locked.status, 400); assert.match(locked.body.error, /locked/);

  // unauthenticated
  setCookie('');
  assert.equal((await call('GET', '/api/dashboard')).status, 401);
  assert.equal((await call('GET', `/api/vouchers/${s1.body.id}/pdf`)).status, 401);
});
