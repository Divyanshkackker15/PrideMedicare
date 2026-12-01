import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IndianRupee, MessageCircle, Pencil, Phone, Plus, Users } from 'lucide-react';
import { api, newKey } from '../lib/api';
import { VT, balLabel, dmy, fyStart, rs, todayIso } from '../lib/format';
import { PartyForm, PartyPicker, type PartyHit } from '../components/Pickers';
import { Button, Card, Chip, DataTable, DateRange, Empty, ErrorBox, Field, Input, PageHead, Select, Spinner, Stat, Tabs, cx, useToast } from '../components/ui';
import { Back, canWrite, useMe } from '../components/Shell';

export function PartiesPage() {
  const nav = useNavigate(); const { me } = useMe();
  const [kind, setKind] = useState('customer'); const [q, setQ] = useState(''); const [adding, setAdding] = useState(false);
  const { data = [], isLoading } = useQuery({ queryKey: ['parties', kind, q], queryFn: () => api(`/parties?kind=${kind}&q=${encodeURIComponent(q)}`) });
  return (
    <div>
      <PageHead title="Customers & suppliers" actions={canWrite(me) && <Button variant="primary" onClick={() => setAdding(true)}><Plus size={16} />Add {kind}</Button>} />
      <div className="flex flex-wrap gap-3 mb-4 items-center"><Tabs value={kind} onChange={setKind} items={[{ value: 'customer', label: 'Customers' }, { value: 'supplier', label: 'Suppliers' }]} /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, mobile or GSTIN" className="flex-1 min-w-56" /></div>
      {isLoading ? <Spinner /> : <DataTable title={kind === 'customer' ? 'Customers' : 'Suppliers'} rows={data} onRow={(r: any) => nav(`/parties/${r.id}`)} empty={<Empty icon={<Users />} title={`No ${kind}s yet`} />} cols={[
        { key: 'name', label: 'Name', render: (r: any) => <span className="font-medium">{r.name}</span> },
        { key: 'phone', label: 'Mobile' }, { key: 'city', label: 'City', hideSm: true }, { key: 'gstin', label: 'GSTIN', hideSm: true },
        { key: 'balance', label: kind === 'customer' ? 'They owe' : 'You owe', align: 'right', render: (r: any) => <span className={cx(Number(r.balance) * (kind === 'customer' ? 1 : -1) > 0 && 'text-warn font-semibold')}>{balLabel(r.balance)}</span>, text: (r: any) => r.balance },
      ]} />}
      <PartyForm open={adding} onClose={() => setAdding(false)} initial={{ kind }} onSaved={(p) => { setAdding(false); nav(`/parties/${p.id}`); }} />
    </div>
  );
}

