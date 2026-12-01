/**
 * SYNTHETIC demo data for testing and public demos. Every name, number and address here is made up.
 * Refuses to run on a database that already has products, parties or bills.
 *   npm run seed:demo                       (local embedded database)
 *   DATABASE_URL=... npm run seed:demo      (a separate demo database, never the real one)
 */
import { randomUUID } from 'node:crypto';
import { openDb } from '../db/index.ts';
import { ensureSystemData } from '../services/setup.ts';
import { hashPassword } from '../lib/auth.ts';
import { createMoney, createPurchase, createSale, createExpense } from '../services/posting.ts';
import { saveOrder } from '../services/orders.ts';
import { addDays, today } from '../lib/util.ts';

const db = await openDb();
await ensureSystemData(db);
const n = (await db.query('SELECT (SELECT count(*) FROM products)+(SELECT count(*) FROM parties)+(SELECT count(*) FROM vouchers) n'))[0].n;
if (Number(n) > 0) { console.error('Database is not empty. Demo data is only seeded into an empty database.'); process.exit(1); }

let owner = (await db.query("SELECT id FROM users WHERE role='owner' ORDER BY id LIMIT 1"))[0];
if (!owner) {
  const pw = process.env.DEMO_PASSWORD ?? 'Demo-owner-2026';
  owner = (await db.query("INSERT INTO users(username,name,password_hash,role) VALUES ('demo','Demo Owner',$1,'owner') RETURNING id", [await hashPassword(pw)]))[0];
  console.log(`Created demo owner: username "demo" / password "${pw}"`);
}
const A = { id: owner.id, role: 'owner' as const };
await db.query(`UPDATE settings SET value=$1 WHERE key='business'`, [JSON.stringify({ name: 'PRIDE MEDICARE', legalName: 'DEMO', addressLines: ['DEMO ADDRESS LINE 1,', 'DEMO CITY (M.P.) 000000'], city: 'Demo City', pincode: '', phone: '0000000000', email: 'demo@example.com', gstin: '', stateCode: '23', dlNo: 'DEMO/00/0000', pan: '', jurisdiction: ' DEMO', bank: { name: 'DEMO BANK', account: '000000000000', ifsc: 'DEMO0000000' } })]);

const cats = ['Gynae', 'Ortho', 'Paed', 'Physician / Gastro', 'Others'];
const catIds: number[] = [];
for (const [i, c] of cats.entries()) catIds.push((await db.query('INSERT INTO categories(name,sort) VALUES ($1,$2) RETURNING id', [c, i]))[0].id);

const products = [
  ['DEMOCAL D3 SOFTGEL', '1*10', 'Calcium + Vitamin D3', '30049099', 5, 140, 96, [0, 2]], ['SAMPLEZOLE 40 TAB', '1*10', 'Pantoprazole', '30049099', 5, 120, 82, [3]],
  ['TESTOCEF 200 TAB', '1*10', 'Cefixime', '30042019', 5, 180, 124, [4]], ['DUMMYFER XT TAB', '1*10', 'Ferrous ascorbate + Folic acid', '30049099', 5, 95, 64, [0]],
  ['EXAMPLO SYRUP', '200ML', 'Multivitamin', '30049099', 5, 160, 108, [2]], ['MOCKFLEX P TAB', '1*10', 'Aceclofenac + Paracetamol', '30049099', 5, 85, 58, [1]],
  ['PLACEBOMOX CV 625', '1*6', 'Amoxicillin + Clavulanate', '30042012', 5, 210, 150, [4]], ['TRIALGEST 200 CAP', '1*10', 'Progesterone', '30043910', 5, 290, 199, [0]],
  ['DEMOLYTE ORS', '21GM', 'Oral rehydration salts', '30049099', 5, 22, 15, [2]], ['SAMPLEQ10 SOFTGEL', '1*10', 'Coenzyme Q10', '21069099', 18, 450, 300, [0, 4]],
  ['TESTOBRO SYRUP', '100ML', 'Ambroxol + Guaiphenesin', '30049099', 5, 110, 75, [2, 4]], ['DUMMYCARE GEL', '30GM', 'Diclofenac gel', '30049099', 5, 130, 88, [1]],
] as const;
const pid: number[] = [];
for (const [name, pack, generic, hsn, gst, mrp, rate, c] of products) {
  const p = (await db.query("INSERT INTO products(name,packing,generic,company,hsn,gst_rate,mrp,sale_rate,min_stock,reorder_qty,source) VALUES ($1,$2,$3,'DEMO PHARMA',$4,$5,$6,$7,20,50,'demo') RETURNING id", [name, pack, generic, hsn, gst, mrp, rate]))[0];
  pid.push(p.id); for (const ci of c) await db.query('INSERT INTO product_categories VALUES ($1,$2)', [p.id, catIds[ci]]);
}
const party = async (name: string, kind: string, extra: any = {}) => (await db.query("INSERT INTO parties(name,kind,state_code,phone,address,city,credit_limit,credit_days,default_series,default_cash_disc,source) VALUES ($1,$2,$3,$4,$5,'Demo City',$6,$7,$8,$9,'demo') RETURNING *",
  [name, kind, extra.state ?? '23', extra.phone ?? null, extra.address ?? 'Demo Market', extra.limit ?? null, extra.days ?? 30, extra.series ?? 'R', extra.cd ?? 0]))[0];
