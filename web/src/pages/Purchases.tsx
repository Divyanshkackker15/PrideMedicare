import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, FileUp, Plus, Trash2, Upload } from 'lucide-react';
import { api, ApiError, newKey } from '../lib/api';
import { rs, todayIso } from '../lib/format';
import { PartyPicker, ProductSearch, type PartyHit } from '../components/Pickers';
import { Button, Card, Chip, Field, Input, PageHead, Select, cx, useToast } from '../components/ui';
import { Back } from '../components/Shell';

interface PLine { productId: number | null; name: string; batchNo: string; expiry: string; qty: string; free: string; rate: string; discPct: string; gstRate: string; mrp: string; issues?: string[]; skip?: boolean; productName?: string | null; match?: string; row?: number }

function LinesTable({ lines, setLines, products }: { lines: PLine[]; setLines: (l: PLine[]) => void; products?: any[] }) {
  const upd = (i: number, k: keyof PLine, v: any) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <div className="card overflow-hidden"><div className="scroll-x">
      <table className="tbl min-w-[980px]">
        <thead><tr><th>Item</th><th>Batch</th><th>Expiry MM/YY</th><th className="r">Qty</th><th className="r">Free</th><th className="r">Rate</th><th className="r">Disc%</th><th className="r">GST%</th><th className="r">MRP</th><th></th></tr></thead>
        <tbody>{lines.map((l, i) => (
          <tr key={i} className={cx(l.skip && 'opacity-40')}>
            <td className="min-w-56">
              {products ? (
                <div>
                  <div className="text-xs text-muted">File: {l.name}</div>
                  <select className="field !min-h-10 !text-sm mt-1" value={l.productId ?? ''} onChange={(e) => upd(i, 'productId', e.target.value ? Number(e.target.value) : null)}>
                    <option value="">— choose product —</option>{products.map((p: any) => <option key={p.id} value={p.id}>{p.name} {p.packing ?? ''}</option>)}
                  </select>
                  {l.issues?.length ? <div className="text-[11px] text-warn mt-1 space-y-0.5">{l.issues.map((x) => <div key={x} className="flex gap-1"><AlertTriangle size={11} className="mt-0.5 shrink-0" />{x}</div>)}</div> : <div className="text-[11px] text-ok mt-1 flex gap-1"><Check size={11} />{l.match || 'ok'}</div>}
                </div>
              ) : <span className="font-medium">{l.name}</span>}
            </td>
            {(['batchNo', 'expiry', 'qty', 'free', 'rate', 'discPct', 'gstRate', 'mrp'] as const).map((k) => (
              <td key={k}><input className={cx('field !min-h-10 !text-sm num', k !== 'batchNo' && k !== 'expiry' && 'text-right', k === 'batchNo' ? 'w-28' : 'w-20')} value={l[k] ?? ''} onChange={(e) => upd(i, k, k === 'batchNo' ? e.target.value.toUpperCase() : e.target.value)} inputMode={k === 'batchNo' ? 'text' : 'decimal'} aria-label={k} /></td>
            ))}
            <td>{products ? <button className="btn btn-ghost !min-h-9 !px-2 text-xs" onClick={() => upd(i, 'skip', !l.skip)}>{l.skip ? 'Include' : 'Skip'}</button> : <button className="btn btn-ghost !min-h-9 !px-2" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove"><Trash2 size={15} /></button>}</td>
          </tr>
        ))}</tbody>
      </table>
    </div></div>
  );
}

function Header({ sup, setSup, refNo, setRefNo, date, setDate, cd, setCd, expected, setExpected }: any) {
  return (
    <Card className="p-4 grid md:grid-cols-2 xl:grid-cols-5 gap-3 items-end mb-4">
      <div className="md:col-span-2"><PartyPicker kind="supplier" value={sup} onChange={setSup} label="Supplier" /></div>
      <Field label="Supplier bill no. *"><Input value={refNo} onChange={(e) => setRefNo(e.target.value)} /></Field>
      <Field label="Bill date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Cash disc %"><Input value={cd} onChange={(e) => setCd(e.target.value)} inputMode="decimal" /></Field>
        <Field label="Bill total ₹" hint="To cross-check"><Input value={expected} onChange={(e) => setExpected(e.target.value)} inputMode="decimal" /></Field>
      </div>
    </Card>
  );
}

