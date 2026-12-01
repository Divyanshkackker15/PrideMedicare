import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Download, FileCode2, IndianRupee, MessageCircle, Pencil, Plus, Printer, ReceiptText, Share2, ShieldCheck } from 'lucide-react';
import { api, downloadBlob, printPdf, saveFile } from '../lib/api';
import { VT, dmy, exp, fyStart, qty, rs, todayIso } from '../lib/format';
import { Button, Card, Chip, DataTable, DateRange, Empty, ErrorBox, Field, Input, Modal, PageHead, Select, Spinner, Tabs, cx, useConfirm, useToast } from '../components/ui';
import { Back, canWrite, useMe } from '../components/Shell';

export function BillsList({ type = 'sale', title = 'Sales bills' }: { type?: string; title?: string }) {
  const nav = useNavigate();
  const [from, setFrom] = useState(fyStart()); const [to, setTo] = useState(todayIso());
  const [q, setQ] = useState(''); const [status, setStatus] = useState('');
  const { data, error, refetch, isLoading } = useQuery({ queryKey: ['vouchers', type, from, to, q, status], queryFn: () => api(`/vouchers?type=${type}&from=${from}&to=${to}&q=${encodeURIComponent(q)}&status=${status}`) });
  return (
    <div>
      <PageHead title={title} sub="Search by bill number, party or supplier bill number" actions={type === 'sale' ? <Button variant="primary" onClick={() => nav('/order')}><Plus size={16} />New bill</Button> : type === 'purchase' ? <><Button onClick={() => nav('/purchases/import')}>Import file</Button><Button variant="primary" onClick={() => nav('/purchases/new')}><Plus size={16} />New purchase</Button></> : null} />
      <div className="card p-3 mb-4 flex flex-wrap gap-3 items-end">
        <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
        <Field label="Search" className="flex-1 min-w-48"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="R-000077, party name…" /></Field>
        <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="posted">Posted</option><option value="cancelled">Cancelled</option></Select></Field>
      </div>
      {error ? <ErrorBox error={error} retry={refetch} /> : isLoading ? <Spinner /> : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
            <Card className="p-3"><div className="text-xs text-muted">Bills</div><div className="text-xl font-semibold num">{data.totals.count}</div></Card>
            <Card className="p-3"><div className="text-xs text-muted">Taxable</div><div className="text-xl font-semibold num">{rs(data.totals.taxable)}</div></Card>
            <Card className="p-3"><div className="text-xs text-muted">GST</div><div className="text-xl font-semibold num">{rs(Number(data.totals.cgst) + Number(data.totals.sgst) + Number(data.totals.igst))}</div></Card>
            <Card className="p-3"><div className="text-xs text-muted">Total</div><div className="text-xl font-semibold num">{rs(data.totals.total)}</div></Card>
          </div>
          <DataTable title={`${title} ${dmy(from)} to ${dmy(to)}`} rows={data.rows} onRow={(r: any) => nav(r.vtype === 'purchase' ? `/purchases/${r.id}` : `/bills/${r.id}`)}
            empty={<Empty icon={<ReceiptText />} title="No bills in this period" />}
            totals={{ doc_no: 'Total', taxable: rs(data.totals.taxable), total: rs(data.totals.total) }}
            cols={[
              { key: 'doc_no', label: 'No.', render: (r: any) => <span className="font-semibold">{r.doc_no}{r.revision > 0 && <span className="text-faint text-xs"> (edited)</span>}</span> },
              { key: 'date', label: 'Date', render: (r: any) => dmy(r.date), text: (r: any) => dmy(r.date) },
              { key: 'party_name', label: 'Party', className: 'max-w-64 truncate' },
              ...(type === 'purchase' ? [{ key: 'ref_no', label: 'Supplier bill' }] : []),
              { key: 'taxable', label: 'Taxable', align: 'right' as const, hideSm: true, render: (r: any) => rs(r.taxable), text: (r: any) => r.taxable },
              { key: 'gst', label: 'GST', align: 'right' as const, hideSm: true, render: (r: any) => rs(Number(r.cgst) + Number(r.sgst) + Number(r.igst)), text: (r: any) => (Number(r.cgst) + Number(r.sgst) + Number(r.igst)).toFixed(2) },
              { key: 'total', label: 'Total', align: 'right' as const, render: (r: any) => <span className={cx(r.status === 'cancelled' && 'line-through text-faint')}>{rs(r.total)}</span>, text: (r: any) => r.total },
              { key: 'pending', label: 'Pending', align: 'right' as const, render: (r: any) => r.status === 'cancelled' ? <Chip tone="bad">Cancelled</Chip> : Number(r.pending) <= 0 ? <Chip tone="ok">Paid</Chip> : <span className="text-warn">{rs(r.pending)}</span>, text: (r: any) => r.status === 'cancelled' ? 'Cancelled' : r.pending },
            ]} />
        </>
      )}
    </div>
  );
}

