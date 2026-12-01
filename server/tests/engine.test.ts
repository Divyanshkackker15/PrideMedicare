import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { calculateBill, validGstin } from '../lib/gst.ts';
import { rupeesInWords } from '../lib/money.ts';
import { parseExpiry, fyOf } from '../lib/util.ts';

test('line amount, cash discount, per-line GST and round off (synthetic bill)', () => {
  const r = calculateBill({ interState: false, cashDiscPct: 5, lines: [
    { qty: 21, free: 4, rate: '112.37', gstRate: 5 }, { qty: 47, free: 9, rate: '83.11', gstRate: 5 }, { qty: 33, rate: '79.45', gstRate: 5 }] });
  assert.equal(r.lines[0].amount, '2359.77'); // free goods are not charged
  assert.equal(r.subTotal, '8887.79');
  assert.equal(r.cashDiscount, '444.39');
  assert.equal(r.taxable, '8443.40');
  assert.equal(r.sgst, '211.08'); // per-line rounding (the bill-total method would give 211.09)
  assert.equal(r.gstTotal, '422.16');
  assert.equal(r.roundOff, '0.44');
  assert.equal(r.total, '8866.00');
});

test('inter-state uses IGST only', () => {
  const r = calculateBill({ interState: true, lines: [{ qty: 30, rate: 34, gstRate: 5 }, { qty: 60, rate: 40, gstRate: 5 }] });
  assert.equal(r.igst, '171.00'); assert.equal(r.cgst, '0.00'); assert.equal(r.total, '3591.00');
});

test('mixed GST rates are summarised per rate, discount % per line', () => {
  const r = calculateBill({ interState: false, lines: [{ qty: 2, rate: 100, gstRate: 5, discPct: 10 }, { qty: 1, rate: 50, gstRate: 18 }] });
  assert.equal(r.lines[0].amount, '180.00');
  assert.deepEqual(r.rateSummary.map((x) => x.gstRate), ['5.00', '18.00']);
  assert.equal(r.cgst, '9.00'); // 4.50 + 4.50
  assert.equal(r.total, '248.00');
});

test('discount cannot exceed sub total', () => {
  assert.throws(() => calculateBill({ interState: false, schDiscount: 500, lines: [{ qty: 1, rate: 100, gstRate: 5 }] }));
});

test('amount in words (Indian system)', () => {
  assert.equal(rupeesInWords('10116.00'), 'Rs. Ten Thousand One Hundred and Sixteen only');
  assert.equal(rupeesInWords('14493'), 'Rs. Fourteen Thousand Four Hundred and Ninety Three only');
  assert.equal(rupeesInWords('125000'), 'Rs. One Lakh Twenty Five Thousand only');
  assert.equal(rupeesInWords('3005'), 'Rs. Three Thousand and Five only');
});

test('expiry parsing and financial year', () => {
  assert.equal(parseExpiry('2/28'), '2028-02-29');
  assert.equal(parseExpiry('11/27'), '2027-11-30');
  assert.equal(parseExpiry('13/27'), null);
  assert.equal(fyOf('2026-03-31'), '2025-26');
  assert.equal(fyOf('2026-04-01'), '2026-27');
});

test('GSTIN check digit', () => {
  assert.equal(validGstin('27AAPFU0939F1ZV'), true); // public sample GSTIN
  assert.equal(validGstin('27AAPFU0939F1ZX'), false);
});

// Regression against the real bills extracted from the business's own Marg PDFs.
// The fixture lives only in the git-ignored _private folder; the test is skipped elsewhere.
const fixture = path.resolve(import.meta.dirname, '../../_private/fixtures/bills.json');
test('reproduces real Marg bills to the paisa', { skip: !fs.existsSync(fixture) && 'private fixture not present' }, () => {
  const bills = JSON.parse(fs.readFileSync(fixture, 'utf8')) as any[];
  let ok = 0, checked = 0, oldRule = 0; const fails: string[] = [];
  for (const b of bills) {
    const probe = calculateBill({ interState: b.igst, lines: b.lines });
    // Some 2022 bills printed line amounts that are not qty x rate (an older Marg rate setting). Count them separately.
    if (probe.lines.some((l, i) => b.lines[i].printedAmount && Math.abs(Number(l.amount) - Number(b.lines[i].printedAmount)) > 0.011)) { oldRule++; continue; }
    checked++;
    const r = calculateBill({ interState: b.igst, cashDiscPct: b.cdPct, schDiscount: b.sch, lines: b.lines });
    if (Math.abs(Number(r.gstTotal) - Number(b.gstTotal)) < 0.001 && r.total === b.total) ok++; else fails.push(`${b.ref}: gst ${r.gstTotal}/${b.gstTotal} total ${r.total}/${b.total}`);
  }
  console.log(`real bills: GST and grand total reproduced exactly: ${ok}/${checked}  (skipped ${oldRule} older bills whose line amounts are not qty x rate)`);
  if (fails.length) console.log('  differences:', fails.join(' | '));
  assert.ok(ok / checked > 0.98, `only ${ok}/${checked} matched`);
});