export function PartyView() {
  const { id } = useParams(); const nav = useNavigate(); const { me } = useMe(); const qc = useQueryClient();
  const [tab, setTab] = useState<'ledger' | 'bills' | 'outstanding'>('ledger');
  const [from, setFrom] = useState(fyStart()); const [to, setTo] = useState(todayIso()); const [edit, setEdit] = useState(false);
  const { data: p, error, refetch } = useQuery({ queryKey: ['party', id], queryFn: () => api(`/parties/${id}`) });
  const { data: led } = useQuery({ queryKey: ['ledger', id, from, to], queryFn: () => api(`/reports/ledger?partyId=${id}&from=${from}&to=${to}`), enabled: tab === 'ledger' });
  const { data: bills } = useQuery({ queryKey: ['pbills', id], queryFn: () => api(`/vouchers?partyId=${id}&type=sale,purchase,sale_return,purchase_return,receipt,payment&from=2000-01-01&to=2999-12-31`), enabled: tab === 'bills' });
  const isCust = p?.kind !== 'supplier';
  const { data: os } = useQuery({ queryKey: ['pos', id], queryFn: () => api(`/reports/outstanding?kind=${isCust ? 'customer' : 'supplier'}&partyId=${id}`), enabled: !!p && tab === 'outstanding' });
  if (error) return <ErrorBox error={error} retry={refetch} />;
  if (!p) return <Spinner />;
  const bal = Number(p.balance);
  const remind = () => {
    const txt = `Dear ${p.name},\nThis is a friendly reminder that Rs ${Math.abs(bal).toFixed(2)} is pending as per our records. Please arrange the payment at your convenience.\nThank you.`;
    const ph = String(p.phone ?? '').replace(/\D/g, '').slice(-10);
    window.open(`https://wa.me/${ph ? '91' + ph : ''}?text=${encodeURIComponent(txt)}`, '_blank', 'noopener');
  };
  return (
    <div>
      <PageHead back={<Back to="/parties" label="Customers & suppliers" />} title={p.name} sub={[p.kind, p.phone, p.city, p.gstin, p.dl_no && `DL ${p.dl_no}`].filter(Boolean).join(' · ')}
        actions={<>{p.phone && <a className="btn btn-ghost" href={`tel:${p.phone}`}><Phone size={16} />Call</a>}{isCust && bal > 0 && <Button onClick={remind}><MessageCircle size={16} />Payment reminder</Button>}
          {canWrite(me) && <Button onClick={() => setEdit(true)}><Pencil size={16} />Edit</Button>}
          {canWrite(me) && <Button variant="primary" onClick={() => nav(`/money?kind=${isCust ? 'receipt' : 'payment'}&party=${p.id}`)}><IndianRupee size={16} />{isCust ? 'Receive payment' : 'Pay supplier'}</Button>}</>} />
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
        <Stat label="Balance" value={balLabel(p.balance)} tone={isCust ? (bal > 0 ? 'warn' : 'ok') : (bal < 0 ? 'warn' : 'ok')} sub={isCust ? (bal > 0 ? 'They owe you' : 'Nothing due') : (bal < 0 ? 'You owe them' : 'Nothing due')} />
        <Stat label={isCust ? 'Total sales' : 'Total purchases'} value={rs(isCust ? p.stats.sales : p.stats.purchases)} sub={`${p.stats.bills} bills`} />
        <Stat label={isCust ? 'Payments received' : 'Payments made'} value={rs(isCust ? p.stats.received : p.stats.paid)} />
        <Stat label="Credit limit" value={p.credit_limit ? rs(p.credit_limit) : '—'} tone={p.credit_limit && bal > Number(p.credit_limit) ? 'bad' : undefined} sub={p.credit_days ? `${p.credit_days} days credit` : undefined} />
        <Stat label="Opening balance" value={balLabel(p.opening_balance)} />
      </div>
      <div className="mb-4"><Tabs value={tab} onChange={setTab} items={[{ value: 'ledger', label: 'Ledger' }, { value: 'outstanding', label: 'Pending bills' }, { value: 'bills', label: 'All vouchers' }]} /></div>
      {tab === 'ledger' && <>
        <div className="card p-3 mb-3 flex flex-wrap gap-3 items-end"><DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />{led && <div className="text-sm text-muted ml-auto">Opening {balLabel(led.opening)} · Closing <b className="text-ink">{balLabel(led.closing)}</b></div>}</div>
        {led ? <DataTable title={`Ledger ${p.name}`} subtitle={`${dmy(from)} to ${dmy(to)} · opening ${balLabel(led.opening)}`} rows={led.rows} onRow={(r: any) => nav(`/bills/${r.voucher_id}`)}
          totals={{ date: 'Total', debit: rs(led.totalDebit), credit: rs(led.totalCredit), balance: balLabel(led.closing) }} cols={[
          { key: 'date', label: 'Date', render: (r: any) => dmy(r.date), text: (r: any) => dmy(r.date) },
          { key: 'doc_no', label: 'Particulars', render: (r: any) => <span>{VT[r.vtype]} {r.doc_no}{r.ref_no && <span className="text-faint"> · {r.ref_no}</span>}{r.reversal && <Chip tone="warn">{r.narration}</Chip>}</span>, text: (r: any) => `${VT[r.vtype]} ${r.doc_no}${r.reversal ? ' (' + r.narration + ')' : ''}` },
          { key: 'debit', label: 'Debit', align: 'right', render: (r: any) => (Number(r.debit) ? rs(r.debit) : ''), text: (r: any) => (Number(r.debit) ? r.debit : '') },
          { key: 'credit', label: 'Credit', align: 'right', render: (r: any) => (Number(r.credit) ? rs(r.credit) : ''), text: (r: any) => (Number(r.credit) ? r.credit : '') },
          { key: 'balance', label: 'Balance', align: 'right', render: (r: any) => balLabel(r.balance), text: (r: any) => balLabel(r.balance) },
        ]} /> : <Spinner />}
      </>}
      {tab === 'outstanding' && (os ? <DataTable title={`Pending bills ${p.name}`} rows={os.bills} onRow={(r: any) => nav(`/bills/${r.id}`)} empty={<Empty title="No pending bills" />} cols={[
        { key: 'doc_no', label: 'Bill' }, { key: 'date', label: 'Date', render: (r: any) => dmy(r.date), text: (r: any) => dmy(r.date) }, { key: 'days', label: 'Days', align: 'right' },
        { key: 'due_date', label: 'Due', render: (r: any) => <span className={cx(r.overdue && 'text-bad font-semibold')}>{dmy(r.due_date) || '—'}</span>, text: (r: any) => dmy(r.due_date) },
        { key: 'total', label: 'Bill amount', align: 'right', render: (r: any) => rs(r.total) }, { key: 'pending', label: 'Pending', align: 'right', render: (r: any) => <b>{rs(r.pending)}</b>, text: (r: any) => r.pending },
      ]} /> : <Spinner />)}
      {tab === 'bills' && (bills ? <DataTable title={`Vouchers ${p.name}`} rows={bills.rows} onRow={(r: any) => nav(r.vtype === 'purchase' ? `/purchases/${r.id}` : `/bills/${r.id}`)} cols={[
        { key: 'date', label: 'Date', render: (r: any) => dmy(r.date), text: (r: any) => dmy(r.date) }, { key: 'vtype', label: 'Type', render: (r: any) => VT[r.vtype], text: (r: any) => VT[r.vtype] }, { key: 'doc_no', label: 'No.' },
        { key: 'total', label: 'Amount', align: 'right', render: (r: any) => <span className={cx(r.status === 'cancelled' && 'line-through text-faint')}>{rs(r.total)}</span>, text: (r: any) => r.total },
      ]} /> : <Spinner />)}
      <PartyForm open={edit} id={p.id} onClose={() => setEdit(false)} initial={{ kind: p.kind, name: p.name, phone: p.phone, address: p.address, city: p.city, stateCode: p.state_code, pincode: p.pincode, gstin: p.gstin, dlNo: p.dl_no, email: p.email,
        creditLimit: p.credit_limit ?? '', creditDays: p.credit_days ?? '', defaultSeries: p.default_series ?? '', defaultCashDisc: String(Number(p.default_cash_disc)), openingBalance: p.opening_balance, notes: p.notes }}
        onSaved={() => { setEdit(false); refetch(); qc.invalidateQueries({ queryKey: ['parties'] }); }} />
    </div>
  );
}

