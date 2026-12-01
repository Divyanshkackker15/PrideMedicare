import Decimal from 'decimal.js';

// All money/qty arithmetic goes through Decimal. Never use JS floats for business math.
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export type Num = Decimal.Value;
export const D = (v: Num | null | undefined) => new Decimal(v === null || v === undefined || v === '' ? 0 : v);
export const r2 = (v: Num) => D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
export const r3 = (v: Num) => D(v).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
export const r0 = (v: Num) => D(v).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
/** Fixed 2dp string, the canonical wire/DB format for money. */
export const m = (v: Num) => r2(v).toFixed(2);
export const q = (v: Num) => r3(v).toFixed(3);
export const sum = (xs: Num[]) => xs.reduce<Decimal>((a, b) => a.plus(D(b)), new Decimal(0));
export { Decimal };

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function below1000(n: number): string {
  const h = Math.floor(n / 100), r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(`${ONES[h]} Hundred`);
  if (r) {
    if (h) parts.push('and');
    parts.push(r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? ' ' + ONES[r % 10] : ''}`);
  }
  return parts.join(' ');
}
/** Indian-system words, matching the Marg bill style: "Rs. Ten Thousand One Hundred and Sixteen only". */
export function rupeesInWords(amount: Num): string {
  let n = r0(D(amount).abs()).toNumber();
  if (n === 0) return 'Rs. Zero only';
  const crore = Math.floor(n / 1e7); n %= 1e7;
  const lakh = Math.floor(n / 1e5); n %= 1e5;
  const thousand = Math.floor(n / 1000); n %= 1000;
  const out: string[] = [];
  if (crore) out.push(`${below1000(crore)} Crore`);
  if (lakh) out.push(`${below1000(lakh)} Lakh`);
  if (thousand) out.push(`${below1000(thousand)} Thousand`);
  if (n) out.push((out.length && n < 100 ? 'and ' : '') + below1000(n));
  return `Rs. ${out.join(' ')} only`;
}
