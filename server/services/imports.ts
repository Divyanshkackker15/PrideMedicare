import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import type { Q } from '../db/index.ts';
import { D, m } from '../lib/money.ts';
import { bad, parseExpiry } from '../lib/util.ts';

/**
 * Purchase import: file -> table -> column mapping -> product matching -> validated preview.
 * Nothing is posted here. The user reviews/corrects the preview and then commits it as a normal purchase
 * (which re-validates everything and refuses duplicate supplier bill numbers).
 */
export type Table = string[][];

export async function readTable(name: string, buf: Buffer): Promise<{ table: Table; kind: string; warnings: string[] }> {
  const lower = name.toLowerCase();
  const warnings: string[] = [];
  if (lower.endsWith('.csv') || lower.endsWith('.txt') || lower.endsWith('.tsv')) {
    const res = Papa.parse<string[]>(buf.toString('utf8').replace(/^﻿/, ''), { skipEmptyLines: true });
    if (res.errors.length) warnings.push(...res.errors.slice(0, 5).map((e) => `Row ${e.row}: ${e.message}`));
    return { table: res.data.map((r) => r.map((c) => String(c ?? '').trim())), kind: 'csv', warnings };
  }
  if (lower.endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as any);
    const ws = wb.worksheets.find((w) => w.actualRowCount > 1) ?? wb.worksheets[0];
    if (!ws) throw bad('The workbook has no sheets');
    const table: Table = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals = (row.values as any[]).slice(1).map((v) => {
        if (v === null || v === undefined) return '';
        if (v instanceof Date) return v.toISOString().slice(0, 10);
        if (typeof v === 'object') return String(v.result ?? v.text ?? (v.richText ? v.richText.map((t: any) => t.text).join('') : ''));
        return String(v);
      });
      table.push(vals.map((s) => s.trim()));
    });
    if (wb.worksheets.length > 1) warnings.push(`Workbook has ${wb.worksheets.length} sheets; using "${ws.name}"`);
    return { table, kind: 'xlsx', warnings };
  }
  if (lower.endsWith('.xls')) throw bad('Old .xls files cannot be read safely. Open the file in Excel and "Save As" .xlsx or .csv, then upload again.');
  if (lower.endsWith('.pdf')) return { table: await pdfTable(buf), kind: 'pdf', warnings: ['PDF tables are read from text positions. Check every row carefully in the preview.'] };
  throw bad('Upload an Excel (.xlsx), CSV or PDF file');
}

async function pdfTable(buf: Buffer): Promise<Table> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false } as any).promise;
  const rows: Table = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const items = (tc.items as any[]).filter((i) => i.str?.trim()).map((i) => ({ s: i.str.trim(), x: i.transform[4], y: Math.round(i.transform[5]) }));
    const byY = new Map<number, typeof items>();
    for (const it of items) { const k = [...byY.keys()].find((y) => Math.abs(y - it.y) <= 2) ?? it.y; byY.set(k, [...(byY.get(k) ?? []), it]); }
    for (const y of [...byY.keys()].sort((a, b) => b - a)) rows.push(byY.get(y)!.sort((a, b) => a.x - b.x).map((i) => i.s));
  }
  return rows;
}

const FIELD_HINTS: Record<string, RegExp> = {
  name: /^(item|product|description|particulars|name of (the )?(item|product)|product name|item name|medicine)/i,
  packing: /^(pack|packing|pack size|unit)/i,
  hsn: /hsn/i,
  batch: /batch/i,
  expiry: /^(exp|expiry)/i,
  qty: /^(qty|quantity|billed qty|sale qty)$/i,
  free: /^(free|fr\.?|bonus|sch qty|scheme qty|free qty)/i,
  mrp: /^m\.?r\.?p/i,
  rate: /^(rate|pur(chase)? rate|ptr|pts|price)/i,
  disc: /^(disc|discount|dis%|disc ?%)/i,
  gst: /^(gst|gst ?%|tax ?%|igst ?%|rate ?%)$/i,
  amount: /^(amount|amt|value|net amount|total)$/i,
};
export type Mapping = Partial<Record<keyof typeof FIELD_HINTS, number>>;