export function BillView() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useMe();
  const confirm = useConfirm();
  const [tab, setTab] = useState<'bill' | 'pdf' | 'accounts'>(sp.get('new') ? 'pdf' : 'bill');
  const [pay, setPay] = useState(false);
  const [einv, setEinv] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const { data: v, error, refetch } = useQuery({ queryKey: ['voucher', id], queryFn: () => api(`/vouchers/${id}`) });
  if (error) return <ErrorBox error={error} retry={refetch} />;
  if (!v) return <Spinner />;
  const isSale = v.vtype === 'sale';
  const pdfPath = `/vouchers/${v.id}/pdf`;
  const hasPdf = ['sale', 'sale_return', 'purchase_return'].includes(v.vtype);

  const share = async () => {
    setBusy('share');
    try {
      const r = await api(`/vouchers/${v.id}/share`, { method: 'POST' });
      window.open(r.whatsapp, '_blank', 'noopener');
      toast('info', r.note);
    } catch (e: any) { toast('bad', e.message); } finally { setBusy(null); }
  };
  const sharePdf = async () => {
    setBusy('pdf');
    try { const b = await downloadBlob(`${pdfPath}?download=1`); const r = await saveFile(b, `${v.doc_no}.pdf`, { share: true }); if (r === 'downloaded') toast('ok', 'PDF downloaded'); }
    catch (e: any) { toast('bad', e.message); } finally { setBusy(null); }
  };
  const cancel = async () => {
    const reason = await confirm.ask({ title: `Cancel ${v.doc_no}?`, text: 'Stock and the ledger are reversed. The bill number is kept and shown as cancelled. This cannot be undone.', ok: 'Cancel bill', danger: true, reason: true });
    if (!reason) return;
    try { await api(`/vouchers/${v.id}/cancel`, { body: { reason } }); toast('ok', 'Cancelled'); qc.invalidateQueries(); refetch(); } catch (e: any) { toast('bad', e.message); }
  };

  return (
    <div>
      {confirm.node}
      <PageHead back={<Back to={isSale ? '/bills' : v.vtype === 'purchase' ? '/purchases' : '/money'} label="Back" />}
        title={<span className="flex items-center gap-3 flex-wrap">{v.doc_no}{v.status === 'cancelled' ? <Chip tone="bad">Cancelled</Chip> : Number(v.pending) <= 0 ? <Chip tone="ok">Paid</Chip> : ['sale', 'purchase'].includes(v.vtype) ? <Chip tone="warn">{rs(v.pending)} pending</Chip> : null}{v.einv_status === 'generated' && <Chip tone="accent">IRN</Chip>}</span>}
        sub={`${VT[v.vtype]} · ${dmy(v.date)} · ${v.party_name ?? ''}${v.ref_no ? ` · ref ${v.ref_no}` : ''} · by ${v.created_by_name ?? ''}`}
        actions={hasPdf && <>
          <Button onClick={() => printPdf(pdfPath).catch((e) => toast('bad', e.message))}><Printer size={16} />Print</Button>
          <Button loading={busy === 'pdf'} onClick={sharePdf}><Download size={16} />PDF</Button>
          {isSale && canWrite(me) && <Button loading={busy === 'share'} onClick={share}><MessageCircle size={16} />WhatsApp</Button>}
          {isSale && v.status === 'posted' && Number(v.pending) > 0 && canWrite(me) && <Button variant="primary" onClick={() => setPay(true)}><IndianRupee size={16} />Receive payment</Button>}
        </>} />

      {v.status === 'cancelled' && <div className="card border-bad/40 p-3 mb-4 text-sm">Cancelled by {v.cancelled_by_name} on {dmy(String(v.cancelled_at).slice(0, 10))}: {v.cancel_reason}</div>}

      <div className="mb-4"><Tabs value={tab} onChange={setTab} items={[{ value: 'bill', label: 'Details' }, ...(hasPdf ? [{ value: 'pdf' as const, label: 'Print preview' }] : []), { value: 'accounts', label: 'Accounts entry' }]} /></div>

      {tab === 'pdf' && hasPdf && (
        <div className="card overflow-hidden">
          <iframe title="Bill PDF" src={`/api${pdfPath}#view=FitH`} className="w-full h-[78dvh] bg-white" />
          <div className="p-3 text-xs text-muted border-t border-line">If the preview is blank on iPad, tap PDF above and choose Print from the share sheet.</div>
        </div>
      )}

      {tab === 'bill' && (
        <div className="grid xl:grid-cols-[1fr_340px] gap-4 items-start">
          <div className="card overflow-hidden">
            <div className="scroll-x">
              <table className="tbl">
                <thead><tr><th>#</th><th>Item</th><th>Batch</th><th>Exp</th><th className="r">Qty</th><th className="r">Free</th><th className="r">MRP</th><th className="r">Rate</th><th className="r">Disc%</th><th className="r">GST%</th><th className="r">Amount</th></tr></thead>
                <tbody>{v.lines.map((l: any) => (
                  <tr key={l.id}><td>{l.line_no}</td><td className="font-medium">{l.name} <span className="text-faint text-xs">{l.packing}</span></td><td>{l.batch_no}</td><td>{exp(l.expiry)}</td><td className="r num">{qty(l.qty)}</td><td className="r num">{qty(l.free)}</td><td className="r num">{l.mrp ?? ''}</td><td className="r num">{l.rate}</td><td className="r num">{Number(l.disc_pct)}</td><td className="r num">{Number(l.gst_rate)}</td><td className="r num font-semibold">{rs(l.amount)}</td></tr>
                ))}</tbody>
              </table>
            </div>
            {v.lines.length === 0 && <div className="p-5 text-muted text-sm">{v.narration ?? 'No item lines (money voucher).'}</div>}
          </div>
          <div className="space-y-4">
            <Card className="p-4 space-y-1 text-sm">
              {[['Sub total', v.sub_total], ['Scheme discount', v.sch_discount], [`Cash discount ${Number(v.cash_disc_pct)}%`, v.cash_discount], ['Taxable', v.taxable], ...(v.inter_state ? [['IGST', v.igst]] : [['CGST', v.cgst], ['SGST', v.sgst]]), ['Round off', v.round_off]].map(([k, val]: any) => (
                <div key={k} className="flex justify-between"><span className="text-muted">{k}</span><span className="num">{rs(val)}</span></div>
              ))}
              <div className="flex justify-between text-lg font-semibold border-t border-line pt-2 mt-2"><span>Total</span><span className="num">{rs(v.total)}</span></div>
            </Card>
            {(v.payments.length > 0 || v.adjustedAgainst.length > 0) && (
              <Card className="p-4 text-sm">
                <div className="font-semibold mb-2">{v.payments.length ? 'Payments against this bill' : 'Adjusted against'}</div>
                {[...v.payments, ...v.adjustedAgainst].map((a: any, i: number) => <button key={i} onClick={() => nav(`/bills/${a.id}`)} className={cx('w-full flex justify-between py-1.5 hover:text-accent', !a.active && 'line-through text-faint')}><span>{a.doc_no} · {dmy(a.date)}</span><span className="num">{rs(a.amount)}</span></button>)}
              </Card>
            )}
            {v.revisions.length > 0 && <Card className="p-4 text-sm"><div className="font-semibold mb-2">Edit history</div>{v.revisions.map((r: any) => <div key={r.revision} className="py-1 text-muted">Version {r.revision + 1} replaced on {dmy(String(r.at).slice(0, 10))} by {r.user_name}: {r.reason}</div>)}</Card>}
            {v.status === 'posted' && me.role === 'owner' && (
              <Card className="p-4 grid gap-2">
                {isSale && <Button onClick={() => nav(`/bills/${v.id}/edit`)}><Pencil size={16} />Edit bill</Button>}
                {isSale && <Button onClick={() => setEinv(true)}><ShieldCheck size={16} />E-invoice (IRN)</Button>}
                <Button variant="danger" onClick={cancel}><Ban size={16} />Cancel {VT[v.vtype].toLowerCase()}</Button>
              </Card>
            )}
          </div>
        </div>
      )}

      {tab === 'accounts' && (
        <DataTable title={`Accounts entry ${v.doc_no}`} rows={v.journal} exportable={false} cols={[
          { key: 'account_name', label: 'Account', render: (r: any) => <>{r.account_name}{r.party_name && <span className="text-muted"> · {r.party_name}</span>}{r.reversal && <Chip tone="warn">reversal</Chip>}</> },
          { key: 'debit', label: 'Debit', align: 'right', render: (r: any) => (Number(r.debit) ? rs(r.debit) : '') },
          { key: 'credit', label: 'Credit', align: 'right', render: (r: any) => (Number(r.credit) ? rs(r.credit) : '') },
        ]} />
      )}

      <ReceivePayment open={pay} onClose={() => setPay(false)} bill={v} onDone={() => { setPay(false); qc.invalidateQueries(); refetch(); }} />
      <EinvoiceModal open={einv} onClose={() => setEinv(false)} id={v.id} onDone={() => { setEinv(false); refetch(); }} />
    </div>
  );
}

