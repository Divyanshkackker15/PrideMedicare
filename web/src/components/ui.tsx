import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, FileText, Info, Loader2, X } from 'lucide-react';
import { exportTable } from '../lib/api';

export const cx = clsx;

// ---------------------------------------------------------------- toasts
type Toast = { id: number; kind: 'ok' | 'bad' | 'info'; text: string };
const ToastCtx = createContext<(kind: Toast['kind'], text: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastHost({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setList((l) => [...l, { id, kind, text }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), kind === 'bad' ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed z-[80] left-1/2 -translate-x-1/2 bottom-24 md:bottom-6 flex flex-col gap-2 w-[min(92vw,460px)] pointer-events-none" aria-live="polite">
        <AnimatePresence>
          {list.map((t) => (
            <motion.div key={t.id} initial={{ opacity: 0, y: 12, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8 }}
              className={cx('glass card px-4 py-3 flex items-start gap-3 shadow-2xl pointer-events-auto', t.kind === 'bad' && 'border-bad/50')} role={t.kind === 'bad' ? 'alert' : 'status'}>
              {t.kind === 'ok' ? <CheckCircle2 className="text-ok shrink-0" size={20} /> : t.kind === 'bad' ? <AlertTriangle className="text-bad shrink-0" size={20} /> : <Info className="text-accent shrink-0" size={20} />}
              <div className="text-sm leading-snug">{t.text}</div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  );
}

// ---------------------------------------------------------------- basics
export function Button({ variant = 'ghost', size, loading, className, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger'; size?: 'lg'; loading?: boolean }) {
  return (
    <button {...rest} disabled={rest.disabled || loading} className={cx('btn', `btn-${variant}`, size === 'lg' && 'btn-lg', className)}>
      {loading && <Loader2 size={18} className="animate-spin" />}{children}
    </button>
  );
}
export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) { return <div {...rest} className={cx('card', className)}>{children}</div>; }
export function Field({ label, hint, error, children, className }: { label: string; hint?: string; error?: string | null; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="label">{label}</span>
      {children}
      {error ? <span className="block text-xs text-bad mt-1">{error}</span> : hint ? <span className="block text-xs text-faint mt-1">{hint}</span> : null}
    </label>
  );
}
export const Input = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx('field', p.className)} />;
export const Select = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx('field', p.className)} />;
export const Textarea = (p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx('field min-h-24', p.className)} />;
export function Spinner({ label = 'Loading' }: { label?: string }) { return <div className="flex items-center gap-2 text-muted py-10 justify-center"><Loader2 className="animate-spin" size={20} />{label}…</div>; }
export function Skeleton({ h = 80, className }: { h?: number; className?: string }) { return <div className={cx('skeleton', className)} style={{ height: h }} />; }
export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="text-center py-14 px-6">
      {icon && <div className="mx-auto mb-3 w-12 h-12 rounded-2xl grid place-items-center bg-surface2 text-accent">{icon}</div>}
      <div className="font-semibold">{title}</div>
      {text && <div className="text-muted text-sm mt-1 max-w-md mx-auto">{text}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
export function ErrorBox({ error, retry }: { error: any; retry?: () => void }) {
  return (
    <div className="card border-bad/40 p-4 flex items-start gap-3">
      <AlertTriangle className="text-bad shrink-0" />
      <div className="flex-1"><div className="font-semibold">Could not load</div><div className="text-sm text-muted">{error?.message ?? String(error)}</div></div>
      {retry && <Button onClick={retry}>Try again</Button>}
    </div>
  );
}
export function Chip({ tone, children }: { tone?: 'ok' | 'warn' | 'bad' | 'accent'; children: ReactNode }) { return <span className={cx('chip', tone && `chip-${tone}`)}>{children}</span>; }

export function PageHead({ title, sub, actions, back }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
      <div className="min-w-0">
        {back}
        <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight leading-tight">{title}</h1>
        {sub && <div className="text-muted text-sm mt-1">{sub}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2 no-print">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, sub, tone, icon, onClick }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'ok' | 'warn' | 'bad' | 'accent'; icon?: ReactNode; onClick?: () => void }) {
  const C = onClick ? 'button' : 'div';
  return (
    <C onClick={onClick} className={cx('card p-4 text-left w-full', onClick && 'card-hover')}>
      <div className="flex items-center justify-between text-muted text-xs font-semibold uppercase tracking-wider">{label}{icon && <span className={cx(tone ? `text-${tone}` : 'text-faint')}>{icon}</span>}</div>
      <div className={cx('mt-2 text-2xl font-semibold num tracking-tight', tone && `text-${tone}`)}>{value}</div>
      {sub && <div className="text-xs text-muted mt-1">{sub}</div>}
    </C>
  );
}

// ---------------------------------------------------------------- modal / sheet
export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    setTimeout(() => ref.current?.querySelector<HTMLElement>('input,select,textarea,button')?.focus(), 50);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[70] flex items-end md:items-center justify-center p-0 md:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-black/55" onClick={onClose} />
          <motion.div ref={ref} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Dialog'}
            initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 20, opacity: 0 }} transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            className={cx('relative card w-full max-h-[92dvh] flex flex-col rounded-b-none md:rounded-b-[18px] pb-safe', wide ? 'md:max-w-4xl' : 'md:max-w-lg')}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-line">
              <div className="font-semibold text-lg">{title}</div>
              <button className="btn btn-ghost !min-h-10 !px-2" onClick={onClose} aria-label="Close"><X size={18} /></button>
            </div>
            <div className="p-5 overflow-y-auto">{children}</div>
            {footer && <div className="px-5 py-4 border-t border-line flex flex-wrap justify-end gap-2">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function useConfirm() {
  const [state, setState] = useState<{ title: string; text: string; ok: string; danger?: boolean; reason?: boolean; resolve: (v: string | false) => void } | null>(null);
  const [reason, setReason] = useState('');
  const ask = (o: { title: string; text: string; ok?: string; danger?: boolean; reason?: boolean }) => new Promise<string | false>((resolve) => { setReason(''); setState({ ok: 'Confirm', ...o, resolve }); });
  const node = (
    <Modal open={!!state} onClose={() => { state?.resolve(false); setState(null); }} title={state?.title ?? ''}
      footer={<><Button onClick={() => { state?.resolve(false); setState(null); }}>Go back</Button>
        <Button variant={state?.danger ? 'danger' : 'primary'} disabled={state?.reason && reason.trim().length < 3} onClick={() => { state?.resolve(reason || 'ok'); setState(null); }}>{state?.ok}</Button></>}>
      <p className="text-muted">{state?.text}</p>
      {state?.reason && <Field label="Reason (kept in the history)" className="mt-4"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. wrong quantity entered" /></Field>}
    </Modal>
  );
  return { ask, node };
}

// ---------------------------------------------------------------- data table with export
export interface Col<T> { key: string; label: string; align?: 'left' | 'right'; render?: (r: T) => ReactNode; text?: (r: T) => string; className?: string; hideSm?: boolean }
export function DataTable<T extends Record<string, any>>({ cols, rows, onRow, empty, title, subtitle, totals, maxH, exportable = true }:
  { cols: Col<T>[]; rows: T[]; onRow?: (r: T) => void; empty?: ReactNode; title?: string; subtitle?: string; totals?: Record<string, any>; maxH?: string; exportable?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const doExport = async (f: 'pdf' | 'xlsx' | 'csv') => {
    setBusy(f);
    try {
      await exportTable(f, { title: title ?? 'Report', subtitle, columns: cols.map((c) => ({ key: c.key, label: c.label, align: c.align })),
        rows: rows.map((r) => Object.fromEntries(cols.map((c) => [c.key, c.text ? c.text(r) : r[c.key] ?? '']))), totals });
    } catch (e: any) { toast('bad', e.message); } finally { setBusy(null); }
  };
  return (
    <div className="card overflow-hidden">
      {exportable && rows.length > 0 && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-line no-print">
          <div className="text-xs text-muted">{rows.length} {rows.length === 1 ? 'row' : 'rows'}</div>
          <div className="flex gap-1">
            <button className="btn btn-ghost !min-h-9 !px-3 text-xs" onClick={() => doExport('pdf')} disabled={!!busy}>{busy === 'pdf' ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}PDF</button>
            <button className="btn btn-ghost !min-h-9 !px-3 text-xs" onClick={() => doExport('xlsx')} disabled={!!busy}>{busy === 'xlsx' ? <Loader2 size={14} className="animate-spin" /> : <FileSpreadsheet size={14} />}Excel</button>
            <button className="btn btn-ghost !min-h-9 !px-3 text-xs" onClick={() => doExport('csv')} disabled={!!busy}>{busy === 'csv' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}CSV</button>
          </div>
        </div>
      )}
      <div className="scroll-x" style={{ maxHeight: maxH }}>
        {rows.length === 0 ? (empty ?? <Empty title="Nothing here yet" />) : (
          <table className="tbl">
            <thead><tr>{cols.map((c) => <th key={c.key} className={cx(c.align === 'right' && 'r', c.hideSm && 'hidden md:table-cell')}>{c.label}</th>)}</tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id ?? i} className={onRow ? 'row-link' : ''} onClick={onRow ? () => onRow(r) : undefined} tabIndex={onRow ? 0 : undefined} onKeyDown={onRow ? (e) => e.key === 'Enter' && onRow(r) : undefined}>
                  {cols.map((c) => <td key={c.key} className={cx(c.align === 'right' && 'r num', c.hideSm && 'hidden md:table-cell', c.className)}>{c.render ? c.render(r) : r[c.key]}</td>)}
                </tr>
              ))}
              {totals && <tr className="font-semibold">{cols.map((c) => <td key={c.key} className={cx(c.align === 'right' && 'r num', c.hideSm && 'hidden md:table-cell')}>{totals[c.key] ?? ''}</td>)}</tr>}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[] }) {
  return (
    <div className="flex gap-1 p-1 card w-fit max-w-full scroll-x no-scrollbar" role="tablist">
      {items.map((it) => (
        <button key={it.value} role="tab" aria-selected={value === it.value} onClick={() => onChange(it.value)}
          className={cx('relative px-3.5 min-h-10 rounded-xl text-sm font-semibold whitespace-nowrap transition-colors', value === it.value ? 'text-ink' : 'text-muted hover:text-ink')}>
          {value === it.value && <motion.span layoutId={`tab-${items.map((i) => i.value).join()}`} className="absolute inset-0 rounded-xl bg-surface2 border border-line" transition={{ type: 'spring', damping: 30, stiffness: 400 }} />}
          <span className="relative">{it.label}</span>
        </button>
      ))}
    </div>
  );
}

export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (f: string, t: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2 items-end">
      <Field label="From"><Input type="date" value={from} onChange={(e) => onChange(e.target.value, to)} /></Field>
      <Field label="To"><Input type="date" value={to} onChange={(e) => onChange(from, e.target.value)} /></Field>
    </div>
  );
}
