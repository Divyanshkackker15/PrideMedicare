import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = (() => { try { return createRequire(import.meta.url); } catch { return createRequire(process.cwd() + '/'); } })();
const resFont = (file: string) => (process.env.PM_RESOURCE_DIR ? path.join(process.env.PM_RESOURCE_DIR, 'fonts', file) : null);
const font = (f: string) => resFont(f) ?? path.join(path.dirname(require.resolve('@fontsource/arimo/package.json')), 'files', f);

export interface TableSpec { title: string; subtitle?: string; business?: string; columns: { key: string; label: string; align?: 'left' | 'right'; width?: number }[]; rows: Record<string, unknown>[]; totals?: Record<string, unknown> }

/** A clean, paginated A4 report PDF (landscape when there are many columns). */
export function tablePdf(spec: TableSpec): Promise<Buffer> {
  const landscape = spec.columns.length > 7;
  const doc = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 32, info: { Title: spec.title, Creator: 'PRIDE MEDICARE' } });
  doc.registerFont('r', font('arimo-latin-400-normal.woff')); doc.registerFont('b', font('arimo-latin-700-normal.woff'));
  const chunks: Buffer[] = []; doc.on('data', (c) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(chunks))));
  const W = doc.page.width - 64;
  const weights = spec.columns.map((c) => c.width ?? (c.align === 'right' ? 1 : 2));
  const tw = weights.reduce((a, b) => a + b, 0);
  const xs: number[] = []; let acc = 32; for (const w of weights) { xs.push(acc); acc += (w / tw) * W; }
  const cw = weights.map((w) => (w / tw) * W);
  const header = () => {
    doc.font('b').fontSize(13).fillColor('#0b1f4d').text(spec.business ?? 'PRIDE MEDICARE', 32, 28);
    doc.font('b').fontSize(11).fillColor('#111').text(spec.title, 32, 46);
    if (spec.subtitle) doc.font('r').fontSize(8).fillColor('#555').text(spec.subtitle, 32, 61);
    let y = 78; doc.rect(32, y - 3, W, 15).fill('#e8f1ff');
    spec.columns.forEach((c, i) => doc.font('b').fontSize(7.5).fillColor('#0b1f4d').text(c.label, xs[i] + 2, y, { width: cw[i] - 4, align: c.align ?? 'left', lineBreak: false, ellipsis: true }));
    return y + 15;
  };
  let y = header();
  const row = (r: Record<string, unknown>, bold = false) => {
    if (y > doc.page.height - 50) { doc.addPage(); y = header(); }
    spec.columns.forEach((c, i) => doc.font(bold ? 'b' : 'r').fontSize(7.5).fillColor('#111').text(String(r[c.key] ?? ''), xs[i] + 2, y, { width: cw[i] - 4, align: c.align ?? 'left', lineBreak: false, ellipsis: true }));
    y += 12; doc.moveTo(32, y - 2).lineTo(32 + W, y - 2).lineWidth(0.3).strokeColor('#dde3ee').stroke();
  };
  spec.rows.forEach((r) => row(r));
  if (spec.totals) row(spec.totals, true);
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.font('r').fontSize(7).fillColor('#777').text(`Page ${i + 1} of ${range.count}  ·  Generated ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`, 32, doc.page.height - 24, { lineBreak: false });
  }
  doc.end();
  return done;
}

export function toCsv(spec: TableSpec) {
  const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) && isNaN(Number(s)) ? "'" : '') + s.replace(/"/g, '""')}"` : s; };
  return '﻿' + [spec.columns.map((c) => esc(c.label)).join(','), ...spec.rows.map((r) => spec.columns.map((c) => esc(r[c.key])).join(',')), ...(spec.totals ? [spec.columns.map((c) => esc(spec.totals![c.key])).join(',')] : [])].join('\r\n');
}

export async function toXlsx(spec: TableSpec) {
  const wb = new ExcelJS.Workbook(); wb.creator = 'PRIDE MEDICARE';
  const ws = wb.addWorksheet(spec.title.slice(0, 30).replace(/[\\/?*[\]:]/g, ' '));
  ws.addRow([spec.business ?? 'PRIDE MEDICARE']).font = { bold: true, size: 13 };
  ws.addRow([spec.title + (spec.subtitle ? ` — ${spec.subtitle}` : '')]).font = { bold: true };
  const h = ws.addRow(spec.columns.map((c) => c.label)); h.font = { bold: true }; h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F1FF' } };
  const numeric = (v: unknown) => typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v;
  for (const r of spec.rows) ws.addRow(spec.columns.map((c) => (c.align === 'right' ? numeric(r[c.key]) : r[c.key] ?? '')));
  if (spec.totals) ws.addRow(spec.columns.map((c) => (c.align === 'right' ? numeric(spec.totals![c.key]) : spec.totals![c.key] ?? ''))).font = { bold: true };
  spec.columns.forEach((c, i) => { ws.getColumn(i + 1).width = c.align === 'right' ? 14 : 28; if (c.align === 'right') ws.getColumn(i + 1).numFmt = '#,##0.00'; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
