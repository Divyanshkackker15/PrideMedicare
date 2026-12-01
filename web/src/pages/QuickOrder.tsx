import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, Check, CloudUpload, FileDown, Minus, Package, Plus, ReceiptText, Trash2, X } from 'lucide-react';
import { api, ApiError, newKey, uuid } from '../lib/api';
import { dropLocal, getLocal, putLocal, syncDraft, type Draft, type DraftLine } from '../lib/drafts';
import { exp, qty, rs } from '../lib/format';
import { PartyPicker, ProductSearch, type PartyHit, type ProductHit } from '../components/Pickers';
import { Button, Chip, Field, Input, Modal, Select, Spinner, cx, useToast } from '../components/ui';
import { canWrite, useMe } from '../components/Shell';

/** Quick Order: the phone-call workflow. Also the fastest way to make a bill (Make bill). */
export default function QuickOrder({ revise }: { revise?: boolean }) {
  const { id: routeId } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useMe();
  const [id] = useState(() => (revise ? '' : routeId ?? uuid()));
  const [party, setParty] = useState<PartyHit | null>(null);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [notes, setNotes] = useState('');
  const [version, setVersion] = useState<number | undefined>(undefined);
  const [number, setNumber] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('new');
  const [loaded, setLoaded] = useState(!routeId);
  const [saving, setSaving] = useState<null | 'save' | 'bill'>(null);
  const [savedState, setSavedState] = useState<'idle' | 'local' | 'synced'>('idle');
  const [billOpen, setBillOpen] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const dirty = useRef(false);

  // load: an existing order from the server (or a bill to revise), plus any unsent local copy
  useEffect(() => {
    if (!routeId) return;
    (async () => {
      try {
        if (revise) {
          const v = await api(`/vouchers/${routeId}`);
          const p = await api(`/parties/${v.party_id}`);
          setParty({ ...p, balance: p.balance }); setNumber(v.doc_no); setStatus('revise');
          setLines(v.lines.map((l: any) => ({ productId: l.product_id, name: l.name, packing: l.packing, qty: String(Number(l.qty)), free: String(Number(l.free)), rate: l.rate, discPct: String(Number(l.disc_pct)), gstRate: l.gst_rate, mrp: l.mrp, batchId: l.batch_id, batchNo: l.batch_no })));
        } else {
          const local = getLocal(routeId);
          const o = await api(`/orders/${routeId}`).catch((e) => { if (local) return null; throw e; });
          if (o) {
            setVersion(o.version); setNumber(o.number); setStatus(o.status); setNotes(o.notes ?? '');
            if (o.party_id) setParty(await api(`/parties/${o.party_id}`));
            setLines(o.lines.map((l: any) => ({ productId: l.product_id, name: l.name, packing: l.packing, qty: String(Number(l.qty)), free: String(Number(l.free)), rate: l.rate ?? l.sale_rate ?? '', discPct: String(Number(l.disc_pct)), gstRate: l.gst_rate, mrp: l.mrp, sellable: l.sellable, batchId: l.batch_id, batchNo: l.batch_no })));
          }
          if (local && !local.synced) { setLines(local.lines); setNotes(local.notes ?? ''); toast('info', 'Unsent changes from this device were restored.'); }
        }
      } catch (e: any) { toast('bad', e.message); }
      setLoaded(true);
      if ((loc.state as any)?.openBill) setBillOpen(true);
    })();
  }, [routeId]); // eslint-disable-line

  // autosave to this device on every change (nothing is lost if the browser closes or the network drops)
  useEffect(() => {
    if (!loaded || revise || !dirty.current) return;
    putLocal({ id, version, partyId: party?.id ?? null, partyName: party?.name, notes, lines, savedAt: Date.now(), synced: false });
    setSavedState('local');
  }, [lines, party, notes]); // eslint-disable-line
  const touch = () => { dirty.current = true; };

  const add = (p: ProductHit) => {
    touch();
    setLines((ls) => {
      const i = ls.findIndex((l) => l.productId === p.id && !l.batchId);
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: String(Number(l.qty || 0) + 1) } : l));
      // editing a posted bill needs a definite batch: take the earliest-expiring batch that has stock
      const b = revise ? p.batches.find((x) => !x.expired && Number(x.stock) > 0) : undefined;
      if (revise && !b) { toast('bad', `${p.name} has no sellable batch`); return ls; }
      return [...ls, { productId: p.id, name: p.name, packing: p.packing, qty: '1', free: '0', rate: b?.sale_rate ?? p.sale_rate ?? '', discPct: '0', gstRate: p.gst_rate, mrp: b?.mrp ?? p.mrp, sellable: b ? b.stock : p.sellable, batchId: b?.id ?? null, batchNo: b?.batch_no ?? null }];
    });
    if (Number(p.sellable) <= 0) toast('bad', `${p.name} is out of stock. It is added to the order, but a bill needs stock.`);
  };
  const upd = (i: number, k: keyof DraftLine, v: any) => { touch(); setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l))); };
  const del = (i: number) => { touch(); setLines((ls) => ls.filter((_, j) => j !== i)); };

  // exact totals from the server's calculation engine (same as the final bill)
  const calcKey = JSON.stringify({ p: party?.id, cd: party?.default_cash_disc, l: lines.map((l) => [l.qty, l.free, l.rate, l.discPct, l.gstRate]) });
  const { data: calc } = useQuery({ queryKey: ['calc', calcKey], enabled: lines.length > 0, placeholderData: (p) => p,
    queryFn: () => api('/calc', { idem: false, body: { partyId: party?.id, cashDiscPct: party?.default_cash_disc ?? 0, lines: lines.map((l) => ({ qty: l.qty || 0, free: l.free || 0, rate: l.rate || 0, discPct: l.discPct || 0, gstRate: l.gstRate })) } }) });

  const problems = useMemo(() => {
    const out: string[] = [];
    lines.forEach((l) => { if (!l.rate || Number(l.rate) <= 0) out.push(`${l.name}: enter the rate`); if (l.sellable !== undefined && Number(l.qty) + Number(l.free) > Number(l.sellable)) out.push(`${l.name}: only ${qty(l.sellable)} in stock`); });
    return out;
  }, [lines]);

  const save = async (andBill = false) => {
    if (!lines.length) return toast('bad', 'Add at least one medicine');
    setSaving(andBill ? 'bill' : 'save');
    const d: Draft = { id, version, partyId: party?.id ?? null, partyName: party?.name, notes, lines, status: 'draft', savedAt: Date.now(), synced: false };
    const r = await syncDraft(d);
    setSaving(null);
    if (!r.ok) {
      if (r.conflict) { setConflict(r.error); return; }
      toast(r.offline ? 'info' : 'bad', r.error); if (r.offline) setSavedState('local'); return;
    }
    setVersion(r.order.version); setNumber(r.order.number); setStatus(r.order.status); setSavedState('synced'); dirty.current = false;
    qc.invalidateQueries({ queryKey: ['orders'] });
    if (!andBill) toast('ok', `Order ${r.order.number} saved. It is now on every device.`);
    if (!routeId) nav(`/order/${id}`, { replace: true, state: { openBill: andBill } }); // new screen instance: carries the next step
    else if (andBill) setBillOpen(true);
  };

  const saveRevision = async () => {
    const reason = prompt('Reason for editing this bill (kept in the history):');
    if (!reason) return;
    setSaving('bill');
    try {
      await api(`/sales/${routeId}`, { method: 'PUT', body: { partyId: party?.id, reason, lines: lines.map((l) => ({ productId: l.productId, batchId: l.batchId, qty: l.qty, free: l.free, rate: l.rate, discPct: l.discPct })) } });
      toast('ok', `Bill ${number} updated`); nav(`/bills/${routeId}`);
    } catch (e: any) { toast('bad', e.message); } finally { setSaving(null); }
  };

  if (!loaded) return <Spinner />;
  const closed = status === 'invoiced' || status === 'cancelled';
  const readOnly = closed || !canWrite(me);

  return (
    <div className="pb-40 lg:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight">{revise ? `Edit bill ${number}` : number ? `Order ${number}` : 'New order'}</h1>
          <div className="text-sm text-muted flex items-center gap-2 mt-1">
            {revise ? 'Changes keep the same bill number. The old version is kept in the history.' : status === 'invoiced' ? <Chip tone="ok">Billed</Chip> : status === 'cancelled' ? <Chip tone="bad">Cancelled</Chip>
              : savedState === 'synced' ? <><Check size={14} className="text-ok" />Saved to the business account</> : savedState === 'local' ? <><CloudUpload size={14} className="text-warn" />Kept on this device, not saved yet</> : 'Draft: does not change stock or accounts'}
          </div>
        </div>
        {number && !revise && <Button onClick={() => window.open(`/api/orders/${id}/pdf`, '_blank')}><FileDown size={16} />Order PDF</Button>}
      </div>

      <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] gap-5 items-start">
        <div className="space-y-4 min-w-0">
          <section className="card p-4">
            <div className="label">Customer</div>
            {readOnly || revise ? (party ? <div className="font-semibold text-lg">{party.name}</div> : <div className="text-muted">No customer</div>) : <PartyPicker value={party} onChange={(p) => { touch(); setParty(p); }} big />}
            {party?.credit_limit && Number(party.balance) > Number(party.credit_limit) && <div className="mt-2 text-sm text-warn flex gap-2"><AlertTriangle size={16} />Over the credit limit of {rs(party.credit_limit)}</div>}
          </section>

          {!readOnly && (
            <section className="sticky top-16 lg:top-4 z-20">
              <ProductSearch onPick={add} big autoFocus={!routeId} />
            </section>
          )}

          <section className="space-y-2.5">
            <AnimatePresence initial={false}>
              {lines.map((l, i) => {
                const over = l.sellable !== undefined && Number(l.qty) + Number(l.free) > Number(l.sellable);
                const c = calc?.lines?.[i];
                return (
                  <motion.div key={`${l.productId}-${i}`} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20 }} className={cx('card p-3.5', over && 'border-warn/50')}>
                    <div className="flex items-start gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold leading-tight">{l.name} <span className="text-muted text-sm font-normal">{l.packing}</span></div>
                        <div className="text-xs text-muted mt-1 flex flex-wrap gap-x-3 gap-y-1">
                          {l.mrp && <span>MRP {rs(l.mrp)}</span>}<span>GST {Number(l.gstRate)}%</span>
                          {l.batchNo ? <span>Batch {l.batchNo}</span> : <span>Batch: earliest expiry first</span>}
                          {l.sellable !== undefined && <span className={cx(over ? 'text-warn font-semibold' : Number(l.sellable) <= 0 ? 'text-bad' : 'text-ok')}>{Number(l.sellable) <= 0 ? 'Out of stock' : `${qty(l.sellable)} in stock`}</span>}
                        </div>
                      </div>
                      {!readOnly && <button onClick={() => del(i)} className="btn btn-ghost !min-h-10 !px-2.5" aria-label={`Remove ${l.name}`}><Trash2 size={16} /></button>}
                    </div>
                    <div className="mt-3 grid grid-cols-2 sm:grid-cols-[1.4fr_.8fr_1fr_.8fr_1fr] gap-2 items-end">
                      <div className="col-span-2 sm:col-span-1">
                        <span className="label">Quantity</span>
                        <div className="flex items-center gap-1.5">
                          <button disabled={readOnly} onClick={() => upd(i, 'qty', String(Math.max(0, Number(l.qty || 0) - 1)))} className="btn btn-ghost !min-h-12 !w-12 !px-0" aria-label="Less"><Minus size={18} /></button>
                          <input disabled={readOnly} value={l.qty} onChange={(e) => upd(i, 'qty', e.target.value.replace(/[^0-9.]/g, ''))} inputMode="decimal" className="field !min-h-12 text-center text-lg font-semibold num" aria-label="Quantity" />
                          <button disabled={readOnly} onClick={() => upd(i, 'qty', String(Number(l.qty || 0) + 1))} className="btn btn-ghost !min-h-12 !w-12 !px-0" aria-label="More"><Plus size={18} /></button>
                        </div>
                      </div>
                      <label><span className="label">Free</span><input disabled={readOnly} value={l.free} onChange={(e) => upd(i, 'free', e.target.value.replace(/[^0-9.]/g, ''))} inputMode="decimal" className="field num !min-h-12" /></label>
                      <label><span className="label">Rate ₹</span><input disabled={readOnly} value={l.rate} onChange={(e) => upd(i, 'rate', e.target.value.replace(/[^0-9.]/g, ''))} inputMode="decimal" className="field num !min-h-12" /></label>
                      <label><span className="label">Disc %</span><input disabled={readOnly} value={l.discPct} onChange={(e) => upd(i, 'discPct', e.target.value.replace(/[^0-9.]/g, ''))} inputMode="decimal" className="field num !min-h-12" /></label>
                      <div className="text-right"><span className="label">Amount</span><div className="min-h-12 grid items-center text-lg font-semibold num">{c ? rs(c.amount) : '—'}</div></div>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
            {!lines.length && (
              <div className="card p-10 text-center text-muted">
                <Package className="mx-auto mb-2 text-accent" />Search above and tap a medicine to add it.<div className="text-xs mt-1 text-faint">Tapping the same medicine again adds one more.</div>
              </div>
            )}
          </section>

          {!revise && <Field label="Note for this order (optional)"><Input disabled={readOnly} value={notes} onChange={(e) => { touch(); setNotes(e.target.value); }} placeholder="e.g. deliver tomorrow morning" /></Field>}
        </div>

        {/* summary: sticky panel on iPad/desktop, fixed bar on phones */}
        <aside className="lg:sticky lg:top-6">
          <div className="card p-4 hidden lg:block">
            <Totals calc={calc} count={lines.length} />
            {problems.length > 0 && <ul className="mt-3 text-xs text-warn space-y-1">{problems.slice(0, 4).map((p) => <li key={p} className="flex gap-1.5"><AlertTriangle size={13} className="shrink-0 mt-0.5" />{p}</li>)}</ul>}
            {!readOnly && <Actions revise={revise} saving={saving} disabled={!lines.length} onSave={() => save(false)} onBill={() => (revise ? saveRevision() : save(true))} billBlocked={!party || problems.length > 0} />}
            {status === 'invoiced' && <Button variant="primary" className="w-full mt-3" onClick={async () => { const o = await api(`/orders/${id}`); nav(`/bills/${o.invoice_id}`); }}><ReceiptText size={16} />Open the bill</Button>}
          </div>
        </aside>
      </div>

      <div className="lg:hidden fixed inset-x-0 bottom-16 z-30 glass border-t border-line px-4 py-3 no-print">
        <div className="flex items-center justify-between gap-3 max-w-xl mx-auto">
          <div><div className="text-xs text-muted">{lines.length} item(s)</div><div className="text-xl font-semibold num">{calc ? rs(calc.total) : rs(0)}</div></div>
          {!readOnly ? (
            <div className="flex gap-2">
              {!revise && <Button loading={saving === 'save'} disabled={!lines.length} onClick={() => save(false)}>Save</Button>}
              <Button variant="primary" loading={saving === 'bill'} disabled={!lines.length || !party || problems.length > 0} onClick={() => (revise ? saveRevision() : save(true))}><ReceiptText size={16} />{revise ? 'Update bill' : 'Make bill'}</Button>
            </div>
          ) : status === 'invoiced' ? <Button variant="primary" onClick={async () => { const o = await api(`/orders/${id}`); nav(`/bills/${o.invoice_id}`); }}>Open bill</Button> : null}
        </div>
      </div>

      <MakeBill open={billOpen} onClose={() => setBillOpen(false)} orderId={id} party={party} total={calc?.total} onDone={(billId) => { dropLocal(id); qc.invalidateQueries(); nav(`/bills/${billId}?new=1`); }} />
      <Modal open={!!conflict} onClose={() => setConflict(null)} title="Changed on another device"
        footer={<><Button onClick={() => setConflict(null)}>Keep editing</Button><Button variant="primary" onClick={() => { dropLocal(id); location.reload(); }}>Load the latest version</Button></>}>
        <p className="text-muted">{conflict} Your changes on this device are still kept until you choose.</p>
      </Modal>
    </div>
  );
}