function useCalc(lines: PLine[], sup: PartyHit | null, cd: string) {
  return useQuery({ queryKey: ['pcalc', JSON.stringify(lines.filter((l) => !l.skip).map((l) => [l.qty, l.free, l.rate, l.discPct, l.gstRate])), sup?.id, cd], enabled: lines.length > 0, placeholderData: (p) => p,
    queryFn: () => api('/calc', { idem: false, body: { partyId: sup?.id, cashDiscPct: cd || 0, lines: lines.filter((l) => !l.skip).map((l) => ({ qty: l.qty || 0, free: l.free || 0, rate: l.rate || 0, discPct: l.discPct || 0, gstRate: l.gstRate || 0 })) } }) });
}
function Summary({ calc, expected }: { calc: any; expected: string }) {
  if (!calc) return null;
  const diff = expected ? Math.abs(Number(expected) - Number(calc.total)) : 0;
  return (
    <div className="flex flex-wrap gap-4 items-center text-sm">
      <span className="text-muted">Taxable <b className="text-ink num">{rs(calc.taxable)}</b></span>
      <span className="text-muted">GST <b className="text-ink num">{rs(calc.gstTotal)}</b>{calc.interState && ' (IGST)'}</span>
      <span className="text-lg font-semibold num">Total {rs(calc.total)}</span>
      {expected && (diff <= 1 ? <Chip tone="ok">matches supplier bill</Chip> : <Chip tone="bad">differs from supplier bill by {rs(diff)}</Chip>)}
    </div>
  );
}

export function PurchaseNew() {
  const nav = useNavigate(); const toast = useToast(); const qc = useQueryClient();
  const [sup, setSup] = useState<PartyHit | null>(null); const [refNo, setRefNo] = useState(''); const [date, setDate] = useState(todayIso()); const [cd, setCd] = useState('0'); const [expected, setExpected] = useState('');
  const [lines, setLines] = useState<PLine[]>([]); const [busy, setBusy] = useState(false); const [key] = useState(newKey);
  const { data: calc } = useCalc(lines, sup, cd);
  const save = async () => {
    if (!sup) return toast('bad', 'Choose the supplier');
    setBusy(true);
    try {
      const v = await api('/purchases', { idem: key, body: { date, partyId: sup.id, refNo, cashDiscPct: cd, lines } });
      toast('ok', `Purchase ${v.doc_no} saved. Stock updated.`); qc.invalidateQueries(); nav(`/purchases/${v.id}`);
    } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); }
  };
  return (
    <div>
      <PageHead back={<Back to="/purchases" label="Purchases" />} title="New purchase" sub="Stock and the supplier's account update when you save." actions={<Button onClick={() => nav('/purchases/import')}><FileUp size={16} />Import a file instead</Button>} />
      <Header {...{ sup, setSup, refNo, setRefNo, date, setDate, cd, setCd, expected, setExpected }} />
      <div className="mb-3"><ProductSearch onPick={(p) => setLines([...lines, { productId: p.id, name: p.name, batchNo: '', expiry: '', qty: '', free: '0', rate: p.batches[0]?.sale_rate ? '' : '', discPct: '0', gstRate: String(Number(p.gst_rate)), mrp: p.mrp ?? '' }])} placeholder="Add an item from the supplier's bill" /></div>
      {lines.length > 0 && <LinesTable lines={lines} setLines={setLines} />}
      <div className="card p-4 mt-4 flex flex-wrap justify-between items-center gap-3">
        <Summary calc={calc} expected={expected} />
        <Button variant="primary" size="lg" loading={busy} disabled={!lines.length || !sup || !refNo.trim()} onClick={save}><Check size={18} />Save purchase</Button>
      </div>
    </div>
  );
}

const FIELDS = [['name', 'Product name'], ['packing', 'Packing'], ['hsn', 'HSN'], ['batch', 'Batch'], ['expiry', 'Expiry'], ['qty', 'Quantity'], ['free', 'Free'], ['mrp', 'MRP'], ['rate', 'Rate'], ['disc', 'Disc %'], ['gst', 'GST %'], ['amount', 'Amount']];

