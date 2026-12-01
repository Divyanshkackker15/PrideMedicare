import type { Q } from '../db/index.ts';
import { D, m } from '../lib/money.ts';
import { validGstin } from '../lib/gst.ts';
import { bad, notFound } from '../lib/util.ts';
import { getSetting } from './setup.ts';

/**
 * E-invoice (IRN) support.
 * - buildEinvoiceJson(): the invoice in the NIC IRP schema (version 1.1), validated locally.
 *   It can be uploaded on the IRP portal / bulk tool, or sent through an authorised GSP/ASP.
 * - No GSP/ASP is connected yet. generateIrn() therefore refuses honestly; it never fakes an IRN.
 *   To connect one, implement EinvoiceProvider with that provider's credentials (kept in server env vars).
 */
export interface EinvoiceProvider { name: string; generate(json: unknown): Promise<{ irn: string; ackNo: string; ackDate: string; signedQr: string }> }
export function getProvider(): EinvoiceProvider | null { return null; }

const ddmmyyyy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const n2 = (v: unknown) => Number(m(D(v as any)));

export async function buildEinvoiceJson(q: Q, voucherId: number) {
  const v = (await q.query("SELECT * FROM vouchers WHERE id=$1 AND vtype IN ('sale','sale_return')", [voucherId]))[0];
  if (!v) throw notFound('Bill');
  const p = (await q.query('SELECT * FROM parties WHERE id=$1', [v.party_id]))[0];
  const biz = await getSetting<any>(q, 'business');
  const lines = await q.query('SELECT * FROM voucher_lines WHERE voucher_id=$1 ORDER BY line_no', [voucherId]);
  const problems: string[] = [];
  if (v.status !== 'posted') problems.push('Bill is cancelled');
  if (!biz.gstin || !validGstin(biz.gstin)) problems.push('Business GSTIN missing/invalid (Settings > Business)');
  if (!biz.pincode) problems.push('Business PIN code missing (Settings > Business)');
  if (!p?.gstin) problems.push('Customer has no GSTIN: e-invoice applies to registered (B2B) customers only');
  else if (!validGstin(p.gstin)) problems.push(`Customer GSTIN ${p.gstin} fails the check-digit test`);
  if (!p?.pincode) problems.push('Customer PIN code missing');
  for (const l of lines) if (!/^\d{4,8}$/.test(l.hsn ?? '')) problems.push(`HSN missing/invalid for ${l.name}`);
  const stcd = (biz.stateCode || String(biz.gstin ?? '').slice(0, 2));
  const json = {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: v.vtype === 'sale' ? 'INV' : 'CRN', No: v.doc_no, Dt: ddmmyyyy(v.date) },
    SellerDtls: { Gstin: biz.gstin, LglNm: biz.legalName || biz.name, TrdNm: biz.name, Addr1: (biz.addressLines?.[0] ?? '').slice(0, 100), Addr2: (biz.addressLines?.[1] ?? '').slice(0, 100) || undefined,
      Loc: biz.city || 'NA', Pin: Number(biz.pincode) || undefined, Stcd: stcd, Ph: biz.phone || undefined, Em: biz.email || undefined },
    BuyerDtls: { Gstin: p?.gstin, LglNm: p?.name, Pos: v.place_of_supply || stcd, Addr1: (p?.address ?? '').split('\n')[0]?.slice(0, 100) || 'NA', Loc: p?.city || 'NA', Pin: Number(p?.pincode) || undefined, Stcd: (p?.state_code || String(p?.gstin ?? '').slice(0, 2)) },
    ItemList: lines.map((l: any, i: number) => ({
      SlNo: String(i + 1), PrdDesc: l.name, IsServc: 'N', HsnCd: l.hsn, Qty: Number(l.qty), FreeQty: Number(l.free), Unit: 'NOS',
      UnitPrice: n2(l.rate), TotAmt: n2(D(l.qty).times(l.rate)), Discount: n2(D(l.qty).times(l.rate).minus(l.taxable)), AssAmt: n2(l.taxable), GstRt: Number(l.gst_rate),
      IgstAmt: n2(l.igst), CgstAmt: n2(l.cgst), SgstAmt: n2(l.sgst), TotItemVal: n2(D(l.taxable).plus(l.igst).plus(l.cgst).plus(l.sgst)),
      BchDtls: { Nm: l.batch_no ?? 'NA', ExpDt: l.expiry ? ddmmyyyy(l.expiry) : undefined },
    })),
    ValDtls: { AssVal: n2(v.taxable), CgstVal: n2(v.cgst), SgstVal: n2(v.sgst), IgstVal: n2(v.igst), RndOffAmt: n2(v.round_off), TotInvVal: n2(v.total) },
  };
  return { json, problems, ready: problems.length === 0 };
}

export async function generateIrn(q: Q, voucherId: number) {
  const { json, problems } = await buildEinvoiceJson(q, voucherId);
  if (problems.length) throw bad('Fix these before generating an e-invoice', problems);
  const provider = getProvider();
  if (!provider) throw bad('No e-invoice provider (GSP/ASP) is connected yet. Download the e-invoice JSON and upload it on the IRP portal, then record the IRN here.', { code: 'NO_PROVIDER' });
  await q.query("UPDATE vouchers SET einv_status='pending' WHERE id=$1", [voucherId]);
  try {
    const r = await provider.generate(json);
    await q.query("UPDATE vouchers SET einv_status='generated', irn=$2, ack_no=$3, ack_date=$4, signed_qr=$5 WHERE id=$1", [voucherId, r.irn, r.ackNo, r.ackDate, r.signedQr]);
    return r;
  } catch (e: any) {
    await q.query("UPDATE vouchers SET einv_status='failed' WHERE id=$1", [voucherId]);
    throw bad(`E-invoice provider error: ${e.message}`);
  }
}