function Totals({ calc, count }: { calc: any; count: number }) {
  const row = (k: string, v: any, strong?: boolean) => <div className={cx('flex justify-between py-1', strong ? 'text-lg font-semibold' : 'text-sm')}><span className={strong ? '' : 'text-muted'}>{k}</span><span className="num">{v}</span></div>;
  if (!calc || !count) return <div className="text-muted text-sm">Totals appear here as you add medicines.</div>;
  return (
    <div>
      {row('Items', count)}
      {row('Sub total', rs(calc.subTotal))}
      {Number(calc.cashDiscount) > 0 && row(`Cash discount ${Number(calc.cashDiscPct)}%`, `− ${rs(calc.cashDiscount)}`)}
      {row('Taxable', rs(calc.taxable))}
      {calc.interState ? row('IGST', rs(calc.igst)) : <>{row('CGST', rs(calc.cgst))}{row('SGST', rs(calc.sgst))}</>}
      {Number(calc.roundOff) !== 0 && row('Round off', rs(calc.roundOff))}
      <div className="border-t border-line my-2" />
      {row('Total', rs(calc.total), true)}
    </div>
  );
}

function Actions({ revise, saving, disabled, onSave, onBill, billBlocked }: { revise?: boolean; saving: any; disabled: boolean; onSave: () => void; onBill: () => void; billBlocked: boolean }) {
  return (
    <div className="grid gap-2 mt-4">
      <Button variant="primary" size="lg" loading={saving === 'bill'} disabled={disabled || billBlocked} onClick={onBill}><ReceiptText size={18} />{revise ? 'Update bill' : 'Make bill now'}</Button>
      {!revise && <Button size="lg" loading={saving === 'save'} disabled={disabled} onClick={onSave}><CloudUpload size={18} />Save order</Button>}
      {!revise && <div className="text-xs text-faint text-center">Saving an order does not reduce stock or post accounts.</div>}
    </div>
  );
}

