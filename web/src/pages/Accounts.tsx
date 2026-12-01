import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileCheck2, Plus, Trash2 } from 'lucide-react';
import { api, downloadBlob, saveFile } from '../lib/api';
import { VT, balLabel, dmy, fyStart, monthStart, qty, rs, todayIso } from '../lib/format';
import { Button, Card, Chip, DataTable, DateRange, Empty, Field, Input, Modal, PageHead, Select, Spinner, Tabs, cx, useToast } from '../components/ui';
import { useMe } from '../components/Shell';

function Statement({ title, left, right, totals }: { title: string; left: { name: string; amount: string }[]; right: { name: string; amount: string }[]; totals: [string, string, string, string] }) {
  const col = (rows: any[], label: string, total: string) => (
    <Card className="p-4"><div className="font-semibold mb-2">{label}</div>
      {rows.map((r) => <div key={r.name} className="flex justify-between py-1.5 border-b border-line/50 text-sm"><span>{r.name}</span><span className="num">{rs(r.amount)}</span></div>)}
      <div className="flex justify-between pt-3 font-semibold"><span>Total</span><span className="num">{rs(total)}</span></div></Card>
  );
  return <div><div className="sr-only">{title}</div><div className="grid md:grid-cols-2 gap-4">{col(left, totals[0], totals[1])}{col(right, totals[2], totals[3])}</div></div>;
}