export function PurchaseImport() {
  const nav = useNavigate(); const toast = useToast(); const qc = useQueryClient();
  const [sup, setSup] = useState<PartyHit | null>(null); const [refNo, setRefNo] = useState(''); const [date, setDate] = useState(todayIso()); const [cd, setCd] = useState('0'); const [expected, setExpected] = useState('');
  const [prev, setPrev] = useState<any>(null); const [lines, setLines] = useState<PLine[]>([]); const [busy, setBusy] = useState(false); const [remember, setRemember] = useState(true); const [key] = useState(newKey);
  const { data: products = [] } = useQuery({ queryKey: ['products-all'], queryFn: () => api('/products') });
  const { data: calc } = useCalc(lines, sup, cd);
  const toLines = (ls: any[]): PLine[] => ls.map((l) => ({ ...l, expiry: l.expiry ? `${l.expiry.slice(5, 7)}/${l.expiry.slice(2, 4)}` : l.expiryRaw, gstRate: String(l.gstRate ?? ''), mrp: l.mrp ?? '' }));
  const upload = async (file: File) => {
    setBusy(true);
    try {
      const fd = new FormData(); fd.append('file', file); if (sup) fd.append('supplierId', String(sup.id));
      const r = await api('/imports/purchase', { form: fd, idem: false });
      setPrev(r); setLines(toLines(r.lines)); if (r.refNo && !refNo) setRefNo(r.refNo);
      if (r.duplicateFile) toast('bad', r.duplicateFile);
    } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); }
  };
  const remap = async (mapping: any, headerRow: number) => {
    try { const r = await api(`/imports/${prev.importId}/remap`, { idem: false, body: { mapping, headerRow, supplierId: sup?.id } }); setPrev({ ...prev, mapping, headerRow }); setLines(toLines(r.lines)); } catch (e: any) { toast('bad', e.message); }
  };
  const commit = async () => {
    if (!sup) return toast('bad', 'Choose the supplier');
    setBusy(true);
    try {
      const r = await api(`/imports/${prev.importId}/commit`, { idem: key, body: { supplierId: sup.id, refNo, date, cashDiscPct: cd, expectedTotal: expected || undefined, rememberNames: remember, lines } });
      if (r.alreadyCommitted) { toast('info', 'This import was already saved'); return; }
      toast('ok', `Imported as ${r.voucher.doc_no}. Stock updated.`); qc.invalidateQueries(); nav(`/purchases/${r.voucher.id}`);
    } catch (e: any) { toast('bad', e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };
  const active = lines.filter((l) => !l.skip);
  const unmatched = active.filter((l) => !l.productId).length;
  const flagged = active.filter((l) => l.issues?.length).length;
  return (
    <div>
      <PageHead back={<Back to="/purchases" label="Purchases" />} title="Import purchase bill" sub="Excel (.xlsx), CSV or PDF from the supplier. Nothing is saved until you check the preview and confirm. No limit on how many bills you import." />
      <Header {...{ sup, setSup, refNo, setRefNo, date, setDate, cd, setCd, expected, setExpected }} />
      {!prev ? (
        <label className="card card-hover p-10 text-center block cursor-pointer border-dashed">
          <Upload className="mx-auto text-accent mb-3" size={30} /><div className="font-semibold text-lg">{busy ? 'Reading the file…' : 'Choose the supplier file'}</div>
          <div className="text-sm text-muted mt-1">.xlsx, .csv or .pdf · old .xls: open in Excel and Save As .xlsx first</div>
          <input type="file" className="hidden" accept=".xlsx,.csv,.txt,.pdf" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </label>
      ) : (
        <>
          <Card className="p-4 mb-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="font-semibold">Column mapping <span className="text-muted text-sm font-normal">({prev.kind}, {prev.rowsRead} rows read)</span></div>
              <label className="text-sm flex items-center gap-2">Header row <input className="field !min-h-9 w-20" type="number" value={prev.headerRow} onChange={(e) => remap(prev.mapping, Number(e.target.value))} /></label>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-2">
              {FIELDS.map(([k, label]) => (
                <Field key={k} label={label}><Select value={prev.mapping[k] ?? ''} onChange={(e) => remap({ ...prev.mapping, [k]: e.target.value === '' ? undefined : Number(e.target.value) }, prev.headerRow)}>
                  <option value="">— not in file —</option>{prev.columns.map((c: string, i: number) => <option key={i} value={i}>{c || `Column ${i + 1}`}</option>)}
                </Select></Field>
              ))}
            </div>
            {prev.warnings?.map((w: string) => <div key={w} className="text-xs text-warn mt-2">{w}</div>)}
          </Card>
          <div className="flex flex-wrap gap-2 mb-3">
            <Chip tone="accent">{active.length} rows</Chip>{unmatched > 0 && <Chip tone="bad">{unmatched} not matched</Chip>}{flagged > 0 && <Chip tone="warn">{flagged} need checking</Chip>}{prev.duplicateFile && <Chip tone="bad">{prev.duplicateFile}</Chip>}
          </div>
          <LinesTable lines={lines} setLines={setLines} products={products} />
          <div className="card p-4 mt-4 flex flex-wrap justify-between items-center gap-3">
            <div className="space-y-2"><Summary calc={calc} expected={expected} />
              <label className="text-sm flex items-center gap-2 text-muted"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="w-5 h-5" />Remember these product names for this supplier next time</label></div>
            <div className="flex gap-2"><Button onClick={() => { setPrev(null); setLines([]); }}>Start again</Button>
              <Button variant="primary" size="lg" loading={busy} disabled={!sup || !refNo.trim() || unmatched > 0 || !active.length} onClick={commit}><Check size={18} />Confirm and save purchase</Button></div>
          </div>
        </>
      )}
    </div>
  );
}
export { Plus };
