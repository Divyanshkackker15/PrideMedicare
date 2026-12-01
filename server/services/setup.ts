import type { Q } from '../db/index.ts';

export const SYSTEM_ACCOUNTS: [code: string, name: string, grp: string, sub: string][] = [
  ['CASH', 'Cash in Hand', 'asset', 'cash'],
  ['BANK', 'Bank Account', 'asset', 'bank'],
  ['DEBTORS', 'Sundry Debtors', 'asset', 'debtors'],
  ['CREDITORS', 'Sundry Creditors', 'liability', 'creditors'],
  ['STOCK', 'Stock in Hand', 'asset', 'stock'],
  ['SALES', 'Sales (GST)', 'income', 'sales'],
  ['SALES_RET', 'Sales Return', 'income', 'sales'],
  ['PURCHASE', 'Purchase (GST)', 'expense', 'purchase'],
  ['PURCH_RET', 'Purchase Return', 'expense', 'purchase'],
  ['OUT_CGST', 'Output CGST', 'liability', 'duties'],
  ['OUT_SGST', 'Output SGST', 'liability', 'duties'],
  ['OUT_IGST', 'Output IGST', 'liability', 'duties'],
  ['IN_CGST', 'Input CGST', 'asset', 'duties'],
  ['IN_SGST', 'Input SGST', 'asset', 'duties'],
  ['IN_IGST', 'Input IGST', 'asset', 'duties'],
  ['ROUND_OFF', 'Round Off', 'expense', 'indirect'],
  ['STOCK_ADJ', 'Stock Adjustment (Shortage / Expiry write-off)', 'expense', 'indirect'],
  ['CAPITAL', 'Capital Account', 'equity', 'capital'],
  ['OPENING', 'Opening Balance Difference', 'equity', 'capital'],
  ['EXP_RENT', 'Rent', 'expense', 'indirect'],
  ['EXP_SALARY', 'Salary & Wages', 'expense', 'indirect'],
  ['EXP_ELEC', 'Electricity & Telephone', 'expense', 'indirect'],
  ['EXP_TRANSPORT', 'Freight & Transport', 'expense', 'indirect'],
  ['EXP_PROF', 'Professional & Accounting Fees', 'expense', 'indirect'],
  ['EXP_BANK', 'Bank Charges', 'expense', 'indirect'],
  ['EXP_MISC', 'Miscellaneous Expenses', 'expense', 'indirect'],
];

/** Defaults contain NO real business details. The real profile is entered in Settings (or the migration import). */
export const DEFAULT_SETTINGS: Record<string, unknown> = {
  business: {
    name: 'PRIDE MEDICARE', legalName: '', addressLines: [], city: '', pincode: '', phone: '', email: '', gstin: '', stateCode: '', dlNo: '', pan: '',
    bank: { name: '', account: '', ifsc: '' }, jurisdiction: '',
  },
  invoice: {
    layout: 'marg-a4-v1',
    title: 'GST INVOICE',
    rowsPerPage: 15,
    showOldMrp: false,
    showTime: true,
    terms: [
      'Transaction, Subject to {jurisdiction} Jurisdiction.',
      'Goods once sold will not be taken back or exchanged.',
      'We will not responsible for any demage or loss in transit.',
    ],
    showInterestTerm: false,
    interestTerm: 'Interest @2% per month will be charged over due date.',
    footerNote: '',
    accent: '#120573',
    headerFill: '#C2FAFC',
    approved: false,
  },
  series: {
    sale: [{ code: 'R', label: 'Retail (medical stores)', prefix: 'R-', pad: 6 }, { code: 'S', label: 'Stockist', prefix: 'S-', pad: 6 }],
    sale_return: [{ code: 'CN', label: 'Credit Note', prefix: 'CN', pad: 5 }],
    purchase: [{ code: 'P', label: 'Purchase', prefix: 'P-', pad: 6 }],
    purchase_return: [{ code: 'DN', label: 'Debit Note', prefix: 'DN', pad: 5 }],
    receipt: [{ code: 'RC', label: 'Receipt', prefix: 'RC-', pad: 5 }],
    payment: [{ code: 'PY', label: 'Payment', prefix: 'PY-', pad: 5 }],
    expense: [{ code: 'EX', label: 'Expense', prefix: 'EX-', pad: 5 }],
    journal: [{ code: 'JV', label: 'Journal', prefix: 'JV-', pad: 5 }],
    contra: [{ code: 'CT', label: 'Contra', prefix: 'CT-', pad: 5 }],
    stock_adjust: [{ code: 'SA', label: 'Stock Adjustment', prefix: 'SA-', pad: 5 }],
  },
  payModes: [
    { code: 'cash', label: 'Cash', account: 'CASH' },
    { code: 'upi', label: 'UPI', account: 'BANK' },
    { code: 'bank', label: 'Bank Transfer / NEFT', account: 'BANK' },
    { code: 'cheque', label: 'Cheque', account: 'BANK' },
    { code: 'card', label: 'Card', account: 'BANK' },
  ],
  stock: { nearExpiryDays: 90, blockExpired: true, pickRule: 'FEFO', allowNegative: false },
  gst: { einvoiceEnabled: false, einvoiceProvider: null, note: 'E-invoicing applies only when aggregate turnover exceeds the notified limit. Verify applicability before enabling.' },
  integrations: { whatsapp: { enabled: false, provider: null, phoneNumberId: null } },
};

export async function ensureSystemData(q: Q) {
  for (const [code, name, grp, sub] of SYSTEM_ACCOUNTS) {
    await q.query(`INSERT INTO accounts(code,name,grp,sub,system) VALUES ($1,$2,$3,$4,true) ON CONFLICT (code) DO NOTHING`, [code, name, grp, sub]);
  }
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    await q.query(`INSERT INTO settings(key,value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING`, [k, JSON.stringify(v)]);
  }
}

export async function getSetting<T = any>(q: Q, key: string): Promise<T> {
  const r = await q.query<{ value: T }>('SELECT value FROM settings WHERE key=$1', [key]);
  return (r[0]?.value ?? DEFAULT_SETTINGS[key]) as T;
}
export async function accountId(q: Q, code: string): Promise<number> {
  const r = await q.query<{ id: number }>('SELECT id FROM accounts WHERE code=$1', [code]);
  if (!r[0]) throw new Error(`System account ${code} missing`);
  return r[0].id;
}