export function AccountsPage() {
  const nav = useNavigate(); const { me } = useMe();
  const [tab, setTab] = useState('daybook');
  const [from, setFrom] = useState(tab === 'daybook' ? todayIso() : fyStart()); const [to, setTo] = useState(todayIso());
  const [acc, setAcc] = useState('CASH'); const [jv, setJv] = useState(false);
  const { data: accounts = [] } = useQuery({ queryKey: ['accounts'], queryFn: () => api('/accounts') });
  const q = (path: string, en: boolean) => useQuery({ queryKey: [path], queryFn: () => api(path), enabled: en });
  const day = q(`/reports/daybook?from=${from}&to=${to}`, tab === 'daybook');
  const led = q(`/reports/ledger?${/^\d+$/.test(acc) ? `accountId=${acc}` : `account=${acc}`}&from=${from}&to=${to}`, tab === 'ledger');
  const tb = q(`/reports/trial-balance?asOf=${to}`, tab === 'tb');
  const pl = q(`/reports/pnl?from=${from}&to=${to}`, tab === 'pnl');
  const bs = q(`/reports/balance-sheet?asOf=${to}`, tab === 'bs');
  return (
    <div>
      <PageHead title="Accounts" sub="Every bill, purchase, receipt and payment is posted here automatically (double entry)." actions={me.role === 'owner' && <Button onClick={() => setJv(true)}><Plus size={16} />Journal entry</Button>} />
      <div className="mb-4"><Tabs value={tab} onChange={(t) => { setTab(t); if (t === 'daybook') setFrom(todayIso()); else if (from === todayIso()) setFrom(t === 'pnl' ? monthStart() : fyStart()); }}
        items={[{ value: 'daybook', label: 'Day book' }, { value: 'ledger', label: 'Cash / Bank / Ledger' }, { value: 'tb', label: 'Trial balance' }, { value: 'pnl', label: 'Profit & loss' }, { value: 'bs', label: 'Balance sheet' }]} /></div>
      <div className="card p-3 mb-4 flex flex-wrap gap-3 items-end">
        {['tb', 'bs'].includes(tab) ? <Field label="As on"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field> : <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />}
        {tab === 'ledger' && <Field label="Account" className="min-w-64"><Select value={acc} onChange={(e) => setAcc(e.target.value)}><option value="CASH">Cash book</option><option value="BANK">Bank book</option>{accounts.filter((a: any) => !['CASH', 'BANK'].includes(a.code)).map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>}
      </div>
      {tab === 'daybook' && (day.data ? (day.data.length === 0 ? <Empty title="No entries on these dates" /> : (
        <div className="space-y-2">{day.data.map((v: any) => (
          <button key={v.id} onClick={() => nav(v.vtype === 'purchase' ? `/purchases/${v.id}` : `/bills/${v.id}`)} className="card card-hover w-full text-left p-3">
            <div className="flex justify-between gap-3"><div><span className="font-semibold">{VT[v.vtype]} {v.doc_no}</span> <span className="text-muted text-sm">· {dmy(v.date)} · {v.party_name ?? v.narration ?? ''}</span>{v.status === 'cancelled' && <> <Chip tone="bad">cancelled</Chip></>}</div><div className="num font-semibold">{rs(v.total)}</div></div>
            <div className="mt-2 grid gap-0.5 text-xs text-muted">{v.entries.map((e: any, i: number) => <div key={i} className="flex justify-between"><span>{e.account}{e.party && ` · ${e.party}`}{e.reversal && ' (reversal)'}</span><span className="num">{Number(e.debit) ? `Dr ${rs(e.debit)}` : `Cr ${rs(e.credit)}`}</span></div>)}</div>
          </button>
        ))}</div>
      )) : <Spinner />)}
      {tab === 'ledger' && (led.data ? <DataTable title={acc === 'CASH' ? 'Cash book' : acc === 'BANK' ? 'Bank book' : 'Ledger'} subtitle={`${dmy(from)} to ${dmy(to)} · opening ${balLabel(led.data.opening)} · closing ${balLabel(led.data.closing)}`}
        rows={led.data.rows} onRow={(r: any) => nav(`/bills/${r.voucher_id}`)} totals={{ date: 'Total', debit: rs(led.data.totalDebit), credit: rs(led.data.totalCredit), balance: balLabel(led.data.closing) }} cols={[
        { key: 'date', label: 'Date', render: (r: any) => dmy(r.date), text: (r: any) => dmy(r.date) }, { key: 'doc_no', label: 'Voucher', render: (r: any) => `${VT[r.vtype]} ${r.doc_no}`, text: (r: any) => `${VT[r.vtype]} ${r.doc_no}` },
        { key: 'party_name', label: 'Party / narration', render: (r: any) => r.party_name ?? r.vnarration ?? '', text: (r: any) => r.party_name ?? r.vnarration ?? '' }, { key: 'pay_mode', label: 'Mode', hideSm: true },
        { key: 'debit', label: 'In / Debit', align: 'right', render: (r: any) => (Number(r.debit) ? rs(r.debit) : ''), text: (r: any) => r.debit }, { key: 'credit', label: 'Out / Credit', align: 'right', render: (r: any) => (Number(r.credit) ? rs(r.credit) : ''), text: (r: any) => r.credit },
        { key: 'balance', label: 'Balance', align: 'right', render: (r: any) => balLabel(r.balance), text: (r: any) => balLabel(r.balance) },
      ]} /> : <Spinner />)}
      {tab === 'tb' && (tb.data ? <DataTable title={`Trial balance as on ${dmy(to)}`} rows={tb.data.rows} totals={{ name: 'Total', debit: rs(tb.data.totalDebit), credit: rs(tb.data.totalCredit) }} cols={[
        { key: 'name', label: 'Account' }, { key: 'grp', label: 'Group', hideSm: true }, { key: 'debit', label: 'Debit', align: 'right', render: (r: any) => (Number(r.debit) ? rs(r.debit) : '') }, { key: 'credit', label: 'Credit', align: 'right', render: (r: any) => (Number(r.credit) ? rs(r.credit) : '') },
      ]} /> : <Spinner />)}
      {tab === 'pnl' && (pl.data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Card className="p-4"><div className="text-xs text-muted">Net sales</div><div className="text-2xl font-semibold num">{rs(pl.data.sales)}</div></Card>
            <Card className="p-4"><div className="text-xs text-muted">Cost of goods sold</div><div className="text-2xl font-semibold num">{rs(pl.data.cogs)}</div><div className="text-xs text-faint">opening {rs(pl.data.openingStock)} + purchases {rs(pl.data.purchases)} − closing {rs(pl.data.closingStock)}</div></Card>
            <Card className="p-4"><div className="text-xs text-muted">Gross profit</div><div className={cx('text-2xl font-semibold num', Number(pl.data.grossProfit) >= 0 ? 'text-ok' : 'text-bad')}>{rs(pl.data.grossProfit)}</div><div className="text-xs text-faint">{pl.data.grossMarginPct}% of sales</div></Card>
            <Card className="p-4"><div className="text-xs text-muted">Net profit</div><div className={cx('text-2xl font-semibold num', Number(pl.data.netProfit) >= 0 ? 'text-ok' : 'text-bad')}>{rs(pl.data.netProfit)}</div></Card>
          </div>
          <Card className="p-4 text-sm"><div className="font-semibold mb-2">Expenses</div>{pl.data.indirect.length === 0 ? <div className="text-muted">{pl.data.expenseNote}</div> : pl.data.indirect.map((x: any) => <div key={x.name} className="flex justify-between py-1"><span>{x.name}</span><span className="num">{rs(x.amount)}</span></div>)}</Card>
          <div className="text-xs text-faint">{pl.data.costing}</div>
        </div>
      ) : <Spinner />)}
      {tab === 'bs' && (bs.data ? <>
        <Statement title="Balance sheet" left={bs.data.liabilities} right={bs.data.assets} totals={['Capital & liabilities', bs.data.totalLiabilities, 'Assets', bs.data.totalAssets]} />
        <div className={cx('text-sm mt-3', bs.data.difference === '0.00' ? 'text-ok' : 'text-bad')}>{bs.data.difference === '0.00' ? '✓ Balanced: assets equal capital + liabilities.' : `Difference of ${rs(bs.data.difference)}. Check opening balances.`}</div>
      </> : <Spinner />)}
      <JournalModal open={jv} onClose={() => setJv(false)} accounts={accounts} />
    </div>
  );
}