function MakeBill({ open, onClose, orderId, party, total, onDone }: { open: boolean; onClose: () => void; orderId: string; party: PartyHit | null; total?: string; onDone: (id: number) => void }) {
  const toast = useToast();
  const [series, setSeries] = useState('');
  const [mode, setMode] = useState('credit');
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState<string | null>(null);
  const [key] = useState(newKey);
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: () => api('/settings') });
  useEffect(() => { if (open) { setSeries(party?.default_series ?? ''); setAmount(''); setOver(null); } }, [open]); // eslint-disable-line
  const go = async (allowOverLimit = false) => {
    setBusy(true);
    try {
      const payment = mode !== 'credit' && Number(amount || total) > 0 ? { amount: amount || total, mode, refNo: ref || undefined } : null;
      const r = await api(`/orders/${orderId}/convert`, { idem: key + (allowOverLimit ? 'o' : ''), body: { series: series || undefined, payment, allowOverLimit } });
      toast('ok', r.alreadyInvoiced ? `Already billed as ${r.invoice.doc_no}` : `Bill ${r.invoice.doc_no} created`);
      onDone(r.invoice.id);
    } catch (e: any) {
      if (e instanceof ApiError && e.details?.code === 'CREDIT_LIMIT') setOver(e.message); else toast('bad', e.message);
    } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Make bill"
      footer={<><Button onClick={onClose}>Back</Button>{over ? <Button variant="danger" loading={busy} onClick={() => go(true)}>Bill anyway (owner)</Button> : <Button variant="primary" loading={busy} onClick={() => go()}><Check size={16} />Create bill {total ? rs(total) : ''}</Button>}</>}>
      <div className="space-y-4">
        <div className="text-sm text-muted">This creates the GST bill, reduces stock (earliest expiry batches first) and updates {party?.name ?? 'the customer'}'s ledger.</div>
        <Field label="Bill series"><Select value={series} onChange={(e) => setSeries(e.target.value)}>
          <option value="">{party?.default_series ? `Customer default (${party.default_series})` : 'Default'}</option>
          {(settings?.series?.sale ?? []).map((s: any) => <option key={s.code} value={s.code}>{s.code} — {s.label}</option>)}
        </Select></Field>
        <div>
          <span className="label">Payment</span>
          <div className="grid grid-cols-3 gap-2">
            {[['credit', 'On credit'], ...((settings?.payModes ?? []).map((p: any) => [p.code, p.label]))].map(([c, l]: any) => (
              <button key={c} onClick={() => setMode(c)} className={cx('btn !min-h-12 text-sm', mode === c ? 'btn-primary' : 'btn-ghost')}>{l}</button>
            ))}
          </div>
        </div>
        {mode !== 'credit' && <div className="grid grid-cols-2 gap-3">
          <Field label="Amount received ₹" hint="Leave empty for the full amount"><Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder={total} /></Field>
          <Field label="UTR / cheque no."><Input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
        </div>}
        {over && <div className="card border-warn/50 p-3 text-sm text-warn flex gap-2"><AlertTriangle size={16} className="shrink-0" />{over}</div>}
      </div>
    </Modal>
  );
}
export { X };