export function OutstandingPage() {
  const [sp] = useSearchParams(); const nav = useNavigate();
  const [kind, setKind] = useState(sp.get('kind') === 'supplier' ? 'supplier' : 'customer'); const [view, setView] = useState<'party' | 'bills'>('party');
  const { data, isLoading } = useQuery({ queryKey: ['outstanding', kind], queryFn: () => api(`/reports/outstanding?kind=${kind}`) });
  return (
    <div>
      <PageHead title="Outstanding" sub={data ? `${kind === 'customer' ? 'Total receivable' : 'Total payable'}: ${rs(data.total)} as on ${dmy(data.asOf)}` : ''} />
      <div className="flex flex-wrap gap-3 mb-4"><Tabs value={kind} onChange={setKind} items={[{ value: 'customer', label: 'Customers owe you' }, { value: 'supplier', label: 'You owe suppliers' }]} /><Tabs value={view} onChange={setView} items={[{ value: 'party', label: 'By party (ageing)' }, { value: 'bills', label: 'By bill' }]} /></div>
      {isLoading || !data ? <Spinner /> : view === 'party' ? (
        <DataTable title={`Outstanding ${kind}s`} rows={data.parties} onRow={(r: any) => nav(`/parties/${r.id}`)} empty={<Empty title="Nothing outstanding" />}
          totals={{ name: 'Total', balance: rs(data.total) }} cols={[
          { key: 'name', label: 'Party', render: (r: any) => <span className="font-medium">{r.name}{r.overLimit && <> <Chip tone="bad">over limit</Chip></>}</span>, text: (r: any) => r.name },
          { key: 'phone', label: 'Mobile', hideSm: true },
          { key: 'b030', label: '0-30 days', align: 'right', render: (r: any) => rs(r.buckets['0-30']), text: (r: any) => r.buckets['0-30'] },
          { key: 'b3160', label: '31-60', align: 'right', render: (r: any) => rs(r.buckets['31-60']), text: (r: any) => r.buckets['31-60'] },
          { key: 'b6190', label: '61-90', align: 'right', render: (r: any) => rs(r.buckets['61-90']), text: (r: any) => r.buckets['61-90'] },
          { key: 'b90', label: '90+', align: 'right', render: (r: any) => <span className={cx(Number(r.buckets['90+']) > 0 && 'text-bad font-semibold')}>{rs(r.buckets['90+'])}</span>, text: (r: any) => r.buckets['90+'] },
          { key: 'unadjusted', label: 'Unadjusted', align: 'right', hideSm: true, render: (r: any) => (Number(r.unadjusted) ? rs(r.unadjusted) : ''), text: (r: any) => r.unadjusted },
          { key: 'balance', label: 'Balance', align: 'right', render: (r: any) => <b>{rs(r.balance)}</b>, text: (r: any) => r.balance },
        ]} />
      ) : (
        <DataTable title={`Pending ${kind === 'customer' ? 'sales' : 'purchase'} bills`} rows={data.bills} onRow={(r: any) => nav(kind === 'customer' ? `/bills/${r.id}` : `/purchases/${r.id}`)} cols={[
          { key: 'party_name', label: 'Party' }, { key: 'doc_no', label: 'Bill', render: (r: any) => r.ref_no ? `${r.doc_no} (${r.ref_no})` : r.doc_no, text: (r: any) => r.doc_no },
          { key: 'date', label: 'Date', render: (r: any) => dmy(r.date), text: (r: any) => dmy(r.date) }, { key: 'days', label: 'Days', align: 'right' },
          { key: 'due', label: 'Due', render: (r: any) => <span className={cx(r.overdue && 'text-bad font-semibold')}>{r.due_date ? dmy(r.due_date) : '—'}{r.overdue && ' · overdue'}</span>, text: (r: any) => dmy(r.due_date) },
          { key: 'pending', label: 'Pending', align: 'right', render: (r: any) => <b>{rs(r.pending)}</b>, text: (r: any) => r.pending },
        ]} />
      )}
      <div className="text-xs text-faint mt-3">"Unadjusted" means a payment was received but not linked to a specific bill (on account). The balance column is always the true ledger balance.</div>
    </div>
  );
}