function JournalModal({ open, onClose, accounts }: any) {
  const toast = useToast(); const qc = useQueryClient();
  const [rows, setRows] = useState<any[]>([{ accountId: '', debit: '', credit: '' }, { accountId: '', debit: '', credit: '' }]); const [narr, setNarr] = useState(''); const [date, setDate] = useState(todayIso()); const [busy, setBusy] = useState(false);
  const { data: parties = [] } = useQuery({ queryKey: ['parties-all'], queryFn: () => api('/parties'), enabled: open });
  const dr = rows.reduce((a, r) => a + Number(r.debit || 0), 0), cr = rows.reduce((a, r) => a + Number(r.credit || 0), 0);
  const ctrl = (id: string) => ['DEBTORS', 'CREDITORS'].includes(accounts.find((a: any) => String(a.id) === String(id))?.code);
  const go = async () => {
    setBusy(true);
    try { const v = await api('/journals', { body: { date, narration: narr, rows: rows.filter((r) => r.accountId).map((r) => ({ accountId: Number(r.accountId), partyId: r.partyId ? Number(r.partyId) : null, debit: r.debit || 0, credit: r.credit || 0 })) } });
      toast('ok', `${v.doc_no} saved`); qc.invalidateQueries(); onClose(); } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Journal entry" wide footer={<><span className={cx('mr-auto text-sm num', dr === cr && dr > 0 ? 'text-ok' : 'text-warn')}>Debit {rs(dr)} · Credit {rs(cr)}</span><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={dr !== cr || dr <= 0} onClick={go}>Save journal</Button></>}>
      <div className="grid grid-cols-2 gap-3 mb-3"><Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field><Field label="Narration"><Input value={narr} onChange={(e) => setNarr(e.target.value)} /></Field></div>
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[2fr_2fr_1fr_1fr_auto] gap-2 mb-2 items-end">
          <Select value={r.accountId} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, accountId: e.target.value } : x)))}><option value="">Account…</option>{accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
          {ctrl(r.accountId) ? <Select value={r.partyId ?? ''} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, partyId: e.target.value } : x)))}><option value="">Party…</option>{parties.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select> : <div />}
          <Input placeholder="Debit" value={r.debit} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, debit: e.target.value } : x)))} inputMode="decimal" />
          <Input placeholder="Credit" value={r.credit} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, credit: e.target.value } : x)))} inputMode="decimal" />
          <button className="btn btn-ghost !px-2" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove line"><Trash2 size={15} /></button>
        </div>
      ))}
      <Button onClick={() => setRows([...rows, { accountId: '', debit: '', credit: '' }])}><Plus size={15} />Add line</Button>
    </Modal>
  );
}

