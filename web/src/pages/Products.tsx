import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Boxes, ImagePlus, LayoutGrid, List, Package, Pencil, Plus, Scale } from 'lucide-react';
import { api } from '../lib/api';
import { dmy, exp, qty, rs } from '../lib/format';
import { Button, Card, Chip, DataTable, Empty, ErrorBox, Field, Input, Modal, PageHead, Select, Spinner, Tabs, Textarea, cx, useToast } from '../components/ui';
import { Back, canWrite, useMe } from '../components/Shell';

export function ProductsPage() {
  const nav = useNavigate();
  const [q, setQ] = useState(''); const [cat, setCat] = useState(''); const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('pm-pview') as any) ?? 'grid');
  const [adding, setAdding] = useState(false);
  const { me } = useMe();
  const { data: cats = [] } = useQuery({ queryKey: ['categories'], queryFn: () => api('/categories') });
  const { data = [], isLoading, error, refetch } = useQuery({ queryKey: ['products', q, cat], queryFn: () => api(`/products?q=${encodeURIComponent(q)}&category=${cat}`) });
  useEffect(() => localStorage.setItem('pm-pview', view), [view]);
  return (
    <div>
      <PageHead title="Products" sub={`${data.length} products · stock at cost ${rs(data.reduce((a: number, p: any) => a + Number(p.value), 0))}`}
        actions={<><Button onClick={() => setView(view === 'grid' ? 'list' : 'grid')} aria-label="Switch view">{view === 'grid' ? <List size={16} /> : <LayoutGrid size={16} />}{view === 'grid' ? 'List' : 'Grid'}</Button>{canWrite(me) && <Button variant="primary" onClick={() => setAdding(true)}><Plus size={16} />Add product</Button>}</>} />
      <div className="flex flex-wrap gap-3 mb-4">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, salt, company, code or barcode" className="flex-1 min-w-56" />
      </div>
      <div className="flex gap-2 mb-5 scroll-x no-scrollbar pb-1">
        <button onClick={() => setCat('')} className={cx('chip !px-3.5 !py-2 !text-sm', !cat && 'chip-accent')}>All</button>
        {cats.map((c: any) => <button key={c.id} onClick={() => setCat(String(c.id))} className={cx('chip !px-3.5 !py-2 !text-sm', cat === String(c.id) && 'chip-accent')}>{c.name} <span className="text-faint">{c.products}</span></button>)}
      </div>
      {error ? <ErrorBox error={error} retry={refetch} /> : isLoading ? <Spinner /> : data.length === 0 ? <Empty icon={<Package />} title="No products yet" text="Add products here, or import the existing catalogue during migration." /> : view === 'grid' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-3">
          {data.map((p: any) => (
            <button key={p.id} onClick={() => nav(`/products/${p.id}`)} className="card card-hover overflow-hidden text-left group">
              <div className="aspect-[4/3] bg-surface2 overflow-hidden">
                {p.image_file_id ? <img src={`/api/files/${p.image_file_id}`} alt={p.name} loading="lazy" className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" /> : <div className="w-full h-full grid place-items-center text-faint"><Package size={28} /></div>}
              </div>
              <div className="p-3">
                <div className="font-semibold leading-tight line-clamp-2 min-h-10">{p.name}</div>
                <div className="text-xs text-muted mt-0.5">{p.packing} · GST {Number(p.gst_rate)}%</div>
                <div className="flex items-center justify-between mt-2">
                  <span className="num text-sm font-semibold">{p.sale_rate ? rs(p.sale_rate) : '—'}</span>
                  <Chip tone={p.out ? 'bad' : p.low ? 'warn' : 'ok'}>{p.out ? 'Out' : qty(p.sellable)}</Chip>
                </div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <DataTable title="Products and stock" rows={data} onRow={(r: any) => nav(`/products/${r.id}`)} cols={[
          { key: 'name', label: 'Product', render: (r: any) => <span className="font-medium">{r.name} <span className="text-faint text-xs">{r.packing}</span></span>, text: (r: any) => `${r.name} ${r.packing ?? ''}` },
          { key: 'hsn', label: 'HSN', hideSm: true }, { key: 'gst_rate', label: 'GST%', align: 'right', hideSm: true, render: (r: any) => Number(r.gst_rate) },
          { key: 'mrp', label: 'MRP', align: 'right', hideSm: true }, { key: 'sale_rate', label: 'Rate', align: 'right' },
          { key: 'sellable', label: 'Stock', align: 'right', render: (r: any) => <span className={cx(r.out ? 'text-bad' : r.low ? 'text-warn' : '')}>{qty(r.sellable)}</span> },
          { key: 'near_expiry', label: 'Near exp.', align: 'right', hideSm: true, render: (r: any) => (Number(r.near_expiry) ? <span className="text-warn">{qty(r.near_expiry)}</span> : '') },
          { key: 'expired', label: 'Expired', align: 'right', hideSm: true, render: (r: any) => (Number(r.expired) ? <span className="text-bad">{qty(r.expired)}</span> : '') },
          { key: 'value', label: 'Value', align: 'right', render: (r: any) => rs(r.value), text: (r: any) => r.value },
        ]} />
      )}
      <ProductForm open={adding} onClose={() => setAdding(false)} onSaved={(p) => { setAdding(false); nav(`/products/${p.id}`); }} />
    </div>
  );
}

export function ProductForm({ open, onClose, onSaved, product }: { open: boolean; onClose: () => void; onSaved: (p: any) => void; product?: any }) {
  const toast = useToast(); const qc = useQueryClient();
  const { data: cats = [] } = useQuery({ queryKey: ['categories'], queryFn: () => api('/categories') });
  const blank = { name: '', packing: '', generic: '', company: '', hsn: '', gstRate: '5', mrp: '', saleRate: '', purchaseRate: '', barcode: '', code: '', minStock: '0', reorderQty: '0', rack: '', notes: '', categoryIds: [] as number[] };
  const [f, setF] = useState<any>(blank); const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setF(product ? { name: product.name, packing: product.packing ?? '', generic: product.generic ?? '', company: product.company ?? '', hsn: product.hsn ?? '', gstRate: String(Number(product.gst_rate)), mrp: product.mrp ?? '', saleRate: product.sale_rate ?? '',
      purchaseRate: product.purchase_rate ?? '', barcode: product.barcode ?? '', code: product.code ?? '', minStock: String(Number(product.min_stock)), reorderQty: String(Number(product.reorder_qty)), rack: product.rack ?? '', notes: product.notes ?? '', categoryIds: product.categories?.map((c: any) => c.id) ?? [] } : blank);
  }, [open]); // eslint-disable-line
  const s = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    try {
      const r = product ? (await api(`/products/${product.id}`, { method: 'PATCH', body: f }), product) : await api('/products', { body: f });
      toast('ok', 'Product saved'); qc.invalidateQueries(); onSaved(r);
    } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={product ? 'Edit product' : 'New product'} wide footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save} disabled={!f.name.trim()}>Save product</Button></>}>
      <div className="grid md:grid-cols-3 gap-4">
        <Field label="Product name *" className="md:col-span-2"><Input value={f.name} onChange={s('name')} /></Field>
        <Field label="Packing" hint="e.g. 1*10, 200ML"><Input value={f.packing} onChange={s('packing')} /></Field>
        <Field label="Generic / salt"><Input value={f.generic} onChange={s('generic')} /></Field>
        <Field label="Company"><Input value={f.company} onChange={s('company')} /></Field>
        <Field label="Product code"><Input value={f.code} onChange={s('code')} /></Field>
        <Field label="HSN code"><Input value={f.hsn} onChange={s('hsn')} inputMode="numeric" /></Field>
        <Field label="GST %" hint="As per current GST notification"><Select value={f.gstRate} onChange={s('gstRate')}>{['0', '5', '12', '18', '28', '40'].map((g) => <option key={g} value={g}>{g}%</option>)}{!['0', '5', '12', '18', '28', '40'].includes(f.gstRate) && <option value={f.gstRate}>{f.gstRate}%</option>}</Select></Field>
        <Field label="Barcode"><Input value={f.barcode} onChange={s('barcode')} /></Field>
        <Field label="MRP ₹"><Input value={f.mrp} onChange={s('mrp')} inputMode="decimal" /></Field>
        <Field label="Sale rate ₹ (PTR)"><Input value={f.saleRate} onChange={s('saleRate')} inputMode="decimal" /></Field>
        <Field label="Last purchase rate ₹"><Input value={f.purchaseRate} onChange={s('purchaseRate')} inputMode="decimal" /></Field>
        <Field label="Minimum stock (alert)"><Input value={f.minStock} onChange={s('minStock')} inputMode="decimal" /></Field>
        <Field label="Reorder quantity"><Input value={f.reorderQty} onChange={s('reorderQty')} inputMode="decimal" /></Field>
        <Field label="Rack / location"><Input value={f.rack} onChange={s('rack')} /></Field>
        <div className="md:col-span-3"><span className="label">Categories</span>
          <div className="flex flex-wrap gap-2">{cats.map((c: any) => { const on = f.categoryIds.includes(c.id); return <button key={c.id} type="button" onClick={() => setF({ ...f, categoryIds: on ? f.categoryIds.filter((x: number) => x !== c.id) : [...f.categoryIds, c.id] })} className={cx('chip !px-3 !py-2 !text-sm', on && 'chip-accent')}>{c.name}</button>; })}{!cats.length && <span className="text-sm text-faint">No categories yet (Settings → Categories).</span>}</div>
        </div>
        <Field label="Notes" className="md:col-span-3"><Textarea value={f.notes} onChange={s('notes')} rows={2} /></Field>
      </div>
    </Modal>
  );
}

