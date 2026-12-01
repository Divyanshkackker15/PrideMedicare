import PDFDocument from 'pdfkit';
import path from 'node:path';
import { createRequire } from 'node:module';
import { rupeesInWords, D } from '../lib/money.ts';
import { ddmmyyyy, expShort } from '../lib/util.ts';

/**
 * "marg-a4-v1" layout: a measured reproduction of the business's existing Marg ERP Nano bill.
 * Every coordinate below (PDF points, origin top-left, A4 portrait) was measured from the
 * business's own printed PDFs. Fonts are metric-compatible open fonts:
 *   Arial -> Arimo, Times New Roman -> Tinos, Calibri -> Carlito (same character widths).
 * Marg's own advertisement line printed under its bills is intentionally NOT reproduced.
 */
const require = (() => { try { return createRequire(import.meta.url); } catch { return createRequire(process.cwd() + '/'); } })();
const resFont = (file: string) => (process.env.PM_RESOURCE_DIR ? path.join(process.env.PM_RESOURCE_DIR, 'fonts', file) : null);
const fsrc = (pkg: string, file: string) => resFont(file) ?? path.join(path.dirname(require.resolve(`@fontsource/${pkg}/package.json`)), 'files', file);
const FONTS = {
  arial: fsrc('arimo', 'arimo-latin-400-normal.woff'), arialB: fsrc('arimo', 'arimo-latin-700-normal.woff'), arialI: fsrc('arimo', 'arimo-latin-400-italic.woff'),
  times: fsrc('tinos', 'tinos-latin-400-normal.woff'), timesB: fsrc('tinos', 'tinos-latin-700-normal.woff'),
  calibri: fsrc('carlito', 'carlito-latin-400-normal.woff'), calibriB: fsrc('carlito', 'carlito-latin-700-normal.woff'),
};

export interface InvoiceDoc {
  kind: 'sale' | 'sale_return' | 'purchase_return' | 'order';
  business: { name: string; addressLines: string[]; phone?: string; email?: string; gstin?: string; dlNo?: string; bank?: { name?: string; account?: string; ifsc?: string }; jurisdiction?: string };
  template: { title?: string; terms: string[]; showInterestTerm?: boolean; interestTerm?: string; rowsPerPage?: number; footerNote?: string; accent?: string; headerFill?: string; showOldMrp?: boolean; showTime?: boolean };
  party: { name: string; addressLines: string[]; stateCode?: string | null; phone?: string | null; dlNo?: string | null; gstin?: string | null };
  docNo: string; date: string; time?: string | null; interState: boolean; remark?: string | null; watermark?: string | null;
  lines: { name: string; packing?: string | null; oldMrp?: string | null; hsn?: string | null; batchNo?: string | null; expiry?: string | null; qty: string; free: string; mrp?: string | null; rate: string; discPct: string; gstRate: string; amount: string }[];
  totals: { subTotal: string; schDiscount: string; cashDiscount: string; cgst: string; sgst: string; igst: string; roundOff: string; total: string;
    rateSummary: { gstRate: string; taxable: string; cgst: string; sgst: string; igst: string }[] };
}