export function GstPage() {
  const toast = useToast(); const qc = useQueryClient(); const { me } = useMe();
  const prevMonth = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); })();
  const [period, setPeriod] = useState(prevMonth); const [tab, setTab] = useState('gstr1');
  const { data: g1 } = useQuery({ queryKey: ['gstr1', period], queryFn: () => api(`/gst/gstr1?period=${period}`), enabled: tab === 'gstr1' });
  const { data: g3 } = useQuery({ queryKey: ['gstr3b', period], queryFn: () => api(`/gst/gstr3b?period=${period}`), enabled: tab === 'gstr3b' });
  const { data: filings = [] } = useQuery({ queryKey: ['filings'], queryFn: () => api('/gst/filings') });
  const [rec, setRec] = useState<any>(null);
  const csv = async (section: string) => { try { await saveFile(await downloadBlob(`/gst/gstr1-csv/${section}?period=${period}`), `GSTR1-${period}-${section}.csv`); } catch (e: any) { toast('bad', e.message); } };
  const record = async () => { try { await api('/gst/filings', { body: rec }); toast('ok', 'Recorded'); setRec(null); qc.invalidateQueries({ queryKey: ['filings'] }); } catch (e: any) { toast('bad', e.message); } };
  const sec = (k: string, label: string, rows: any[], cols: any[]) => <div className="mt-4"><div className="flex items-center justify-between mb-2"><div className="font-semibold">{label} <span className="text-faint font-normal text-sm">{rows.length}</span></div><Button className="!min-h-9 text-xs" onClick={() => csv(k)}><Download size={14} />CSV (offline tool format)</Button></div><DataTable title={`GSTR-1 ${label} ${period}`} rows={rows} cols={cols} empty={<div className="p-4 text-sm text-muted">None</div>} /></div>;
  const tax = [{ key: 'taxable', label: 'Taxable', align: 'right' }, { key: 'igst', label: 'IGST', align: 'right' }, { key: 'cgst', label: 'CGST', align: 'right' }, { key: 'sgst', label: 'SGST', align: 'right' }];
  return (
    <div>
      <PageHead title="GST" sub="Returns are prepared from posted bills. Filing happens on the GST portal (no GSP is connected yet), and you record the ARN here." />
      <div className="flex flex-wrap gap-3 mb-4 items-end"><Field label="Return period"><Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
        <Tabs value={tab} onChange={setTab} items={[{ value: 'gstr1', label: 'GSTR-1' }, { value: 'gstr3b', label: 'GSTR-3B' }, { value: 'filings', label: 'Filing log' }]} />
        {me.role === 'owner' && <Button className="ml-auto" onClick={() => setRec({ returnType: tab === 'gstr3b' ? 'GSTR-3B' : 'GSTR-1', period, status: 'filed_on_portal', arn: '', filedOn: todayIso() })}><FileCheck2 size={16} />Record filing</Button>}</div>
      {tab === 'gstr1' && (!g1 ? <Spinner /> : <>
        {g1.issues.length > 0 && <Card className="p-3 border-warn/50 text-sm"><div className="font-semibold text-warn">Check before filing</div><ul className="list-disc pl-5">{g1.issues.map((i: string) => <li key={i}>{i}</li>)}</ul></Card>}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-3">{[['B2B (registered)', g1.summary.b2b], ['B2C small', g1.summary.b2cs], ['B2C large', g1.summary.b2cl], ['Credit notes', g1.summary.cdnr]].map(([l, s]: any) => <Card key={l} className="p-3"><div className="text-xs text-muted">{l}</div><div className="font-semibold num">{rs(s.taxable)}</div><div className="text-xs text-faint">tax {rs(s.tax)}</div></Card>)}</div>
        {sec('b2b', 'B2B invoices', g1.sections.b2b, [{ key: 'gstin', label: 'GSTIN' }, { key: 'party', label: 'Party' }, { key: 'docNo', label: 'Invoice' }, { key: 'date', label: 'Date', render: (r: any) => dmy(r.date) }, { key: 'rate', label: 'Rate', align: 'right' }, ...tax])}
        {sec('b2cs', 'B2C small (by state and rate)', g1.sections.b2cs, [{ key: 'pos', label: 'Place of supply' }, { key: 'rate', label: 'Rate', align: 'right' }, ...tax])}
        {sec('b2cl', 'B2C large (inter-state above limit)', g1.sections.b2cl, [{ key: 'docNo', label: 'Invoice' }, { key: 'pos', label: 'Place of supply' }, ...tax])}
        {sec('cdnr', 'Credit notes (registered)', g1.sections.cdnr, [{ key: 'gstin', label: 'GSTIN' }, { key: 'docNo', label: 'Note' }, ...tax])}
        {sec('hsn_b2b', 'HSN summary · B2B', g1.sections.hsnB2B, [{ key: 'hsn', label: 'HSN' }, { key: 'rate', label: 'Rate', align: 'right' }, { key: 'qty', label: 'Qty', align: 'right', render: (r: any) => qty(r.qty) }, ...tax])}
        {sec('hsn_b2c', 'HSN summary · B2C', g1.sections.hsnB2C, [{ key: 'hsn', label: 'HSN' }, { key: 'rate', label: 'Rate', align: 'right' }, { key: 'qty', label: 'Qty', align: 'right', render: (r: any) => qty(r.qty) }, ...tax])}
        {sec('docs', 'Documents issued', g1.sections.docs, [{ key: 'series', label: 'Series' }, { key: 'from_no', label: 'From' }, { key: 'to_no', label: 'To' }, { key: 'total', label: 'Total', align: 'right' }, { key: 'cancelled', label: 'Cancelled', align: 'right' }])}
      </>)}
      {tab === 'gstr3b' && (!g3 ? <Spinner /> : (
        <div className="space-y-4">
          <div className="grid lg:grid-cols-3 gap-4">
            {[['3.1(a) Outward taxable supplies', g3.outward], ['4(A) Input tax credit (books)', g3.itc]].map(([l, s]: any) => (
              <Card key={l} className="p-4 text-sm"><div className="font-semibold mb-2">{l}</div>{['taxable', 'igst', 'cgst', 'sgst'].map((k) => <div key={k} className="flex justify-between py-1"><span className="text-muted uppercase">{k}</span><span className="num">{rs(s[k])}</span></div>)}</Card>
            ))}
            <Card className="p-4 text-sm"><div className="font-semibold mb-2">Tax to pay in cash (after ITC)</div>{['igst', 'cgst', 'sgst'].map((k) => <div key={k} className="flex justify-between py-1"><span className="text-muted uppercase">{k}</span><span className="num font-semibold">{rs(g3.cashPayable[k])}</span></div>)}
              <div className="text-xs text-faint mt-2">Credit carried forward: IGST {rs(g3.creditCarriedForward.igst)} · CGST {rs(g3.creditCarriedForward.cgst)} · SGST {rs(g3.creditCarriedForward.sgst)}</div></Card>
          </div>
          <div className="text-sm text-warn">{g3.note}</div>
        </div>
      ))}
      {tab === 'filings' && <DataTable title="GST filing log" rows={filings} empty={<Empty title="No filings recorded" text="After filing on the GST portal, record the ARN here so the history stays with your books." />} cols={[
        { key: 'return_type', label: 'Return' }, { key: 'period', label: 'Period' }, { key: 'status', label: 'Status', render: (r: any) => <Chip tone={r.status === 'filed_on_portal' ? 'ok' : 'warn'}>{r.status.replace(/_/g, ' ')}</Chip>, text: (r: any) => r.status },
        { key: 'arn', label: 'ARN' }, { key: 'filed_on', label: 'Filed on', render: (r: any) => dmy(r.filed_on), text: (r: any) => dmy(r.filed_on) }, { key: 'user_name', label: 'By' },
      ]} />}
      <Modal open={!!rec} onClose={() => setRec(null)} title="Record a GST filing" footer={<><Button onClick={() => setRec(null)}>Cancel</Button><Button variant="primary" onClick={record}>Save</Button></>}>
        {rec && <div className="grid grid-cols-2 gap-3">
          <Field label="Return"><Select value={rec.returnType} onChange={(e) => setRec({ ...rec, returnType: e.target.value })}><option>GSTR-1</option><option>GSTR-3B</option></Select></Field>
          <Field label="Period"><Input type="month" value={rec.period} onChange={(e) => setRec({ ...rec, period: e.target.value })} /></Field>
          <Field label="Status"><Select value={rec.status} onChange={(e) => setRec({ ...rec, status: e.target.value })}><option value="prepared">Prepared</option><option value="exported">Exported / uploaded</option><option value="filed_on_portal">Filed on portal</option></Select></Field>
          <Field label="Filed on"><Input type="date" value={rec.filedOn} onChange={(e) => setRec({ ...rec, filedOn: e.target.value })} /></Field>
          <Field label="ARN (from the GST portal)" className="col-span-2"><Input value={rec.arn} onChange={(e) => setRec({ ...rec, arn: e.target.value.toUpperCase() })} /></Field>
        </div>}
      </Modal>
    </div>
  );
}

