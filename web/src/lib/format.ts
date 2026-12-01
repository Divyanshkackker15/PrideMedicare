const inr = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inr0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
export const rs = (v: unknown) => `₹${inr.format(Number(v ?? 0))}`;
export const rs0 = (v: unknown) => `₹${inr0.format(Math.round(Number(v ?? 0)))}`;
export const n2 = (v: unknown) => inr.format(Number(v ?? 0));
export const qty = (v: unknown) => { const n = Number(v ?? 0); return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ''); };
export const compact = (v: unknown) => {
  const n = Number(v ?? 0), a = Math.abs(n);
  if (a >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  if (a >= 1e3) return `₹${(n / 1e3).toFixed(1)}k`;
  return rs0(n);
};
export const dmy = (d?: string | null) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '');
export const exp = (d?: string | null) => (d ? `${d.slice(5, 7)}/${d.slice(2, 4)}` : '—');
export const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const fyStart = () => { const t = todayIso(); const y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7)); return `${m >= 4 ? y : y - 1}-04-01`; };
export const monthStart = () => todayIso().slice(0, 8) + '01';
export const ago = (ts?: string | null) => {
  if (!ts) return '';
  const s = (Date.now() - new Date(ts).getTime()) / 1000;
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return dmy(new Date(ts).toISOString().slice(0, 10));
};
export const VT: Record<string, string> = { sale: 'Sale bill', purchase: 'Purchase', sale_return: 'Credit note', purchase_return: 'Debit note', receipt: 'Receipt', payment: 'Payment', expense: 'Expense', journal: 'Journal', contra: 'Contra', stock_adjust: 'Stock adjustment' };
export const balLabel = (v: unknown) => { const n = Number(v ?? 0); return n === 0 ? '—' : `${rs(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`; };