const trimNum = (s: string) => { const n = D(s); return n.isInteger() ? n.toFixed(0) : n.toFixed(2).replace(/0$/, ''); };
const qtyStr = (s: string) => { const n = D(s); return n.isInteger() ? n.toFixed(0) : n.toFixed(2); };
const hex = (h?: string, d = '#120573') => (h && /^#[0-9a-f]{6}$/i.test(h) ? h : d);

export function renderInvoicePdf(inv: InvoiceDoc): Promise<Buffer> {
  const doc = new PDFDocument({ size: [594.8, 841.5], margin: 0, autoFirstPage: false, info: { Title: `${inv.template.title ?? 'GST INVOICE'} ${inv.docNo}`, Author: inv.business.name, Creator: 'PRIDE MEDICARE' } });
  for (const [k, v] of Object.entries(FONTS)) doc.registerFont(k, v);
  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(chunks))));

  const BLUE = hex(inv.template.accent), FILL = hex(inv.template.headerFill, '#C2FAFC'), BLACK = '#000000', LW = 0.72;
  const t = (s: string, x: number, y: number, font: keyof typeof FONTS, size: number, color = BLACK, opts: { right?: number; maxW?: number; narrow?: number; center?: [number, number] } = {}) => {
    if (!s) return;
    doc.font(font).fontSize(size).fillColor(color);
    let str = s;
    if (opts.maxW) while (str.length > 1 && doc.widthOfString(str) > opts.maxW) str = str.slice(0, -1);
    const w = doc.widthOfString(str) * (opts.narrow ?? 1);
    let xx = x;
    if (opts.right !== undefined) xx = opts.right - w;
    if (opts.center) xx = (opts.center[0] + opts.center[1]) / 2 - w / 2;
    if (opts.narrow) { doc.save(); doc.translate(xx, y).scale(opts.narrow, 1); doc.text(str, 0, 0, { lineBreak: false }); doc.restore(); }
    else doc.text(str, xx, y, { lineBreak: false });
  };
  const line = (x1: number, y1: number, x2: number, y2: number, w = LW) => doc.moveTo(x1, y1).lineTo(x2, y2).lineWidth(w).strokeColor(BLACK).stroke();

  const rows = Math.max(1, inv.template.rowsPerPage ?? 15);
  const pages: (typeof inv.lines)[] = [];
  // page 1 holds `rows` items; later pages lose one row to "TOTAL B/F" (as on the original bills)
  pages.push(inv.lines.slice(0, rows));
  for (let i = rows, step = Math.max(1, rows - 1); i < inv.lines.length; i += step) pages.push(inv.lines.slice(i, i + step));
  const snOffset = (pi: number) => (pi === 0 ? 0 : rows + (pi - 1) * Math.max(1, rows - 1));
  const title = inv.template.title ?? (inv.kind === 'sale_return' ? 'CREDIT NOTE' : inv.kind === 'purchase_return' ? 'DEBIT NOTE' : inv.kind === 'order' ? 'ORDER' : 'GST INVOICE');
  const noLabel = inv.kind === 'purchase_return' ? 'P.Return No.' : inv.kind === 'sale_return' ? 'Return No.' : inv.kind === 'order' ? 'Order No.' : 'Invoice No.';
  const bizName = inv.business.name || 'PRIDE MEDICARE';
  let carried = D(0);

  pages.forEach((pageLines, pi) => {
    const last = pi === pages.length - 1;
    doc.addPage({ size: [594.8, 841.5], margin: 0 });
    if (pages.length > 1 && pi > 0) t(`Page No...${pi + 1}`, 512.0, 10.1, 'timesB', 10);

    // ---- frame and header boxes
    doc.rect(19.1, 26.6, 560.1, 382.4).lineWidth(LW).strokeColor(BLACK).stroke();
    doc.rect(19.1, 90.4, 560.1, 29.8).stroke();
    line(229.1, 90.0, 229.1, 120.0); line(382.9, 90.0, 382.9, 120.0);
    doc.rect(19.1, 120.4, 560.1, 14.8).fillColor(FILL).fill();
    doc.rect(19.1, 120.4, 560.1, 14.8).lineWidth(LW).strokeColor(BLACK).stroke();
    for (const x of [34.1, 187.9, 225.4, 261.4, 307.9, 332.6, 366.4, 390.4, 467.6, 491.6, 514.1, 536.6]) line(x, 120.0, x, 296.2);
    line(429.4, 120.0, 429.4, 408.8);
    line(18.8, 296.2, 579.0, 296.2); line(18.8, 311.2, 429.0, 311.2); line(18.8, 397.5, 429.0, 397.5);

    // ---- seller
    t(bizName, 24.5, 24.8, 'arialB', 15, BLUE);
    const [a1, a2] = inv.business.addressLines ?? [];
    t(a1 ?? '', 24.5, 42.6, 'timesB', 8, BLUE); t(a2 ?? '', 24.5, 52.4, 'timesB', 8, BLUE);
    if (inv.business.phone) t(`Phone : ${inv.business.phone}`, 24.5, 62.0, 'timesB', 9, BLUE);
    if (inv.business.email) t(`E-Mail : ${inv.business.email}`, 24.5, 73.2, 'timesB', 9, BLUE);
    if (inv.business.gstin) t(`GSTIN : ${inv.business.gstin}`, 24.5, 96.7, 'arialB', 8);
    if (inv.business.dlNo) t(`D.L.No. : ${inv.business.dlNo}`, 24.5, 105.7, 'arialB', 8);

    // ---- buyer
    t(`M/s ${inv.party.name}`, 320.8, 25.9, 'timesB', 10, BLACK, { maxW: 255 });
    const pl = [...(inv.party.addressLines ?? []).slice(0, 2)];
    if (inv.party.stateCode) { if (pl.length) pl[pl.length - 1] += ` State : ${inv.party.stateCode}`; else pl.push(`State : ${inv.party.stateCode}`); }
    if (inv.party.phone !== undefined) pl.push(`Ph.No.: ${inv.party.phone ?? ''}`);
    if (inv.party.dlNo) pl.push(`D.L.No. : ${inv.party.dlNo}`);
    if (inv.party.gstin) pl.push(inv.party.gstin);
    const slots = [35.7, 46.2, 55.2, 64.2, 74.0, 81.5];
    pl.slice(0, slots.length).forEach((s, i) => t(s, 320.8, slots[i], 'timesB', 9, BLACK, { maxW: 255 }));

    // ---- title and number box
    t(title, 0, 97.5, 'arialB', 15, BLUE, { center: [229.1, 382.9] });
    t(noLabel, 395.8, 89.1, 'arial', 9); t(':', 448.2, 89.1, 'arial', 9); t(inv.docNo, 452.0, 89.2, 'arialB', 8);
    t('Date', 500.8, 89.2, 'arialB', 8); t(' :', 518.1, 89.2, 'arial', 8); t(` ${ddmmyyyy(inv.date)}`, 521.7, 89.2, 'arialB', 8);
    if (inv.template.showTime !== false) { t('Time', 395.8, 98.1, 'times', 8); t(':', 448.2, 98.1, 'times', 8); t(inv.time ?? '', 455.8, 98.1, 'times', 8); }
    t(':', 448.2, 107.9, 'times', 8);

    // ---- column titles (measured positions)
    // The original uses Verdana Bold 7pt (wider than Arial); each title is stretched to its measured width.
    const H = (s: string, x0: number, x1: number) => {
      doc.font('arialB').fontSize(7);
      const nat = doc.widthOfString(s);
      t(s, x0, 122.6, 'arialB', 7, BLACK, { narrow: (x1 - x0) / nat });
    };
    H('SN.', 22.2, 35.7); H('PRODUCT NAME', 59.6, 122.7); H(inv.template.showOldMrp ? 'OLD-MRP' : 'PACKING', 189.7, 226.2); H('HSN', 235.7, 252.5);
    H('BATCH  NO.', 264.5, 310.1); H('EXP.', 312.5, 330.3); H('QTY', 349.4, 365.3); H('FREE', 370.1, 389.7); H('MRP', 411.2, 428.5); H('RATE', 445.2, 465.7);
    H('DISC.', 470.5, 491.0);
    if (inv.interState) { H('IGST', 491.6, 512.0); H('AMOUNT', 540.0, 574.0); } else { H('SGST', 491.9, 513.1); H('CGST', 515.5, 535.9); }

    // ---- item rows
    let y0 = 137.9;
    if (pi > 0) { t('TOTAL B/F', 422.0, y0, 'arialB', 9); t(carried.toFixed(2), 0, y0, 'arialB', 9, BLACK, { right: 572.1 }); y0 += 10.5; }
    pageLines.forEach((l, i) => {
      const y = y0 + i * 10.5, sn = snOffset(pi) + i + 1;
      t(`${sn}.`, 24.5, y, 'timesB', 8);
      t(l.name, 38.0, y + 0.4, 'calibriB', 9, BLACK, { maxW: 148 });
      t((inv.template.showOldMrp ? l.oldMrp : l.packing) ?? '', 193.2, y + 0.4, 'calibriB', 8, BLACK, { maxW: 31 });
      t(l.hsn ?? '', 228.5, y + 0.2, 'arialB', 7, BLACK, { maxW: 32 });
      t(l.batchNo ?? '', 265.2, y + 0.4, 'calibriB', 8, BLACK, { maxW: 47 });
      t(expShort(l.expiry), 0, y + 0.4, 'calibriB', 8, BLACK, { right: 330.7 });
      t(qtyStr(l.qty), 0, y + 0.4, 'calibriB', 8, BLACK, { right: 355.7 });
      t(D(l.free).toFixed(2), 0, y + 0.5, 'calibriB', 7, BLACK, { right: 385.5 });
      t(l.mrp ? D(l.mrp).toFixed(2) : '', 0, y + 0.4, 'calibriB', 8, BLACK, { right: 423.4 });
      t(D(l.rate).toFixed(2), 0, y + 0.4, 'calibriB', 8, BLACK, { right: 460.1 });
      t(D(l.discPct).toFixed(2), 470.8, y + 0.4, 'calibriB', 8);
      const g = D(l.gstRate);
      if (inv.interState) { t(g.toFixed(2), 493.1, y + 0.4, 'calibriB', 8); t('0.00', 515.6, y + 0.4, 'calibriB', 8); }
      else { t(g.div(2).toFixed(2), 493.1, y + 0.4, 'calibriB', 8); t(g.div(2).toFixed(2), 515.6, y + 0.4, 'calibriB', 8); }
      t(D(l.amount).toFixed(2), 0, y + 0.4, 'calibriB', 9, BLACK, { right: 572.1 });
      carried = carried.plus(l.amount);
    });

    // ---- footer: continuation page vs last page (both measured from the originals)
    t('Terms & Conditions', 24.5, 314.1, 'arialB', 9, BLUE); line(24.8, 324.2, 115.6, 324.2, 0.52);
    const juris = (s: string) => s.replace('{jurisdiction}', inv.business.jurisdiction || '');
    if (!last) {
      t('TOTAL C/F', 437.0, 305.8, 'arial', 10); t(carried.toFixed(2), 0, 305.8, 'arial', 10, BLACK, { right: 571.2 });
      const terms = [...inv.template.terms, ...(inv.template.interestTerm ? [inv.template.interestTerm] : [])];
      terms.slice(0, 4).forEach((s, i) => t(`${i + 1}. ${juris(s)}`, 24.5, 325.5 + i * 11.25, 'arial', 9, BLUE, { narrow: 0.82, maxW: 470 }));
      t(`Remark : ${inv.remark ?? ''}`, 24.5, 374.1, 'arial', 9, BLUE, { maxW: 280 });
      t(`For ${bizName}`, 307.8, 347.8, 'arial', 10, BLUE); t('Authorised Signatory', 329.5, 385.4, 'arial', 9, BLUE);
      return;
    }
    const gstLine = inv.totals.rateSummary.filter((r) => D(r.taxable).gt(0) || D(r.gstRate).gt(0)).map((r) => inv.interState
      ? `IGST ${trimNum(r.taxable)}*${trimNum(r.gstRate)}%=${trimNum(r.igst)}IGST,`
      : `GST ${trimNum(r.taxable)}*${trimNum(D(r.gstRate).div(2).toString())}+${trimNum(D(r.gstRate).div(2).toString())}%=${trimNum(r.sgst)}SGST+${trimNum(r.cgst)}CGST,`).join(' ');
    t(gstLine, 24.5, 297.0, 'arial', 8, BLACK, { maxW: 400 });
    const TL = (label: string, val: string, i: number) => { t(label, 444.5, 296.9 + i * 10.5, 'arialB', 9); t(D(val).toFixed(2), 0, 296.9 + i * 10.5, 'arialB', 9, BLACK, { right: 566.0 }); };
    TL('SUB TOTAL', inv.totals.subTotal, 0); TL('SCH. DISCOUNT', inv.totals.schDiscount, 1); TL('CASH DISCOUNT', inv.totals.cashDiscount, 2);
    if (inv.interState) { TL('IGST', inv.totals.igst, 3); TL('CGST', '0', 4); } else { TL('SGST', inv.totals.sgst, 3); TL('CGST', inv.totals.cgst, 4); }
    TL('GST Total', D(inv.totals.cgst).plus(inv.totals.sgst).plus(inv.totals.igst).toFixed(2), 5); TL('ROUND OFF', inv.totals.roundOff, 6);
    inv.template.terms.slice(0, 3).forEach((s, i) => t(`${i + 1}. ${juris(s)}`, 24.5, [325.4, 336.6, 344.1][i], 'arial', 9, BLUE, { maxW: 400 }));
    if (inv.template.showInterestTerm && inv.template.interestTerm) t(`4. ${inv.template.interestTerm}`, 24.5, 352.6, 'arial', 9, BLUE, { maxW: 280 });
    t(`For ${bizName}`, 307.8, 347.8, 'arial', 10, BLUE);
    const bank = inv.business.bank;
    if (bank?.name) t(`Bank Details:${bank.name}`, 24.5, 363.0, 'arialB', 8, BLUE);
    if (bank?.account) t(`Account no  :${bank.account}`, 24.5, 370.5, 'arialB', 8, BLUE);
    if (bank?.ifsc) t(`IFSC Code   :${bank.ifsc}`, 24.5, 378.0, 'arialB', 8, BLUE);
    t('Authorised Signatory', 329.5, 385.4, 'arial', 9, BLUE);
    t(rupeesInWords(inv.totals.total), 24.5, 396.6, 'arial', 9, BLUE, { maxW: 400 });
    t('GRAND TOTAL', 437.0, 385.2, 'arialB', 10, BLUE); t(D(inv.totals.total).toFixed(2), 0, 385.2, 'arialB', 10, BLUE, { right: 569.0 });
    if (inv.template.footerNote) t(inv.template.footerNote, 0, 411.8, 'arialI', 7, BLACK, { center: [19.1, 579.2] });
    if (inv.watermark) { doc.save(); doc.rotate(-20, { origin: [300, 220] }); t(inv.watermark, 0, 200, 'arialB', 40, '#d33', { center: [19, 579] }); doc.restore(); }
  });
  doc.end();
  return done;
}