export function ReportsPage() {
  const nav = useNavigate();
  const [tab, setTab] = useState('product'); const [from, setFrom] = useState(monthStart()); const [to, setTo] = useState(todayIso());
  const path = tab === 'product' ? 'product-profit' : tab === 'invoice' ? 'invoice-profit' : tab === 'party' ? 'party-sales' : tab === 'sales' ? 'register?type=sale' : 'register?type=purchase';
  const { data } = useQuery({ queryKey: ['rep', path, from, to], queryFn: () => api(`/reports/${path}${path.includes('?') ? '&' : '?'}from=${from}&to=${to}`) });
  const rows = Array.isArray(data) ? data : data?.rows ?? [];
  const pct = (p: any, s: any) => (Number(s) ? `${((Number(p) / Number(s)) * 100).toFixed(1)}%` : '—');
  return (
    <div>
      <PageHead title="Reports & profit" sub="High sales do not always mean high profit. These reports use the real purchase cost of each batch sold." />
      <div className="flex flex-wrap gap-3 mb-4 items-end"><DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
        <Tabs value={tab} onChange={setTab} items={[{ value: 'product', label: 'Product profit' }, { value: 'invoice', label: 'Bill profit' }, { value: 'party', label: 'Customer-wise sales' }, { value: 'sales', label: 'Sales register' }, { value: 'purchase', label: 'Purchase register' }]} /></div>
      {!data ? <Spinner /> : tab === 'product' ? <DataTable title={`Product-wise profit ${dmy(from)} to ${dmy(to)}`} subtitle={data.costing} rows={rows} onRow={(r: any) => nav(`/products/${r.product_id}`)} cols={[
        { key: 'name', label: 'Product' }, { key: 'qty', label: 'Qty', align: 'right', render: (r: any) => qty(r.qty) }, { key: 'free', label: 'Free', align: 'right', render: (r: any) => qty(r.free) },
        { key: 'sales', label: 'Sales (taxable)', align: 'right', render: (r: any) => rs(r.sales) }, { key: 'cost', label: 'Cost', align: 'right', render: (r: any) => (r.cost ? rs(r.cost) : '—') },
        { key: 'profit', label: 'Profit', align: 'right', render: (r: any) => <span className={cx(Number(r.profit) < 0 ? 'text-bad' : 'text-ok', 'font-semibold')}>{r.profit ? rs(r.profit) : '—'}</span>, text: (r: any) => r.profit ?? '' },
        { key: 'margin', label: 'Margin', align: 'right', render: (r: any) => pct(r.profit, r.sales), text: (r: any) => pct(r.profit, r.sales) },
        { key: 'cash_discount_given', label: 'Discount given', align: 'right', hideSm: true, render: (r: any) => rs(r.cash_discount_given) },
        { key: 'uncosted_lines', label: 'No cost', align: 'right', hideSm: true, render: (r: any) => (r.uncosted_lines ? <Chip tone="warn">{r.uncosted_lines}</Chip> : '') },
      ]} /> : tab === 'invoice' ? <DataTable title="Bill-wise profit" subtitle={data.costing} rows={rows} onRow={(r: any) => nav(`/bills/${r.id}`)} cols={[
        { key: 'doc_no', label: 'Bill' }, { key: 'date', label: 'Date', render: (r: any) => dmy(r.date), text: (r: any) => dmy(r.date) }, { key: 'party_name', label: 'Customer' },
        { key: 'taxable', label: 'Taxable', align: 'right', render: (r: any) => rs(r.taxable) }, { key: 'cost', label: 'Cost', align: 'right', render: (r: any) => (r.cost ? rs(r.cost) : '—') },
        { key: 'profit', label: 'Profit', align: 'right', render: (r: any) => <span className={cx(Number(r.profit) < 0 ? 'text-bad' : 'text-ok')}>{rs(r.profit)}</span> }, { key: 'margin', label: 'Margin', align: 'right', render: (r: any) => pct(r.profit, r.taxable), text: (r: any) => pct(r.profit, r.taxable) },
      ]} /> : tab === 'party' ? <DataTable title="Customer-wise sales" rows={rows} onRow={(r: any) => nav(`/parties/${r.id}`)} cols={[
        { key: 'name', label: 'Customer' }, { key: 'bills', label: 'Bills', align: 'right' }, { key: 'taxable', label: 'Taxable', align: 'right', render: (r: any) => rs(r.taxable) }, { key: 'discount', label: 'Cash discount', align: 'right', render: (r: any) => rs(r.discount) }, { key: 'total', label: 'Total', align: 'right', render: (r: any) => rs(r.total) },
      ]} /> : <DataTable title={tab === 'sales' ? 'Sales register' : 'Purchase register'} rows={rows} onRow={(r: any) => nav(r.vtype === 'purchase' ? `/purchases/${r.id}` : `/bills/${r.id}`)}
        totals={{ doc_no: 'Total', taxable: rs(data.totals.taxable), total: rs(data.totals.total) }} cols={[
        { key: 'doc_no', label: 'No.' }, { key: 'date', label: 'Date', render: (r: any) => dmy(r.date), text: (r: any) => dmy(r.date) }, { key: 'party_name', label: 'Party' }, { key: 'gstin', label: 'GSTIN', hideSm: true },
        { key: 'taxable', label: 'Taxable', align: 'right', render: (r: any) => rs(r.taxable) }, { key: 'cgst', label: 'CGST', align: 'right', hideSm: true }, { key: 'sgst', label: 'SGST', align: 'right', hideSm: true }, { key: 'igst', label: 'IGST', align: 'right', hideSm: true },
        { key: 'total', label: 'Total', align: 'right', render: (r: any) => <span className={cx(r.status === 'cancelled' && 'line-through text-faint')}>{rs(r.total)}</span>, text: (r: any) => (r.status === 'cancelled' ? 'CANCELLED' : r.total) },
      ]} />}
    </div>
  );
}