export function detectHeader(table: Table): { headerRow: number; mapping: Mapping } {
  let best = { headerRow: 0, mapping: {} as Mapping, score: -1 };
  for (let r = 0; r < Math.min(table.length, 40); r++) {
    const mapping: Mapping = {};
    table[r].forEach((cell, c) => {
      for (const [f, re] of Object.entries(FIELD_HINTS)) if (re.test(cell.trim()) && (mapping as any)[f] === undefined) { (mapping as any)[f] = c; break; }
    });
    const score = Object.keys(mapping).length + (mapping.name !== undefined ? 2 : 0) + (mapping.qty !== undefined ? 2 : 0);
    if (score > best.score) best = { headerRow: r, mapping, score };
  }
  return { headerRow: best.headerRow, mapping: best.mapping };
}

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
function similarity(a: string, b: string) {
  const A = new Set(norm(a).split(' ')), B = new Set(norm(b).split(' '));
  const inter = [...A].filter((x) => B.has(x)).length;
  return inter / Math.max(1, Math.max(A.size, B.size));
}

export async function buildPreview(q: Q, input: { table: Table; headerRow: number; mapping: Mapping; supplierId: number | null }) {
  const products = await q.query('SELECT id, name, packing, gst_rate, hsn, mrp FROM products WHERE active');
  const aliases = await q.query('SELECT alias, product_id FROM product_aliases WHERE supplier_id IS NOT DISTINCT FROM $1 OR supplier_id IS NULL', [input.supplierId]);
  const aliasMap = new Map(aliases.map((a: any) => [norm(a.alias), a.product_id]));
  const mp = input.mapping;
  const cell = (row: string[], f: keyof Mapping) => (mp[f] === undefined ? '' : (row[mp[f]!] ?? '').trim());
  const lines: any[] = [];
  for (let r = input.headerRow + 1; r < input.table.length; r++) {
    const row = input.table[r];
    const name = cell(row, 'name');
    if (!name || /^(total|sub ?total|grand total|net|round|cgst|sgst|igst|gst|less|add)/i.test(name)) continue;
    const num = (f: keyof Mapping) => { const v = cell(row, f).replace(/[,₹\s]/g, ''); return v && !isNaN(Number(v)) ? v : ''; };
    const qty = num('qty');
    if (!qty && !num('free')) continue;
    const issues: string[] = [];
    let productId: number | null = aliasMap.get(norm(name)) ?? null, match = productId ? 'alias' : '';
    if (!productId) {
      const exact = products.find((p: any) => norm(p.name) === norm(name));
      if (exact) { productId = exact.id; match = 'exact'; }
      else {
        const scored = products.map((p: any) => ({ p, s: similarity(name, p.name) })).sort((a: any, b: any) => b.s - a.s);
        if (scored[0] && scored[0].s >= 0.6) { productId = scored[0].p.id; match = `similar (${Math.round(scored[0].s * 100)}%) - please confirm`; issues.push('Product matched by similarity; confirm it'); }
        else issues.push('No matching product - map it or create the product');
      }
    }
    const prod = products.find((p: any) => p.id === productId);
    const exp = parseExpiry(cell(row, 'expiry'));
    const batch = cell(row, 'batch');
    if (!batch) issues.push('Batch number missing');
    if (!exp) issues.push('Expiry missing or unreadable');
    const rate = num('rate');
    if (!rate) issues.push('Rate missing');
    const gst = num('gst') || (prod ? prod.gst_rate : '');
    if (num('gst') && prod && !D(num('gst')).eq(prod.gst_rate)) issues.push(`GST ${num('gst')}% in file differs from product master ${prod.gst_rate}%`);
    const amount = num('amount');
    if (amount && rate && qty) {
      const calc = D(qty).times(rate).times(D(1).minus(D(num('disc') || 0).div(100)));
      if (calc.minus(amount).abs().gt(D(amount).times(0.02).plus(1))) issues.push(`Amount ${amount} does not match qty x rate (${m(calc)}). It may include tax - check`);
    }
    lines.push({ row: r + 1, name, productId, productName: prod?.name ?? null, match, packing: cell(row, 'packing'), hsn: cell(row, 'hsn'), batchNo: batch.toUpperCase(),
      expiry: exp, expiryRaw: cell(row, 'expiry'), qty: qty || '0', free: num('free') || '0', mrp: num('mrp') || (prod?.mrp ?? ''), rate, discPct: num('disc') || '0', gstRate: gst, amount, issues });
  }
  if (!lines.length) throw bad('No item rows were found. Check that the product name and quantity columns are mapped.');
  return lines;
}

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