export function MoneyPage() {
  const [sp] = useSearchParams(); const toast = useToast(); const qc = useQueryClient(); const nav = useNavigate();
  const [kind, setKind] = useState<'receipt' | 'payment' | 'expense'>((sp.get('kind') as any) ?? 'receipt');
  const [party, setParty] = useState<PartyHit | null>(null);
  const [amount, setAmount] = useState(''); const [mode, setMode] = useState('cash'); const [ref, setRef] = useState(''); const [date, setDate] = useState(todayIso()); const [narr, setNarr] = useState('');
  const [alloc, setAlloc] = useState<Record<number, string>>({}); const [busy, setBusy] = useState(false); const [key, setKey] = useState(newKey);
  const [expAcc, setExpAcc] = useState(''); const [gst, setGst] = useState('0');
  const { data: s } = useQuery({ queryKey: ['settings'], queryFn: () => api('/settings') });
  const { data: accounts = [] } = useQuery({ queryKey: ['accounts'], queryFn: () => api('/accounts') });
  const { data: os } = useQuery({ queryKey: ['os-party', party?.id, kind], enabled: !!party && kind !== 'expense', queryFn: () => api(`/reports/outstanding?kind=${kind === 'receipt' ? 'customer' : 'supplier'}&partyId=${party!.id}`) });
  const { data: recent } = useQuery({ queryKey: ['vouchers', 'money', kind], queryFn: () => api(`/vouchers?type=${kind}&from=${fyStart()}&to=${todayIso()}`) });
  useEffect(() => { const pid = sp.get('party'); if (pid) api(`/parties/${pid}`).then(setParty).catch(() => {}); }, []); // eslint-disable-line
  // suggest oldest-first adjustment whenever the amount changes
  useEffect(() => {
    if (!os) return; let left = Number(amount || 0); const a: Record<number, string> = {};
    for (const b of os.bills) { if (left <= 0) break; const t = Math.min(left, Number(b.pending)); a[b.id] = t.toFixed(2); left -= t; }
    setAlloc(a);
  }, [amount, os]);
  const reset = () => { setAmount(''); setRef(''); setNarr(''); setAlloc({}); setKey(newKey()); };
  const save = async () => {
    setBusy(true);
    try {
      let v;
      if (kind === 'expense') v = await api('/expenses', { idem: key, body: { date, accountId: Number(expAcc), amount, gstRate: gst, mode, partyId: party?.id, refNo: ref, narration: narr || undefined } });
      else v = await api(kind === 'receipt' ? '/receipts' : '/payments', { idem: key, body: { date, partyId: party?.id, amount, mode, refNo: ref || undefined, narration: narr || undefined, allocations: Object.entries(alloc).filter(([, a]) => Number(a) > 0).map(([id, a]) => ({ voucherId: Number(id), amount: a })) } });
      toast('ok', `${v.doc_no} saved for ${rs(v.total)}`); qc.invalidateQueries(); reset();
    } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); }
  };
  const modes = [...(s?.payModes ?? []), ...(kind === 'expense' ? [{ code: 'credit', label: 'On credit (supplier)' }] : [])];
  return (
    <div>
      <PageHead title="Receipts, payments & expenses" />
      <div className="mb-4"><Tabs value={kind} onChange={(k) => { setKind(k); setParty(null); reset(); }} items={[{ value: 'receipt', label: 'Receive from customer' }, { value: 'payment', label: 'Pay supplier' }, { value: 'expense', label: 'Expense' }]} /></div>
      <div className="grid xl:grid-cols-[1fr_1fr] gap-4 items-start">
        <Card className="p-4 space-y-4">
          {kind === 'expense' ? (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Expense head"><Select value={expAcc} onChange={(e) => setExpAcc(e.target.value)}><option value="">Choose…</option>{accounts.filter((a: any) => a.grp === 'expense' && a.sub === 'indirect' && !['ROUND_OFF', 'STOCK_ADJ'].includes(a.code)).map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>
              <Field label="GST on bill %" hint="Input credit if the bill has GST"><Select value={gst} onChange={(e) => setGst(e.target.value)}>{['0', '5', '12', '18', '28'].map((g) => <option key={g}>{g}</option>)}</Select></Field>
            </div>
          ) : <PartyPicker kind={kind === 'receipt' ? 'customer' : 'supplier'} value={party} onChange={setParty} label={kind === 'receipt' ? 'Customer' : 'Supplier'} />}
          {kind === 'expense' && mode === 'credit' && <PartyPicker kind="supplier" value={party} onChange={setParty} label="Supplier (credit)" />}
          <div className="grid grid-cols-2 gap-3">
            <Field label={kind === 'expense' ? 'Amount before GST ₹' : 'Amount ₹'}><Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className="!text-lg !min-h-12" /></Field>
            <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-2">{modes.map((p: any) => <button key={p.code} onClick={() => setMode(p.code)} className={cx('btn !min-h-12 text-sm', mode === p.code ? 'btn-primary' : 'btn-ghost')}>{p.label}</button>)}</div>
          <div className="grid grid-cols-2 gap-3"><Field label="UTR / cheque / bill no."><Input value={ref} onChange={(e) => setRef(e.target.value)} /></Field><Field label="Narration"><Input value={narr} onChange={(e) => setNarr(e.target.value)} /></Field></div>
          <Button variant="primary" size="lg" className="w-full" loading={busy} disabled={!amount || (kind !== 'expense' && !party) || (kind === 'expense' && !expAcc)} onClick={save}>Save {kind}</Button>
        </Card>
        {kind !== 'expense' && party && (
          <Card className="p-4">
            <div className="font-semibold mb-1">Adjust against bills</div>
            <div className="text-xs text-muted mb-3">Oldest bills are filled first. Change any amount if the customer says otherwise. Anything not adjusted stays "on account".</div>
            {!os ? <Spinner /> : os.bills.length === 0 ? <div className="text-sm text-muted">No pending bills. The amount will be kept on account.</div> : os.bills.map((b: any) => (
              <div key={b.id} className="flex items-center gap-3 py-2 border-b border-line/60">
                <div className="flex-1 min-w-0"><div className="font-medium">{b.doc_no}{b.ref_no && ` · ${b.ref_no}`}</div><div className="text-xs text-muted">{dmy(b.date)} · pending {rs(b.pending)}{b.overdue && ' · overdue'}</div></div>
                <input className="field !min-h-10 w-32 text-right num" value={alloc[b.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [b.id]: e.target.value })} inputMode="decimal" aria-label={`Amount for ${b.doc_no}`} />
              </div>
            ))}
          </Card>
        )}
      </div>
      {recent && <div className="mt-6"><DataTable title={`Recent ${kind}s`} rows={recent.rows.slice(0, 50)} onRow={(r: any) => nav(`/bills/${r.id}`)} cols={[
        { key: 'doc_no', label: 'No.' }, { key: 'date', label: 'Date', render: (r: any) => dmy(r.date), text: (r: any) => dmy(r.date) }, { key: 'party_name', label: 'Party' }, { key: 'pay_mode', label: 'Mode' },
        { key: 'total', label: 'Amount', align: 'right', render: (r: any) => <span className={cx(r.status === 'cancelled' && 'line-through text-faint')}>{rs(r.total)}</span>, text: (r: any) => r.total },
      ]} /></div>}
    </div>
  );
}
