import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Search, UserPlus, Package, AlertTriangle } from 'lucide-react';
import { api } from '../lib/api';
import { exp, qty, rs } from '../lib/format';
import { Button, Chip, Field, Input, Modal, Select, Textarea, cx, useToast } from './ui';

export interface ProductHit { id: number; name: string; packing: string | null; generic: string | null; company: string | null; hsn: string | null; gst_rate: string; mrp: string | null; sale_rate: string | null; barcode: string | null; image_file_id: number | null; min_stock: string;
  sellable: string; totalStock: string; batches: { id: number; batch_no: string; expiry: string | null; mrp: string | null; sale_rate: string | null; stock: string; expired: boolean; near: boolean }[] }

function useDebounced<T>(v: T, ms = 160) { const [d, setD] = useState(v); useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]); return d; }

export function ProductSearch({ onPick, autoFocus, placeholder = 'Search medicine, salt, code or scan barcode', big }: { onPick: (p: ProductHit) => void; autoFocus?: boolean; placeholder?: string; big?: boolean }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const dq = useDebounced(q);
  const ref = useRef<HTMLInputElement>(null);
  const { data = [], isFetching } = useQuery({ queryKey: ['psearch', dq], queryFn: () => api<ProductHit[]>(`/search/products?q=${encodeURIComponent(dq)}`), enabled: open, staleTime: 5000 });
  useEffect(() => setHi(0), [dq]);
  const pick = (p: ProductHit) => { onPick(p); setQ(''); setOpen(false); setTimeout(() => ref.current?.focus(), 30); };
  return (
    <div className="relative">
      <div className="relative">
        <Search size={big ? 22 : 18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
        <input ref={ref} autoFocus={autoFocus} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 180)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, data.length - 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
            if (e.key === 'Enter' && data[hi]) { e.preventDefault(); pick(data[hi]); }
          }}
          placeholder={placeholder} aria-label="Search products" autoComplete="off" enterKeyHint="search"
          className={cx('field pl-11', big && '!min-h-14 !text-lg !rounded-2xl')} />
      </div>
      {open && (
        <div className="absolute z-50 mt-2 inset-x-0 card shadow-2xl max-h-[min(60dvh,460px)] overflow-y-auto overscroll-contain">
          {isFetching && !data.length && <div className="p-4 text-sm text-muted">Searching…</div>}
          {!isFetching && !data.length && <div className="p-4 text-sm text-muted">No product found. Add it under Products.</div>}
          {data.map((p, i) => {
            const sell = Number(p.sellable), near = p.batches.some((b) => b.near && Number(b.stock) > 0), expd = p.batches.some((b) => b.expired && Number(b.stock) > 0);
            return (
              <button key={p.id} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)} onMouseEnter={() => setHi(i)}
                className={cx('w-full text-left px-4 py-3 flex items-center gap-3 border-b border-line/60 last:border-0 min-h-16', i === hi && 'bg-surface2')}>
                <div className="w-11 h-11 rounded-xl overflow-hidden bg-surface2 shrink-0 grid place-items-center">
                  {p.image_file_id ? <img src={`/api/files/${p.image_file_id}`} alt="" className="w-full h-full object-cover" loading="lazy" /> : <Package size={18} className="text-faint" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold truncate">{p.name} <span className="text-muted font-normal text-sm">{p.packing}</span></div>
                  <div className="text-xs text-muted truncate">{[p.generic, p.company].filter(Boolean).join(' · ') || `HSN ${p.hsn ?? '—'} · GST ${Number(p.gst_rate)}%`}</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="num text-sm font-semibold">{p.sale_rate ? rs(p.sale_rate) : '—'}</div>
                  <div className="flex gap-1 justify-end mt-1">
                    {expd && <Chip tone="bad">expired stock</Chip>}
                    {near && <Chip tone="warn">near expiry</Chip>}
                    <Chip tone={sell <= 0 ? 'bad' : sell <= Number(p.min_stock) ? 'warn' : 'ok'}>{sell <= 0 ? 'Out of stock' : `${qty(sell)} in stock`}</Chip>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export interface PartyHit { id: number; name: string; kind: string; phone: string | null; city: string | null; gstin: string | null; address: string | null; balance: string; credit_limit: string | null; default_series: string | null; default_cash_disc: string }

export function PartyPicker({ value, onChange, kind = 'customer', big, label }: { value: PartyHit | null; onChange: (p: PartyHit | null) => void; kind?: 'customer' | 'supplier'; big?: boolean; label?: string }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const dq = useDebounced(q);
  const { data = [] } = useQuery({ queryKey: ['party', kind, dq], queryFn: () => api<PartyHit[]>(`/search/parties?kind=${kind}&q=${encodeURIComponent(dq)}`), enabled: open });
  if (value) {
    const bal = Number(value.balance);
    return (
      <div className={cx('card p-3 flex items-center gap-3', big && 'p-4')}>
        <div className="w-11 h-11 rounded-full bg-gradient-to-br from-accent/30 to-accent2/30 grid place-items-center font-semibold">{value.name.slice(0, 1)}</div>
        <div className="flex-1 min-w-0">
          <div className="font-semibold truncate">{value.name}</div>
          <div className="text-xs text-muted truncate">{[value.phone, value.city, value.gstin].filter(Boolean).join(' · ') || 'No contact details'}</div>
        </div>
        <div className="text-right">
          <div className={cx('text-sm num font-semibold', bal > 0 ? 'text-warn' : 'text-muted')}>{bal === 0 ? 'No dues' : `${rs(Math.abs(bal))} ${bal > 0 ? 'due' : 'advance'}`}</div>
          <button className="text-xs text-accent mt-0.5 min-h-7" onClick={() => onChange(null)}>Change</button>
        </div>
      </div>
    );
  }
  return (
    <div className="relative">
      {label && <span className="label">{label}</span>}
      <div className="relative">
        <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
        <input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 180)}
          placeholder={kind === 'customer' ? 'Customer name or mobile number' : 'Supplier name'} aria-label={kind === 'customer' ? 'Search customer' : 'Search supplier'} autoComplete="off"
          className={cx('field pl-11', big && '!min-h-14 !text-lg !rounded-2xl')} inputMode="search" />
      </div>
      {open && (
        <div className="absolute z-50 mt-2 inset-x-0 card shadow-2xl max-h-[50dvh] overflow-y-auto">
          {data.map((p) => (
            <button key={p.id} onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(p); setQ(''); setOpen(false); }} className="w-full text-left px-4 py-3 flex items-center justify-between gap-3 border-b border-line/60 hover:bg-surface2 min-h-14">
              <div className="min-w-0"><div className="font-semibold truncate">{p.name}</div><div className="text-xs text-muted truncate">{[p.phone, p.city].filter(Boolean).join(' · ')}</div></div>
              <div className={cx('text-xs num', Number(p.balance) > 0 ? 'text-warn' : 'text-faint')}>{Number(p.balance) !== 0 ? rs(Math.abs(Number(p.balance))) : ''}</div>
            </button>
          ))}
          <button onMouseDown={(e) => e.preventDefault()} onClick={() => setAdding(true)} className="w-full text-left px-4 py-3 flex items-center gap-2 text-accent font-semibold min-h-14 hover:bg-surface2">
            <UserPlus size={18} />Add new {kind}{q ? `: "${q}"` : ''}
          </button>
        </div>
      )}
      <PartyForm open={adding} onClose={() => setAdding(false)} initial={{ kind, name: /^\d+$/.test(q) ? '' : q, phone: /^\d+$/.test(q) ? q : '' }} onSaved={(p) => { setAdding(false); onChange({ ...p, balance: p.opening_balance ?? '0' }); setQ(''); }} />
    </div>
  );
}

export function PartyForm({ open, onClose, initial, onSaved, id }: { open: boolean; onClose: () => void; initial?: any; onSaved: (p: any) => void; id?: number }) {
  const toast = useToast();
  const [f, setF] = useState<any>({ kind: 'customer', name: '', phone: '', address: '', city: '', stateCode: '', pincode: '', gstin: '', dlNo: '', creditLimit: '', creditDays: '', defaultSeries: '', defaultCashDisc: '0', openingBalance: '0', email: '', notes: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setF((x: any) => ({ ...x, ...initial })); }, [open]); // eslint-disable-line
  const s = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...f, creditLimit: f.creditLimit || null, creditDays: f.creditDays || null, gstin: f.gstin?.trim() || null };
      const r = id ? (await api(`/parties/${id}`, { method: 'PATCH', body }), { id, ...body }) : await api('/parties', { body });
      toast('ok', id ? 'Saved' : `${r.name ?? f.name} added`); onSaved(r);
    } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={id ? 'Edit party' : f.kind === 'supplier' ? 'New supplier' : 'New customer'} wide
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save} disabled={!f.name?.trim()}><Plus size={16} />Save</Button></>}>
      <div className="grid md:grid-cols-2 gap-4">
        <Field label="Name *"><Input value={f.name} onChange={s('name')} autoFocus /></Field>
        <Field label="Type"><Select value={f.kind} onChange={s('kind')}><option value="customer">Customer</option><option value="supplier">Supplier</option><option value="both">Both</option></Select></Field>
        <Field label="Mobile"><Input value={f.phone ?? ''} onChange={s('phone')} inputMode="tel" /></Field>
        <Field label="GSTIN" hint="Leave empty if not registered"><Input value={f.gstin ?? ''} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} maxLength={15} /></Field>
        <Field label="Address" className="md:col-span-2"><Textarea value={f.address ?? ''} onChange={s('address')} rows={2} placeholder="One line per printed line" /></Field>
        <Field label="City"><Input value={f.city ?? ''} onChange={s('city')} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="State code" hint="e.g. 23 = M.P."><Input value={f.stateCode ?? ''} onChange={s('stateCode')} inputMode="numeric" maxLength={2} /></Field>
          <Field label="PIN code"><Input value={f.pincode ?? ''} onChange={s('pincode')} inputMode="numeric" maxLength={6} /></Field>
        </div>
        <Field label="Drug licence no."><Input value={f.dlNo ?? ''} onChange={s('dlNo')} /></Field>
        <Field label="Email"><Input value={f.email ?? ''} onChange={s('email')} type="email" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Credit limit ₹"><Input value={f.creditLimit ?? ''} onChange={s('creditLimit')} inputMode="decimal" /></Field>
          <Field label="Credit days"><Input value={f.creditDays ?? ''} onChange={s('creditDays')} inputMode="numeric" /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Bill series"><Select value={f.defaultSeries ?? ''} onChange={s('defaultSeries')}><option value="">Default</option><option value="R">R (Retail)</option><option value="S">S (Stockist)</option></Select></Field>
          <Field label="Cash discount %"><Input value={f.defaultCashDisc ?? '0'} onChange={s('defaultCashDisc')} inputMode="decimal" /></Field>
        </div>
        <Field label="Opening balance ₹" hint="Positive = they owe you. Negative = you owe them."><Input value={f.openingBalance ?? '0'} onChange={s('openingBalance')} inputMode="decimal" /></Field>
      </div>
      {f.gstin && f.gstin.length === 15 && f.stateCode && f.gstin.slice(0, 2) !== f.stateCode && <div className="mt-3 text-sm text-warn flex gap-2"><AlertTriangle size={16} />State code does not match the GSTIN ({f.gstin.slice(0, 2)}).</div>}
    </Modal>
  );
}
