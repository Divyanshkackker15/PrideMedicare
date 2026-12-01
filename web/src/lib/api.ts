export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: any) { super(message); }
}

export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/-/g, '');
export const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); }));

type Opts = { method?: string; body?: unknown; idem?: string | boolean; form?: FormData; signal?: AbortSignal };

/** All calls go through here: same-origin cookie session, CSRF header, idempotency key for writes. */
export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined || opts.form ? 'POST' : 'GET');
  const headers: Record<string, string> = { 'x-pm-client': 'web' };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && opts.idem !== false) headers['idempotency-key'] = typeof opts.idem === 'string' ? opts.idem : newKey();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers, credentials: 'same-origin', body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined), signal: opts.signal });
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError(0, 'No connection to the server. Check the internet and try again. Nothing was saved.');
  }
  if (res.status === 401 && !path.startsWith('/auth/')) { window.dispatchEvent(new Event('pm:signed-out')); }
  const ct = res.headers.get('content-type') ?? '';
  const data = ct.includes('json') ? await res.json().catch(() => null) : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? (res.status >= 500 ? `The server had a problem (error ${res.status}). Nothing was saved. If this keeps happening, the hosting setup needs checking.` : `Request failed (${res.status})`), data?.details);
  return data as T;
}

export async function downloadBlob(path: string, init: { method?: string; body?: unknown } = {}): Promise<Blob> {
  const res = await fetch(`/api${path}`, { method: init.method ?? 'GET', credentials: 'same-origin', headers: { 'x-pm-client': 'web', ...(init.body ? { 'content-type': 'application/json' } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined });
  if (!res.ok) { const d = await res.json().catch(() => null); throw new ApiError(res.status, d?.error ?? 'Download failed'); }
  return res.blob();
}

/** Save a file. On iPad/iPhone the share sheet is offered (Save to Files, WhatsApp, Print). */
export async function saveFile(blob: Blob, name: string, opts: { share?: boolean } = {}) {
  const file = new File([blob], name, { type: blob.type });
  if (opts.share && (navigator as any).canShare?.({ files: [file] })) {
    try { await (navigator as any).share({ files: [file], title: name }); return 'shared'; } catch (e: any) { if (e?.name === 'AbortError') return 'cancelled'; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return 'downloaded';
}

/** Print a PDF reliably (desktop and iPad Safari): load it in a hidden frame and print that frame. */
export async function printPdf(path: string) {
  const blob = await downloadBlob(path);
  const url = URL.createObjectURL(blob);
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) { window.open(url, '_blank'); return; } // Safari: opens the PDF; Share > Print
  const f = document.createElement('iframe');
  f.style.position = 'fixed'; f.style.right = '0'; f.style.bottom = '0'; f.style.width = '1px'; f.style.height = '1px'; f.style.border = '0';
  f.src = url; document.body.appendChild(f);
  f.onload = () => { try { f.contentWindow?.focus(); f.contentWindow?.print(); } catch { window.open(url, '_blank'); } setTimeout(() => { f.remove(); URL.revokeObjectURL(url); }, 60_000); };
}

export async function exportTable(format: 'pdf' | 'xlsx' | 'csv', spec: { title: string; subtitle?: string; columns: { key: string; label: string; align?: 'left' | 'right' }[]; rows: any[]; totals?: any }) {
  const blob = await downloadBlob('/export', { method: 'POST', body: { format, spec } });
  const safe = spec.title.replace(/[^A-Za-z0-9 _-]/g, '').trim() || 'report';
  if (format === 'pdf') { const url = URL.createObjectURL(blob); window.open(url, '_blank'); return; }
  await saveFile(blob, `${safe}.${format}`);
}
