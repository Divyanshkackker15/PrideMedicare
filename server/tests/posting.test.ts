import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb, mkParty, mkProduct, stockOf, balanceOf } from './helpers.ts';
import { cancelVoucher, createMoney, createPurchase, createReturn, createSale, reviseSale, adjustStock } from '../services/posting.ts';
import { convertOrder, saveOrder } from '../services/orders.ts';

async function setup() {
  const ctx = await freshDb();
  const { db, owner } = ctx;
  const sup = await mkParty(db, 'Test Pharma Labs', 'supplier', { state_code: '07' });
  const cust = await mkParty(db, 'Test Medical Store', 'customer', { phone: '9000000001' });
  const a = await mkProduct(db, 'TESTOCIN 500 TAB');
  const b = await mkProduct(db, 'DEMOZOLE CAP', '12');
  const c = await mkProduct(db, 'SAMPLE SYRUP', '5', { packing: '100ML' });
  const pur = await db.tx((q) => createPurchase(q, owner, { date: '2026-11-01', partyId: sup.id, refNo: 'T-001', lines: [
    { productId: a.id, batchNo: 'A1', expiry: '06/27', qty: 100, free: 10, rate: '50', mrp: '100' },
    { productId: a.id, batchNo: 'A2', expiry: '03/27', qty: 50, rate: '52', mrp: '100' },
    { productId: b.id, batchNo: 'B1', expiry: '12/27', qty: 40, rate: '30', mrp: '60' },
    { productId: c.id, batchNo: 'C1', expiry: '01/28', qty: 20, rate: '40', mrp: '80' }] }));
  const batches = Object.fromEntries((await db.query('SELECT batch_no, id FROM batches')).map((r: any) => [r.batch_no, r.id]));
  return { ...ctx, sup, cust, a, b, c, pur, batches };
}

test('Test 3+6: purchase adds stock (incl. free), IGST for other state, supplier payable and payment', async () => {
  const { db, owner, sup, a, pur } = await setup();
  assert.equal(await stockOf(db, a.id), '160.000');
  assert.equal(pur.inter_state, true);
  assert.equal(pur.cgst, '0.00');
  assert.ok(Number(pur.igst) > 0);
  assert.equal(await balanceOf(db, sup.id), (-Number(pur.total)).toFixed(2)); // we owe them (credit balance)
  await db.tx((q) => createMoney(q, owner, { kind: 'payment', date: '2026-11-05', partyId: sup.id, amount: '5000', mode: 'bank', allocations: [{ voucherId: pur.id, amount: '5000' }] }));
  assert.equal(await balanceOf(db, sup.id), (-Number(pur.total) + 5000).toFixed(2));
  await assert.rejects(db.tx((q) => createPurchase(q, owner, { partyId: sup.id, refNo: 't-001', lines: [{ productId: a.id, batchNo: 'X', expiry: '1/28', qty: 1, rate: 1 }] })), /already entered/);
});

test('Test 3+5: sale reduces stock, customer ledger, partial payment leaves the right outstanding', async () => {
  const { db, owner, cust, a, batches } = await setup();
  const inv = await db.tx((q) => createSale(q, owner, { date: '2026-11-10', partyId: cust.id, cashDiscPct: 2, lines: [{ productId: a.id, batchId: batches.A2, qty: 10, free: 2, rate: '70' }],
    payment: { amount: '300', mode: 'upi' } }));
  assert.equal(inv.doc_no, 'R-000001');
  assert.equal(inv.inter_state, false);
  assert.equal(inv.cgst, inv.sgst);
  assert.equal(await stockOf(db, a.id), '148.000');
  assert.equal(await balanceOf(db, cust.id), (Number(inv.total) - 300).toFixed(2));
  const tb = (await db.query('SELECT sum(debit)::text d, sum(credit)::text c FROM journal'))[0];
  assert.equal(tb.d, tb.c, 'journal must always balance');
});

test('Test 4: expired batch is refused, FEFO picks earliest expiry, stock shortfall is refused', async () => {
  const { db, owner, cust, a, batches } = await setup();
  await assert.rejects(db.tx((q) => createSale(q, owner, { date: '2027-04-15', partyId: cust.id, lines: [{ productId: a.id, batchId: batches.A2, qty: 1, rate: 70 }] })), /expired/);
  await assert.rejects(db.tx((q) => createSale(q, owner, { date: '2026-11-10', partyId: cust.id, lines: [{ productId: a.id, batchId: batches.A2, qty: 51, rate: 70 }] })), /Not enough stock/);
  const id = randomUUID();
  await db.tx((q) => saveOrder(q, owner, { id, partyId: cust.id, lines: [{ productId: a.id, qty: 60, rate: 70 }] }));
  const { invoice } = await db.tx((q) => convertOrder(q, owner, id, { date: '2026-11-12' }));
  const lines = await db.query('SELECT batch_no, qty FROM voucher_lines WHERE voucher_id=$1 ORDER BY line_no', [invoice.id]);
  assert.deepEqual(lines.map((l: any) => [l.batch_no, l.qty]), [['A2', '50.000'], ['A1', '10.000']]); // A2 expires first
});