const sup1 = await party('DEMO PHARMA LABS', 'supplier', { state: '07' });
const sup2 = await party('SAMPLE DISTRIBUTORS', 'supplier');
const custs = [await party('DEMO MEDICAL STORE', 'customer', { phone: '9000000011', cd: 5 }), await party('SAMPLE CHEMISTS', 'customer', { phone: '9000000012', cd: 4, limit: 25000 }),
  await party('TEST HEALTH PHARMACY', 'customer', { phone: '9000000013' }), await party('EXAMPLE STOCKIST', 'customer', { phone: '9000000014', series: 'S', cd: 0 }), await party('MOCK MEDICOS', 'customer', { phone: '9000000015', cd: 2 })];

const t = today();
await db.tx(async (q) => {
  await createPurchase(q, A, { date: addDays(t, -40), partyId: sup1.id, refNo: 'DEMO-T-101', lines: pid.slice(0, 8).map((p, i) => ({ productId: p, batchNo: `DM${i}A`, expiry: i === 3 ? addDays(t, 45).slice(5, 7) + '/' + addDays(t, 45).slice(2, 4) : `0${(i % 9) + 1}/28`, qty: 200, free: 20, rate: Math.round(Number(products[i][6]) * 0.72) })) });
  await createPurchase(q, A, { date: addDays(t, -25), partyId: sup2.id, refNo: 'SD/2026/88', lines: pid.slice(6).map((p, i) => ({ productId: p, batchNo: `SB${i}X`, expiry: `1${i % 3}/27`, qty: 120, free: 0, rate: Math.round(Number(products[i + 6][6]) * 0.75) })) });
  await createPurchase(q, A, { date: addDays(t, -10), partyId: sup1.id, refNo: 'DEMO-T-145', lines: [{ productId: pid[0], batchNo: 'DM0B', expiry: '06/29', qty: 150, rate: 70 }, { productId: pid[1], batchNo: 'DM1B', expiry: '04/29', qty: 100, rate: 59 }] });
});
const batches = await db.query("SELECT b.id, b.product_id, b.sale_rate FROM batches b ORDER BY b.expiry");
const firstBatch = (p: number) => batches.find((b: any) => b.product_id === p);
for (let d = 28; d >= 0; d--) {
  const bills = (d * 7) % 3 + 1;
  for (let k = 0; k < bills; k++) {
    const c = custs[(d + k) % custs.length];
    const items = [pid[(d + k) % 12], pid[(d + 2 * k + 3) % 12], pid[(d + 5) % 12]].filter((v, i, a) => a.indexOf(v) === i);
    try {
      await db.tx(async (q) => {
        const inv = await createSale(q, A, { date: addDays(t, -d), partyId: c.id, allowOverLimit: true, lines: items.map((p, i) => ({ productId: p, batchId: firstBatch(p)!.id, qty: 3 + ((d + i) % 6), free: i === 0 ? 1 : 0, rate: products[pid.indexOf(p)][6] })) });
        if ((d + k) % 3 === 0) await createMoney(q, A, { kind: 'receipt', date: addDays(t, -d), partyId: c.id, amount: inv.total, mode: k % 2 ? 'upi' : 'cash', allocations: [{ voucherId: inv.id, amount: inv.total }] });
        else if ((d + k) % 3 === 1) await createMoney(q, A, { kind: 'receipt', date: addDays(t, -Math.max(0, d - 3)), partyId: c.id, amount: Math.floor(Number(inv.total) / 2), mode: 'bank', refNo: `UTR${d}${k}DEMO`, allocations: [{ voucherId: inv.id, amount: Math.floor(Number(inv.total) / 2) }] });
      });
    } catch (e: any) { console.log('skip demo bill:', e.message); }
  }
}
await db.tx(async (q) => {
  await createMoney(q, A, { kind: 'payment', date: addDays(t, -5), partyId: sup1.id, amount: 20000, mode: 'bank', refNo: 'DEMO-NEFT-1' });
  const rent = (await q.query("SELECT id FROM accounts WHERE code='EXP_RENT'"))[0].id;
  await createExpense(q, A, { date: addDays(t, -3), accountId: rent, amount: 8000, mode: 'bank', narration: 'Shop rent (demo)' });
});
await db.tx((q) => saveOrder(q, A, { id: randomUUID(), partyId: custs[1].id, lines: [{ productId: pid[0], qty: 10 }, { productId: pid[4], qty: 6 }, { productId: pid[9], qty: 2 }], device: 'iPad', notes: 'Phone order (demo)' }));
await db.tx((q) => saveOrder(q, A, { id: randomUUID(), partyId: custs[2].id, lines: [{ productId: pid[2], qty: 5 }], device: 'iPhone' }));
console.log('Demo data ready:', pid.length, 'products,', custs.length, 'customers.');
await db.close();
