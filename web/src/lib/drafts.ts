import { api, ApiError } from './api';

/**
 * Offline-safe order drafts.
 * Every order has a client-made UUID. Edits are saved to this device first, then sent with PUT /orders/:id.
 * Re-sending the same order can never create a duplicate (same id), and the server's version number
 * detects edits made on another device. Drafts never create bills, stock or ledger entries on their own.
 */
export interface DraftLine { productId: number; name: string; packing?: string | null; qty: string; free: string; rate: string; discPct: string; gstRate: string; mrp?: string | null; sellable?: string; batchId?: number | null; batchNo?: string | null }
export interface Draft { id: string; version?: number; partyId: number | null; partyName?: string; notes?: string; lines: DraftLine[]; status?: 'draft' | 'confirmed'; savedAt: number; synced: boolean; queued?: boolean; conflict?: string | null }

const KEY = 'pm-drafts-v1';
const read = (): Record<string, Draft> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } };
const write = (d: Record<string, Draft>) => localStorage.setItem(KEY, JSON.stringify(d));

export const localDrafts = () => Object.values(read()).sort((a, b) => b.savedAt - a.savedAt);
export const getLocal = (id: string) => read()[id] ?? null;
export function putLocal(d: Draft) { const all = read(); all[d.id] = d; write(all); window.dispatchEvent(new Event('pm:drafts')); }
export function dropLocal(id: string) { const all = read(); delete all[id]; write(all); window.dispatchEvent(new Event('pm:drafts')); }

export async function syncDraft(d: Draft): Promise<{ ok: true; order: any } | { ok: false; offline?: boolean; error: string; conflict?: boolean }> {
  try {
    const order = await api(`/orders/${d.id}`, { method: 'PUT', idem: false, body: {
      version: d.version, partyId: d.partyId, notes: d.notes, status: d.status ?? 'draft', device: deviceName(),
      lines: d.lines.map((l) => ({ productId: l.productId, batchId: l.batchId ?? null, qty: l.qty || '0', free: l.free || '0', rate: l.rate === '' ? null : l.rate, discPct: l.discPct || '0' })),
    } });
    dropLocal(d.id);
    return { ok: true, order };
  } catch (e: any) {
    if (e instanceof ApiError && e.status === 0) { putLocal({ ...d, synced: false, queued: true }); return { ok: false, offline: true, error: 'Saved on this device. It will be sent when the internet is back.' }; }
    if (e instanceof ApiError && e.status === 409) { putLocal({ ...d, synced: false, conflict: e.message }); return { ok: false, conflict: true, error: e.message }; }
    return { ok: false, error: e.message };
  }
}

export async function syncAll() {
  for (const d of localDrafts()) if (d.queued && !d.conflict) await syncDraft(d);
}

export function deviceName() {
  const ua = navigator.userAgent;
  if (/iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Mac/.test(ua)) return 'Mac';
  return 'Browser';
}

if (typeof window !== 'undefined') window.addEventListener('online', () => { syncAll(); });