export function ProductView() {
  const { id } = useParams(); const toast = useToast(); const qc = useQueryClient(); const { me } = useMe();
  const { data: p, error, refetch } = useQuery({ queryKey: ['product', id], queryFn: () => api(`/products/${id}`) });
  const [edit, setEdit] = useState(false); const [opening, setOpening] = useState(false); const [adj, setAdj] = useState<any>(null);
  const [tab, setTab] = useState<'batches' | 'moves' | 'sales'>('batches');
  if (error) return <ErrorBox error={error} retry={refetch} />;
  if (!p) return <Spinner />;
  const upload = async (file: File) => {
    const fd = new FormData(); fd.append('file', file);
    try { await api(`/products/${p.id}/image`, { form: fd }); toast('ok', 'Photo updated'); refetch(); qc.invalidateQueries({ queryKey: ['products'] }); } catch (e: any) { toast('bad', e.message); }
  };
  const stock = p.batches.reduce((a: number, b: any) => a + Number(b.stock), 0);
  return (
    <div>
      <PageHead back={<Back to="/products" label="Products" />} title={p.name} sub={[p.packing, p.generic, p.company, `HSN ${p.hsn ?? '—'}`, `GST ${Number(p.gst_rate)}%`].filter(Boolean).join(' · ')}
        actions={canWrite(me) && <><Button onClick={() => setEdit(true)}><Pencil size={16} />Edit</Button>{me.role === 'owner' && <Button variant="primary" onClick={() => setOpening(true)}><Boxes size={16} />Add opening stock</Button>}</>} />
      <div className="grid lg:grid-cols-[320px_1fr] gap-4 items-start">
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="aspect-[4/3] bg-surface2 grid place-items-center">{p.image_file_id ? <img src={`/api/files/${p.image_file_id}`} alt={p.name} className="w-full h-full object-contain" /> : <Package size={36} className="text-faint" />}</div>
            {canWrite(me) && <label className="btn btn-ghost w-full rounded-none border-0 border-t border-line cursor-pointer"><ImagePlus size={16} />{p.image_file_id ? 'Replace photo' : 'Add photo'}<input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /></label>}
          </Card>
          <Card className="p-4 text-sm space-y-1.5">
            {[['MRP', p.mrp ? rs(p.mrp) : '—'], ['Sale rate', p.sale_rate ? rs(p.sale_rate) : '—'], ['Last purchase rate', p.purchase_rate ? rs(p.purchase_rate) : '—'], ['Stock (all batches)', qty(stock)], ['Minimum stock', qty(p.min_stock)], ['Barcode', p.barcode ?? '—'], ['Rack', p.rack ?? '—']].map(([k, v]) => <div key={k} className="flex justify-between"><span className="text-muted">{k}</span><span className="num">{v}</span></div>)}
            <div className="flex flex-wrap gap-1 pt-2">{p.categories.map((c: any) => <Chip key={c.id} tone="accent">{c.name}</Chip>)}</div>
          </Card>
        </div>
        <div>
          <div className="mb-3"><Tabs value={tab} onChange={setTab} items={[{ value: 'batches', label: 'Batches' }, { value: 'moves', label: 'Stock history' }, { value: 'sales', label: 'Monthly sales' }]} /></div>
          {tab === 'batches' && <DataTable title={`Batches ${p.name}`} rows={p.batches} empty={<Empty title="No batches yet" text="Stock comes in through purchases or opening stock." />} cols={[
            { key: 'batch_no', label: 'Batch', render: (r: any) => <span className="font-semibold">{r.batch_no}</span> },
            { key: 'expiry', label: 'Expiry', render: (r: any) => <span className={cx(r.is_expired && 'text-bad', r.is_near && 'text-warn')}>{exp(r.expiry)}{r.is_expired && ' · expired'}</span>, text: (r: any) => exp(r.expiry) },
            { key: 'mrp', label: 'MRP', align: 'right' }, { key: 'purchase_rate', label: 'Cost', align: 'right', render: (r: any) => r.purchase_rate ?? <span className="text-faint">unknown</span> },
            { key: 'stock', label: 'Stock', align: 'right', render: (r: any) => qty(r.stock) }, { key: 'value', label: 'Value', align: 'right', render: (r: any) => rs(r.value) },
            ...(canWrite(me) ? [{ key: 'act', label: '', render: (r: any) => <Button className="!min-h-9 text-xs" onClick={() => setAdj(r)}><Scale size={14} />Adjust</Button>, text: () => '' }] : []),
          ]} />}
          {tab === 'moves' && <DataTable title={`Stock history ${p.name}`} rows={p.moves} cols={[
            { key: 'date', label: 'Date', render: (r: any) => dmy(r.date), text: (r: any) => dmy(r.date) }, { key: 'kind', label: 'Type', render: (r: any) => r.kind.replace(/_/g, ' ') },
            { key: 'doc_no', label: 'Voucher' }, { key: 'party_name', label: 'Party', hideSm: true }, { key: 'batch_no', label: 'Batch' },
            { key: 'qty', label: 'Qty', align: 'right', render: (r: any) => <span className={Number(r.qty) < 0 ? 'text-bad' : 'text-ok'}>{Number(r.qty) > 0 ? '+' : ''}{qty(r.qty)}</span>, text: (r: any) => r.qty },
            { key: 'note', label: 'Note', hideSm: true },
          ]} />}
          {tab === 'sales' && <DataTable title={`Monthly sales ${p.name}`} rows={p.sales} cols={[{ key: 'month', label: 'Month' }, { key: 'qty', label: 'Qty sold (incl. free)', align: 'right', render: (r: any) => qty(r.qty) }, { key: 'value', label: 'Taxable value', align: 'right', render: (r: any) => rs(r.value) }]} />}
        </div>
      </div>
      <ProductForm open={edit} onClose={() => setEdit(false)} product={p} onSaved={() => { setEdit(false); refetch(); }} />
      <OpeningStock open={opening} onClose={() => setOpening(false)} product={p} onDone={() => { setOpening(false); refetch(); }} />
      <AdjustStock batch={adj} onClose={() => setAdj(null)} onDone={() => { setAdj(null); refetch(); }} />
    </div>
  );
}