test('Test 1+2: order is a draft (no stock/ledger), concurrent edit detected, conversion is idempotent', async () => {
  const { db, owner, staff, cust, a, b, c } = await setup();
  const id = randomUUID();
  const o1 = await db.tx((q) => saveOrder(q, staff, { id, partyId: cust.id, lines: [{ productId: a.id, qty: 5 }, { productId: b.id, qty: 3 }, { productId: c.id, qty: 2 }], device: 'ipad' }));
  assert.equal(o1.status, 'draft');
  assert.equal(await stockOf(db, a.id), '160.000');
  assert.equal(await balanceOf(db, cust.id), '0.00');
  // the same save replayed from the desktop with the current version works; a stale version is refused
  const o2 = await db.tx((q) => saveOrder(q, owner, { id, version: o1.version, partyId: cust.id, lines: [{ productId: a.id, qty: 6 }, { productId: b.id, qty: 3 }, { productId: c.id, qty: 2 }] }));
  await assert.rejects(db.tx((q) => saveOrder(q, staff, { id, version: o1.version, partyId: cust.id, lines: [{ productId: a.id, qty: 1 }] })), /another device/);
  const first = await db.tx((q) => convertOrder(q, owner, id, { date: '2026-11-12' }));
  const again = await db.tx((q) => convertOrder(q, owner, id, { date: '2026-11-12' }));
  assert.equal(again.alreadyInvoiced, true);
  assert.equal(again.invoice.id, first.invoice.id);
  assert.equal((await db.query("SELECT count(*)::int n FROM vouchers WHERE vtype='sale'"))[0].n, 1);
  assert.equal(await stockOf(db, a.id), '154.000');
  assert.ok(o2.version > o1.version);
});

test('cancel reverses stock and ledger; revision keeps number and history; returns', async () => {
  const { db, owner, staff, cust, a, batches } = await setup();
  const inv = await db.tx((q) => createSale(q, owner, { date: '2026-11-10', partyId: cust.id, lines: [{ productId: a.id, batchId: batches.A1, qty: 10, rate: '70' }] }));
  const rev = await db.tx((q) => reviseSale(q, owner, inv.id, { partyId: cust.id, lines: [{ productId: a.id, batchId: batches.A1, qty: 12, rate: '70' }] }, 'customer added 2'));
  assert.equal(rev.doc_no, inv.doc_no);
  assert.equal(await stockOf(db, a.id), '148.000');
  assert.equal((await db.query('SELECT count(*)::int n FROM voucher_revisions'))[0].n, 1);
  await assert.rejects(db.tx((q) => cancelVoucher(q, staff, inv.id, 'x')), /Only the owner/);
  await db.tx((q) => cancelVoucher(q, owner, inv.id, 'wrong party'));
  await db.tx((q) => cancelVoucher(q, owner, inv.id, 'wrong party')); // double click: no double reversal
  assert.equal(await stockOf(db, a.id), '160.000');
  assert.equal(await balanceOf(db, cust.id), '0.00');
  const inv2 = await db.tx((q) => createSale(q, owner, { date: '2026-11-11', partyId: cust.id, lines: [{ productId: a.id, batchId: batches.A1, qty: 10, rate: '70' }] }));
  assert.equal(inv2.doc_no, 'R-000002'); // numbers are never reused
  await db.tx((q) => createReturn(q, owner, { kind: 'sale_return', partyId: cust.id, lines: [{ productId: a.id, batchId: batches.A1, qty: 2, rate: '70' }], againstVoucherId: inv2.id }));
  assert.equal(await stockOf(db, a.id), '152.000');
  await db.tx((q) => adjustStock(q, owner, { batchId: batches.A1, qty: -1, reason: 'breakage' }));
  assert.equal(await stockOf(db, a.id), '151.000');
  const tb = (await db.query('SELECT sum(debit)::text d, sum(credit)::text c FROM journal'))[0];
  assert.equal(tb.d, tb.c);
});

test('credit limit is enforced unless the owner overrides', async () => {
  const { db, owner, a, batches } = await setup();
  const { mkParty } = await import('./helpers.ts');
  const p = await mkParty(db, 'Limited Store', 'customer', { credit_limit: '500' });
  await assert.rejects(db.tx((q) => createSale(q, owner, { partyId: p.id, lines: [{ productId: a.id, batchId: batches.A1, qty: 10, rate: '70' }] })), /credit limit/);
  const ok = await db.tx((q) => createSale(q, owner, { partyId: p.id, allowOverLimit: true, lines: [{ productId: a.id, batchId: batches.A1, qty: 10, rate: '70' }] }));
  assert.ok(ok.id);
});
