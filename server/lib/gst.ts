import { D, r2, r0, sum, m, type Num, Decimal } from './money.ts';

/**
 * Bill calculation engine.
 *
 * Rules were derived from, and are tested against, the business's own Marg-printed bills
 * (1,232 of 1,238 bills reproduce to the paisa):
 *   line amount     = round2(qty x rate x (1 - disc%/100))          (free qty is not charged)
 *   sub total       = sum(line amounts)
 *   scheme discount = fixed amount, spread across lines in proportion to amount
 *   cash discount   = round2(sub total x cd%/100), spread the same way
 *   line taxable    = round2(amount - its share of discounts)
 *   GST             = per line: CGST = SGST = round2(taxable x rate/2 /100); IGST = round2(taxable x rate/100)
 *   grand total     = round to the nearest rupee; difference shown as ROUND OFF
 * GST rates always come from the product/line data - nothing is hard-coded here.
 */
export interface CalcLineIn { qty: Num; free?: Num; rate: Num; discPct?: Num; gstRate: Num }
export interface CalcLineOut { amount: string; taxable: string; cgst: string; sgst: string; igst: string; gstRate: string }
export interface CalcIn { lines: CalcLineIn[]; interState: boolean; cashDiscPct?: Num; schDiscount?: Num; roundOff?: boolean }
export interface CalcOut {
  lines: CalcLineOut[];
  subTotal: string; schDiscount: string; cashDiscPct: string; cashDiscount: string; taxable: string;
  cgst: string; sgst: string; igst: string; gstTotal: string; roundOff: string; total: string;
  rateSummary: { gstRate: string; taxable: string; cgst: string; sgst: string; igst: string }[];
}

export function calculateBill(input: CalcIn): CalcOut {
  const amounts = input.lines.map((l) => r2(D(l.qty).times(l.rate).times(D(1).minus(D(l.discPct).div(100)))));
  const subTotal = r2(sum(amounts));
  const sch = r2(D(input.schDiscount));
  const cdPct = D(input.cashDiscPct);
  const cd = r2(subTotal.times(cdPct).div(100));
  if (sch.plus(cd).gt(subTotal)) throw new Error('Discount cannot exceed the sub total');
  const factor = subTotal.isZero() ? new Decimal(0) : subTotal.minus(sch).minus(cd).div(subTotal);
  const lines: CalcLineOut[] = input.lines.map((l, i) => {
    const taxable = r2(amounts[i].times(factor));
    const rate = D(l.gstRate);
    if (rate.lt(0) || rate.gt(100)) throw new Error('Invalid GST rate');
    const half = r2(taxable.times(rate).div(200));
    const igst = r2(taxable.times(rate).div(100));
    return { amount: m(amounts[i]), taxable: m(taxable), gstRate: rate.toFixed(2),
      cgst: input.interState ? '0.00' : m(half), sgst: input.interState ? '0.00' : m(half), igst: input.interState ? m(igst) : '0.00' };
  });
  const taxable = subTotal.minus(sch).minus(cd); // header taxable as printed by Marg
  const cgst = sum(lines.map((l) => l.cgst)), sgst = sum(lines.map((l) => l.sgst)), igst = sum(lines.map((l) => l.igst));
  const gstTotal = cgst.plus(sgst).plus(igst);
  const raw = taxable.plus(gstTotal);
  const total = input.roundOff === false ? r2(raw) : r0(raw);
  const groups = new Map<string, { taxable: Decimal; cgst: Decimal; sgst: Decimal; igst: Decimal }>();
  for (const l of lines) {
    const g = groups.get(l.gstRate) ?? { taxable: D(0), cgst: D(0), sgst: D(0), igst: D(0) };
    g.taxable = g.taxable.plus(l.taxable); g.cgst = g.cgst.plus(l.cgst); g.sgst = g.sgst.plus(l.sgst); g.igst = g.igst.plus(l.igst);
    groups.set(l.gstRate, g);
  }
  return {
    lines, subTotal: m(subTotal), schDiscount: m(sch), cashDiscPct: cdPct.toFixed(2), cashDiscount: m(cd), taxable: m(taxable),
    cgst: m(cgst), sgst: m(sgst), igst: m(igst), gstTotal: m(gstTotal), roundOff: m(total.minus(raw)), total: m(total),
    rateSummary: [...groups.entries()].sort((a, b) => D(a[0]).cmp(b[0])).map(([k, g]) => ({ gstRate: k, taxable: m(g.taxable), cgst: m(g.cgst), sgst: m(g.sgst), igst: m(g.igst) })),
  };
}

/** GSTIN format + check-digit validation (GSTN published algorithm). */
export function validGstin(g: string): boolean {
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
  const cs = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let total = 0;
  for (let i = 0; i < 14; i++) {
    const v = cs.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2);
    total += Math.floor(v / 36) + (v % 36);
  }
  return cs[(36 - (total % 36)) % 36] === g[14];
}

export const STATES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi',
  '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh',
  '38': 'Ladakh', '97': 'Other Territory',
};