function OpeningStock({ open, onClose, product, onDone }: any) {
  const toast = useToast();
  const [f, setF] = useState({ batchNo: '', expiry: '', qty: '', mrp: '', purchaseRate: '', saleRate: '' }); const [busy, setBusy] = useState(false);
  const s = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const go = async () => { setBusy(true); try { await api('/stock/opening', { body: { productId: product.id, ...f } }); toast('ok', 'Opening stock added'); onDone(); } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); } };
  return (
    <Modal open={open} onClose={onClose} title={`Opening stock · ${product.name}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={go}>Add stock</Button></>}>
      <p className="text-sm text-muted mb-4">Use this only for stock already on the shelf when you start (go-live). New stock should come through a purchase bill.</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Batch no."><Input value={f.batchNo} onChange={s('batchNo')} /></Field><Field label="Expiry (MM/YY)"><Input value={f.expiry} onChange={s('expiry')} placeholder="03/28" /></Field>
        <Field label="Quantity"><Input value={f.qty} onChange={s('qty')} inputMode="decimal" /></Field><Field label="MRP ₹"><Input value={f.mrp} onChange={s('mrp')} placeholder={product.mrp ?? ''} inputMode="decimal" /></Field>
        <Field label="Cost per unit ₹" hint="Needed for profit and stock value"><Input value={f.purchaseRate} onChange={s('purchaseRate')} inputMode="decimal" /></Field><Field label="Sale rate ₹"><Input value={f.saleRate} onChange={s('saleRate')} placeholder={product.sale_rate ?? ''} inputMode="decimal" /></Field>
      </div>
    </Modal>
  );
}

export function AdjustStock({ batch, onClose, onDone }: any) {
  const toast = useToast();
  const [qtyV, setQty] = useState(''); const [dir, setDir] = useState<'-' | '+'>('-'); const [reason, setReason] = useState(''); const [kind, setKind] = useState('adjust'); const [busy, setBusy] = useState(false);
  useEffect(() => { if (batch) { setQty(''); setReason(''); setKind(batch.is_expired ? 'expiry_writeoff' : 'adjust'); setDir('-'); } }, [batch]);
  const go = async () => { setBusy(true); try { await api('/stock/adjust', { body: { batchId: batch.id, qty: `${dir === '-' ? '-' : ''}${qtyV}`, reason, kind } }); toast('ok', 'Stock adjusted (recorded in history)'); onDone(); } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); } };
  return (
    <Modal open={!!batch} onClose={onClose} title={`Adjust stock · ${batch?.batch_no ?? ''}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!qtyV || reason.trim().length < 3} onClick={go}>Save adjustment</Button></>}>
      <div className="space-y-4">
        <div className="text-sm text-muted">Current stock: <b className="text-ink">{qty(batch?.stock)}</b>. Every adjustment is kept with your name and reason.</div>
        <div className="grid grid-cols-2 gap-2"><button onClick={() => setDir('-')} className={cx('btn', dir === '-' ? 'btn-primary' : 'btn-ghost')}>Reduce (−)</button><button onClick={() => setDir('+')} className={cx('btn', dir === '+' ? 'btn-primary' : 'btn-ghost')}>Increase (+)</button></div>
        <div className="grid grid-cols-2 gap-3"><Field label="Quantity"><Input value={qtyV} onChange={(e) => setQty(e.target.value)} inputMode="decimal" /></Field>
          <Field label="Type"><Select value={kind} onChange={(e) => setKind(e.target.value)}><option value="adjust">Correction / breakage</option><option value="expiry_writeoff">Expired, written off</option></Select></Field></div>
        <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. 2 strips damaged" /></Field>
      </div>
    </Modal>
  );
}