function ReceivePayment({ open, onClose, bill, onDone }: any) {
  const toast = useToast();
  const { data: s } = useQuery({ queryKey: ['settings'], queryFn: () => api('/settings') });
  const [amount, setAmount] = useState(''); const [mode, setMode] = useState('cash'); const [ref, setRef] = useState(''); const [date, setDate] = useState(todayIso()); const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const a = amount || bill.pending;
      await api('/receipts', { body: { date, partyId: bill.party_id, amount: a, mode, refNo: ref || undefined, allocations: [{ voucherId: bill.id, amount: Math.min(Number(a), Number(bill.pending)).toFixed(2) }] } });
      toast('ok', `Payment of ${rs(a)} recorded`); onDone();
    } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={`Receive payment · ${bill.doc_no}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={go}>Save receipt</Button></>}>
      <div className="grid gap-4">
        <div className="text-sm text-muted">Pending on this bill: <b className="text-ink">{rs(bill.pending)}</b>. A smaller amount is a part payment; the rest stays outstanding.</div>
        <div className="grid grid-cols-2 gap-3"><Field label="Amount ₹"><Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={bill.pending} inputMode="decimal" autoFocus /></Field><Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field></div>
        <div className="grid grid-cols-3 gap-2">{(s?.payModes ?? []).map((p: any) => <button key={p.code} onClick={() => setMode(p.code)} className={cx('btn !min-h-12 text-sm', mode === p.code ? 'btn-primary' : 'btn-ghost')}>{p.label}</button>)}</div>
        {mode !== 'cash' && <Field label="UTR / cheque / reference"><Input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>}
      </div>
    </Modal>
  );
}

function EinvoiceModal({ open, onClose, id, onDone }: any) {
  const toast = useToast();
  const { data } = useQuery({ queryKey: ['einv', id], queryFn: () => api(`/einvoice/${id}`), enabled: open });
  const [irn, setIrn] = useState(''); const [ack, setAck] = useState(''); const [busy, setBusy] = useState(false);
  const gen = async () => { setBusy(true); try { await api(`/einvoice/${id}/generate`, { method: 'POST' }); toast('ok', 'IRN generated'); onDone(); } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); } };
  const record = async () => { setBusy(true); try { await api(`/einvoice/${id}/record`, { body: { irn, ackNo: ack } }); toast('ok', 'IRN recorded'); onDone(); } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); } };
  const dl = () => { const b = new Blob([JSON.stringify([data.json], null, 2)], { type: 'application/json' }); saveFile(b, `einvoice-${data.json.DocDtls.No}.json`); };
  return (
    <Modal open={open} onClose={onClose} title="E-invoice (IRN)" wide>
      {!data ? <Spinner /> : (
        <div className="space-y-4 text-sm">
          <p className="text-muted">E-invoicing is required only when the business's annual turnover is above the government limit. No e-invoice provider (GSP) is connected yet, so this app does not send anything to the government by itself and never shows a fake IRN.</p>
          {data.problems.length > 0 ? <div className="card border-warn/50 p-3"><div className="font-semibold text-warn mb-1">Fix before e-invoicing</div><ul className="list-disc pl-5 space-y-0.5">{data.problems.map((p: string) => <li key={p}>{p}</li>)}</ul></div> : <Chip tone="ok">All checks passed</Chip>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={dl}><FileCode2 size={16} />Download e-invoice JSON (IRP schema 1.1)</Button>
            <Button variant="primary" loading={busy} onClick={gen} disabled={data.problems.length > 0}><Share2 size={16} />Generate IRN via provider</Button>
          </div>
          <div className="card p-3">
            <div className="font-semibold mb-2">Already generated on the IRP portal? Record it here</div>
            <div className="grid md:grid-cols-[2fr_1fr_auto] gap-2 items-end">
              <Field label="IRN (64 characters)"><Input value={irn} onChange={(e) => setIrn(e.target.value.trim())} /></Field>
              <Field label="Ack. no."><Input value={ack} onChange={(e) => setAck(e.target.value.trim())} inputMode="numeric" /></Field>
              <Button loading={busy} onClick={record} disabled={irn.length !== 64}>Record</Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function OrdersList() {
  const nav = useNavigate();
  const [status, setStatus] = useState('draft');
  const { data = [], isLoading } = useQuery({ queryKey: ['orders', status], queryFn: () => api(`/orders?status=${status === 'all' ? '' : status}`) });
  return (
    <div>
      <PageHead title="Orders" sub="Orders taken on any device. They become bills only when you press Make bill." actions={<Button variant="primary" onClick={() => nav('/order')}><Plus size={16} />New order</Button>} />
      <div className="mb-4"><Tabs value={status} onChange={setStatus} items={[{ value: 'draft', label: 'Open' }, { value: 'invoiced', label: 'Billed' }, { value: 'cancelled', label: 'Cancelled' }, { value: 'all', label: 'All' }]} /></div>
      {isLoading ? <Spinner /> : (
        <DataTable title="Orders" rows={data} onRow={(r: any) => nav(r.invoice_id ? `/bills/${r.invoice_id}` : `/order/${r.id}`)} empty={<Empty title="No orders" text="Tap New order when a customer calls." />} cols={[
          { key: 'number', label: 'Order', render: (r: any) => <span className="font-semibold">{r.number}</span> },
          { key: 'date', label: 'Date', render: (r: any) => dmy(r.date), text: (r: any) => dmy(r.date) },
          { key: 'party_name', label: 'Customer', render: (r: any) => r.party_name ?? <span className="text-faint">not chosen</span> },
          { key: 'items', label: 'Items', align: 'right' },
          { key: 'source_device', label: 'Device', hideSm: true },
          { key: 'status', label: 'Status', render: (r: any) => <Chip tone={r.status === 'invoiced' ? 'ok' : r.status === 'cancelled' ? 'bad' : 'accent'}>{r.status === 'invoiced' ? `billed ${r.invoice_no}` : r.status}</Chip>, text: (r: any) => r.status },
        ]} />
      )}
    </div>
  );
}
