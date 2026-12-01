/**
 * Private QA tool: rebuilds an original bill from its extracted data with the new renderer,
 * so the two PDFs can be compared page by page. Reads only from the git-ignored _private folder.
 *   npx tsx server/scripts/compare-bill.ts "<file as in normalized.json>" <out.pdf>
 */
import fs from 'node:fs';
import { renderInvoicePdf } from '../pdf/invoice.ts';
import { calculateBill } from '../lib/gst.ts';
import { DEFAULT_SETTINGS } from '../services/setup.ts';
import { parseExpiry } from '../lib/util.ts';

const [file, out] = process.argv.slice(2);
const norm = JSON.parse(fs.readFileSync('_private/working-copy/normalized.json', 'utf8'));
const biz = JSON.parse(fs.readFileSync('_private/business.json', 'utf8'));
const inv = norm.invoices.find((i: any) => i.file === file);
if (!inv) throw new Error('bill not found');
const igst = (inv.gst_line ?? '').startsWith('IGST');
const L = inv.lines.filter((l: any) => l.amount !== null);
const sub = inv.totals['SUB TOTAL'], cd = inv.totals['CASH DISCOUNT'] ?? 0;
const calc = calculateBill({ interState: igst, cashDiscPct: Math.round((cd / sub) * 10000) / 100, schDiscount: inv.totals['SCH. DISCOUNT'] ?? 0,
  lines: L.map((l: any) => ({ qty: l.qty, free: l.free ?? 0, rate: l.rate, discPct: l.disc ?? 0, gstRate: igst ? l.tax1 : (l.tax1 ?? 0) + (l.tax2 ?? 0) })) });
const p = inv.party;
const addr: string[] = p.address ?? [];
const pdf = await renderInvoicePdf({
  kind: inv.type === 'DEBIT NOTE' ? 'purchase_return' : 'sale', business: biz,
  template: { ...(DEFAULT_SETTINGS.invoice as any), interestTerm: (DEFAULT_SETTINGS.invoice as any).interestTerm },
  party: { name: p.name, addressLines: addr, stateCode: p.state, phone: p.phone ?? '', dlNo: p.dl, gstin: p.gstin },
  docNo: inv.no, date: inv.date.split('-').reverse().join('-'), time: '', interState: igst,
  lines: L.map((l: any, i: number) => ({ name: l.name, packing: l.packing, hsn: l.hsn, batchNo: l.batch, expiry: parseExpiry(l.exp), qty: String(l.qty), free: String(l.free ?? 0),
    mrp: String(l.mrp), rate: String(l.rate), discPct: String(l.disc ?? 0), gstRate: String(igst ? l.tax1 : (l.tax1 ?? 0) + (l.tax2 ?? 0)), amount: calc.lines[i].amount })),
  totals: calc,
});
fs.writeFileSync(out, pdf);
console.log('written', out, 'grand total', calc.total, 'original', inv.totals['GRAND TOTAL']);