export function StockPage() {
  const nav = useNavigate(); const [sp] = useSearchParams();
  const [tab, setTab] = useState<string>(sp.get('tab') ?? 'summary');
  const [adj, setAdj] = useState<any>(null);
  const { data: summary = [], refetch: r1 } = useQuery({ queryKey: ['stock-summary'], queryFn: () => api('/reports/stock'), enabled: tab === 'summary' || tab === 'alerts' });
  const filter = tab === 'near' ? 'near' : tab === 'expired' ? 'expired' : 'instock';
  const { data: batches = [], refetch: r2 } = useQuery({ queryKey: ['batches', filter], queryFn: () => api(`/reports/batches?filter=${filter}`), enabled: ['batches', 'near', 'expired'].includes(tab) });
  const { data: mv } = useQuery({ queryKey: ['movement'], queryFn: () => api('/reports/movement?days=90'), enabled: tab === 'movement' });
  const low = summary.filter((s: any) => s.low || (s.out && Number(s.min_stock) > 0));
  const batchCols = [
    { key: 'name', label: 'Product', render: (r: any) => <span className="font-medium">{r.name} <span className="text-faint text-xs">{r.packing}</span></span>, text: (r: any) => r.name },
    { key: 'batch_no', label: 'Batch' }, { key: 'expiry', label: 'Expiry', render: (r: any) => <span className={cx(r.is_expired && 'text-bad font-semibold', r.is_near && 'text-warn font-semibold')}>{exp(r.expiry)}</span>, text: (r: any) => exp(r.expiry) },
    { key: 'stock', label: 'Stock', align: 'right' as const, render: (r: any) => qty(r.stock) }, { key: 'mrp', label: 'MRP', align: 'right' as const, hideSm: true },
    { key: 'value', label: 'Value (cost)', align: 'right' as const, render: (r: any) => rs(r.value), text: (r: any) => r.value },
    { key: 'act', label: '', render: (r: any) => <Button className="!min-h-9 text-xs" onClick={(e) => { e.stopPropagation(); setAdj(r); }}>Adjust</Button>, text: () => '' },
  ];
  return (
    <div>
      <PageHead title="Stock & expiry" sub="Live stock from every purchase, bill, return and adjustment. Expired batches cannot be billed." />
      <div className="mb-4"><Tabs value={tab} onChange={setTab} items={[{ value: 'summary', label: 'Stock summary' }, { value: 'alerts', label: 'Low stock' }, { value: 'batches', label: 'All batches' }, { value: 'near', label: 'Near expiry' }, { value: 'expired', label: 'Expired' }, { value: 'movement', label: 'Fast / slow / dead' }]} /></div>
      {tab === 'summary' && <DataTable title="Stock summary" rows={summary} onRow={(r: any) => nav(`/products/${r.id}`)}
        totals={{ name: 'Total', value: rs(summary.reduce((a: number, s: any) => a + Number(s.value), 0)) }} cols={[
        { key: 'name', label: 'Product', render: (r: any) => <span className="font-medium">{r.name} <span className="text-faint text-xs">{r.packing}</span></span>, text: (r: any) => r.name },
        { key: 'sellable', label: 'Sellable', align: 'right', render: (r: any) => <span className={cx(r.out ? 'text-bad' : r.low ? 'text-warn' : '')}>{qty(r.sellable)}</span> },
        { key: 'near_expiry', label: 'Near expiry', align: 'right', render: (r: any) => (Number(r.near_expiry) ? <span className="text-warn">{qty(r.near_expiry)}</span> : '—') },
        { key: 'expired', label: 'Expired', align: 'right', render: (r: any) => (Number(r.expired) ? <span className="text-bad">{qty(r.expired)}</span> : '—') },
        { key: 'next_expiry', label: 'Next expiry', hideSm: true, render: (r: any) => exp(r.next_expiry), text: (r: any) => exp(r.next_expiry) },
        { key: 'value', label: 'Value', align: 'right', render: (r: any) => rs(r.value), text: (r: any) => r.value },
      ]} />}
      {tab === 'alerts' && <DataTable title="Low stock" rows={low} onRow={(r: any) => nav(`/products/${r.id}`)} empty={<Empty icon={<AlertTriangle />} title="No low stock" text="Set a minimum stock on products to get alerts." />} cols={[
        { key: 'name', label: 'Product' }, { key: 'sellable', label: 'Stock', align: 'right', render: (r: any) => qty(r.sellable) }, { key: 'min_stock', label: 'Minimum', align: 'right', render: (r: any) => qty(r.min_stock) },
        { key: 'reorder_qty', label: 'Reorder qty', align: 'right', render: (r: any) => qty(r.reorder_qty) },
      ]} />}
      {['batches', 'near', 'expired'].includes(tab) && <DataTable title={tab === 'near' ? 'Near expiry batches' : tab === 'expired' ? 'Expired stock' : 'Batches in stock'} rows={batches} onRow={(r: any) => nav(`/products/${r.product_id}`)} cols={batchCols}
        empty={<Empty title={tab === 'expired' ? 'No expired stock' : tab === 'near' ? 'Nothing near expiry' : 'No stock'} />} />}
      {tab === 'movement' && mv && <DataTable title="Movement analysis (90 days)" subtitle="Fast = top 20% by quantity sold; dead = stock but no sale in 90 days" rows={mv.rows.filter((r: any) => r.class !== 'none')} onRow={(r: any) => nav(`/products/${r.id}`)} cols={[
        { key: 'name', label: 'Product' }, { key: 'class', label: 'Class', render: (r: any) => <Chip tone={r.class === 'fast' ? 'ok' : r.class === 'dead' ? 'bad' : r.class === 'slow' ? 'warn' : undefined}>{r.class}</Chip>, text: (r: any) => r.class },
        { key: 'sold_qty', label: 'Sold (90d)', align: 'right', render: (r: any) => qty(r.sold_qty) }, { key: 'stock', label: 'Stock', align: 'right', render: (r: any) => qty(r.stock) },
        { key: 'days_of_stock', label: 'Days of stock', align: 'right', render: (r: any) => r.days_of_stock ?? '—' }, { key: 'last_sale', label: 'Last sale', render: (r: any) => dmy(r.last_sale), text: (r: any) => dmy(r.last_sale) },
        { key: 'stock_value', label: 'Money in stock', align: 'right', render: (r: any) => rs(r.stock_value), text: (r: any) => r.stock_value },
      ]} />}
      <AdjustStock batch={adj} onClose={() => setAdj(null)} onDone={() => { setAdj(null); r1(); r2(); }} />
    </div>
  );
}
