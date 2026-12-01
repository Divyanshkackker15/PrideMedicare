import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Database, Download, KeyRound, Plus, RefreshCw, Save, ShieldCheck, Upload } from 'lucide-react';
import { api, downloadBlob, saveFile } from '../lib/api';
import { ago } from '../lib/format';
import { Button, Card, Chip, DataTable, Field, Input, Modal, PageHead, Select, Spinner, Tabs, Textarea, useToast } from '../components/ui';
import { useMe } from '../components/Shell';

export default function SettingsPage() {
  const { me } = useMe();
  const [tab, setTab] = useState(me.role === 'owner' ? 'business' : 'account');
  const owner = me.role === 'owner';
  return (
    <div>
      <PageHead title="Settings" />
      <div className="mb-5"><Tabs value={tab} onChange={setTab} items={[...(owner ? [{ value: 'business', label: 'Business' }, { value: 'invoice', label: 'Bill format' }, { value: 'categories', label: 'Categories' }, { value: 'users', label: 'Users' }, { value: 'data', label: 'Backup & data' }, { value: 'audit', label: 'Activity log' }, { value: 'integrations', label: 'Integrations' }] : []), { value: 'account', label: 'My account' }]} /></div>
      {tab === 'business' && <Business />}{tab === 'invoice' && <InvoiceFormat />}{tab === 'categories' && <Categories />}{tab === 'users' && <UsersTab />}
      {tab === 'data' && <DataTab />}{tab === 'audit' && <Audit />}{tab === 'integrations' && <Integrations />}{tab === 'account' && <Account />}
    </div>
  );
}

function useSetting(key: string) {
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api('/settings') });
  return data?.[key];
}
function useSave(key: string) {
  const toast = useToast(); const qc = useQueryClient(); const [busy, setBusy] = useState(false);
  const save = async (v: any) => { setBusy(true); try { await api(`/settings/${key}`, { method: 'PUT', body: v }); toast('ok', 'Saved'); qc.invalidateQueries({ queryKey: ['settings'] }); } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); } };
  return { save, busy };
}

function Business() {
  const b = useSetting('business'); const { save, busy } = useSave('business'); const [f, setF] = useState<any>(null);
  useEffect(() => { if (b) setF({ ...b, addr1: b.addressLines?.[0] ?? '', addr2: b.addressLines?.[1] ?? '', bank: b.bank ?? {} }); }, [b]);
  if (!f) return <Spinner />;
  const s = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const sb = (k: string) => (e: any) => setF({ ...f, bank: { ...f.bank, [k]: e.target.value } });
  return (
    <Card className="p-5">
      <p className="text-sm text-muted mb-4">These details print on every bill exactly as typed (address lines 1 and 2 appear under the business name).</p>
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        <Field label="Business name"><Input value={f.name} onChange={s('name')} /></Field>
        <Field label="Legal name (for e-invoice)"><Input value={f.legalName ?? ''} onChange={s('legalName')} /></Field>
        <Field label="GSTIN"><Input value={f.gstin ?? ''} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} maxLength={15} /></Field>
        <Field label="Address line 1"><Input value={f.addr1} onChange={s('addr1')} /></Field>
        <Field label="Address line 2"><Input value={f.addr2} onChange={s('addr2')} /></Field>
        <Field label="City"><Input value={f.city ?? ''} onChange={s('city')} /></Field>
        <Field label="PIN code"><Input value={f.pincode ?? ''} onChange={s('pincode')} inputMode="numeric" /></Field>
        <Field label="State code"><Input value={f.stateCode ?? ''} onChange={s('stateCode')} inputMode="numeric" maxLength={2} /></Field>
        <Field label="Phone"><Input value={f.phone ?? ''} onChange={s('phone')} /></Field>
        <Field label="Email"><Input value={f.email ?? ''} onChange={s('email')} /></Field>
        <Field label="Drug licence no(s)."><Input value={f.dlNo ?? ''} onChange={s('dlNo')} /></Field>
        <Field label="Jurisdiction (in terms)"><Input value={f.jurisdiction ?? ''} onChange={s('jurisdiction')} /></Field>
        <Field label="Bank name"><Input value={f.bank.name ?? ''} onChange={sb('name')} /></Field>
        <Field label="Account no."><Input value={f.bank.account ?? ''} onChange={sb('account')} /></Field>
        <Field label="IFSC"><Input value={f.bank.ifsc ?? ''} onChange={sb('ifsc')} /></Field>
      </div>
      <Button variant="primary" className="mt-5" loading={busy} onClick={() => { const { addr1, addr2, ...rest } = f; save({ ...rest, addressLines: [addr1, addr2].filter(Boolean) }); }}><Save size={16} />Save business details</Button>
    </Card>
  );
}

function InvoiceFormat() {
  const t = useSetting('invoice'); const { save, busy } = useSave('invoice'); const [f, setF] = useState<any>(null); const [v, setV] = useState(0);
  useEffect(() => { if (t) setF({ ...t, termsText: (t.terms ?? []).join('\n') }); }, [t]);
  if (!f) return <Spinner />;
  return (
    <div className="grid xl:grid-cols-[380px_1fr] gap-4 items-start">
      <Card className="p-5 space-y-4">
        <div className="flex items-center gap-2"><Chip tone={f.approved ? 'ok' : 'warn'}>{f.approved ? 'Approved by owner' : 'Waiting for approval'}</Chip><span className="text-xs text-muted">Layout: Marg A4 (measured from your bills)</span></div>
        <Field label="Title"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Item rows per page"><Input value={f.rowsPerPage} onChange={(e) => setF({ ...f, rowsPerPage: Number(e.target.value) || 15 })} inputMode="numeric" /></Field>
          <Field label="Packing column shows"><Select value={f.showOldMrp ? 'old' : 'pack'} onChange={(e) => setF({ ...f, showOldMrp: e.target.value === 'old' })}><option value="pack">Packing</option><option value="old">Old MRP</option></Select></Field></div>
        <Field label="Terms (one per line, {jurisdiction} is replaced)"><Textarea value={f.termsText} onChange={(e) => setF({ ...f, termsText: e.target.value })} rows={4} /></Field>
        <Field label="Interest line (continuation pages)"><Input value={f.interestTerm ?? ''} onChange={(e) => setF({ ...f, interestTerm: e.target.value })} /></Field>
        <Field label="Footer note under the bill (optional)"><Input value={f.footerNote ?? ''} onChange={(e) => setF({ ...f, footerNote: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="w-5 h-5" checked={!!f.approved} onChange={(e) => setF({ ...f, approved: e.target.checked })} />I have compared a printed bill with the old one and approve this format</label>
        <Button variant="primary" loading={busy} onClick={async () => { const { termsText, ...rest } = f; await save({ ...rest, terms: termsText.split('\n').map((x: string) => x.trim()).filter(Boolean) }); setV(v + 1); }}><Save size={16} />Save and refresh preview</Button>
      </Card>
      <Card className="overflow-hidden"><div className="px-4 py-2 text-xs text-muted border-b border-line flex justify-between"><span>Sample bill with made-up items, using your saved settings</span><button className="text-accent" onClick={() => setV(v + 1)}><RefreshCw size={13} className="inline" /> Refresh</button></div>
        <iframe key={v} title="Bill preview" src={`/api/invoice-preview?v=${v}#view=FitH`} className="w-full h-[80dvh] bg-white" /></Card>
    </div>
  );
}

function Categories() {
  const toast = useToast(); const qc = useQueryClient(); const [name, setName] = useState('');
  const { data = [] } = useQuery({ queryKey: ['categories'], queryFn: () => api('/categories') });
  const add = async () => { try { await api('/categories', { body: { name } }); setName(''); qc.invalidateQueries({ queryKey: ['categories'] }); } catch (e: any) { toast('bad', e.message); } };
  const rename = async (c: any) => { const n = prompt('New name', c.name); if (!n) return; try { await api(`/categories/${c.id}`, { method: 'PATCH', body: { name: n } }); qc.invalidateQueries({ queryKey: ['categories'] }); } catch (e: any) { toast('bad', e.message); } };
  const del = async (c: any) => { if (!confirm(`Delete category ${c.name}?`)) return; try { await api(`/categories/${c.id}`, { method: 'DELETE' }); qc.invalidateQueries({ queryKey: ['categories'] }); } catch (e: any) { toast('bad', e.message); } };
  return (
    <Card className="p-5 max-w-2xl">
      <div className="flex gap-2 mb-4"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New category (e.g. Gynae, Ortho, Paed)" /><Button variant="primary" disabled={!name.trim()} onClick={add}><Plus size={16} />Add</Button></div>
      {data.map((c: any) => <div key={c.id} className="flex items-center justify-between py-2.5 border-b border-line/60"><div><span className="font-medium">{c.name}</span> <span className="text-faint text-sm">{c.products} products</span>{c.note && <div className="text-xs text-muted">{c.note}</div>}</div><div className="flex gap-2"><Button className="!min-h-9 text-xs" onClick={() => rename(c)}>Rename</Button><Button className="!min-h-9 text-xs" variant="danger" onClick={() => del(c)}>Delete</Button></div></div>)}
    </Card>
  );
}

function UsersTab() {
  const toast = useToast(); const qc = useQueryClient(); const { me } = useMe();
  const { data = [] } = useQuery({ queryKey: ['users'], queryFn: () => api('/users') });
  const [f, setF] = useState<any>(null);
  const saveNew = async () => { try { await api('/users', { body: f }); toast('ok', 'User added. They must change the password at first sign-in.'); setF(null); qc.invalidateQueries({ queryKey: ['users'] }); } catch (e: any) { toast('bad', e.message); } };
  const patch = async (u: any, body: any) => { try { await api(`/users/${u.id}`, { method: 'PATCH', body }); toast('ok', 'Updated'); qc.invalidateQueries({ queryKey: ['users'] }); } catch (e: any) { toast('bad', e.message); } };
  return (
    <div>
      <div className="mb-3 text-sm text-muted">Owner: everything. Staff: orders, bills, purchases, receipts (cannot cancel or edit posted bills). Viewer: can only look.</div>
      <DataTable title="Users" exportable={false} rows={data} cols={[
        { key: 'name', label: 'Name' }, { key: 'username', label: 'Username' }, { key: 'role', label: 'Role', render: (u: any) => u.id === me.id ? <Chip tone="accent">{u.role} (you)</Chip> : <select className="field !min-h-9 !w-32" value={u.role} onChange={(e) => patch(u, { role: e.target.value })}><option>owner</option><option>staff</option><option>viewer</option></select> },
        { key: 'active', label: 'Status', render: (u: any) => u.id === me.id ? <Chip tone="ok">active</Chip> : <Button className="!min-h-9 text-xs" onClick={() => patch(u, { active: !u.active })}>{u.active ? 'Disable' : 'Enable'}</Button> },
        { key: 'pw', label: '', render: (u: any) => u.id !== me.id && <Button className="!min-h-9 text-xs" onClick={() => { const p = prompt('New temporary password (10+ characters, letters and numbers)'); if (p) patch(u, { password: p }); }}><KeyRound size={13} />Reset password</Button> },
      ]} />
      <Button variant="primary" className="mt-4" onClick={() => setF({ name: '', username: '', password: '', role: 'staff' })}><Plus size={16} />Add user</Button>
      <Modal open={!!f} onClose={() => setF(null)} title="New user" footer={<><Button onClick={() => setF(null)}>Cancel</Button><Button variant="primary" onClick={saveNew}>Create</Button></>}>
        {f && <div className="grid gap-3"><Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Username"><Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoCapitalize="none" /></Field>
          <Field label="Temporary password" hint="10+ characters with letters and numbers"><Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
          <Field label="Role"><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="staff">Staff</option><option value="viewer">Viewer</option><option value="owner">Owner</option></Select></Field></div>}
      </Modal>
    </div>
  );
}

function DataTab() {
  const toast = useToast(); const [busy, setBusy] = useState(false);
  const backup = async () => { setBusy(true); try { const b = await downloadBlob('/backup'); await saveFile(b, `pride-medicare-backup-${new Date().toISOString().slice(0, 10)}.json`); toast('ok', 'Backup downloaded. Keep it somewhere safe (not only on this device).'); } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); } };
  const restore = async (file: File) => {
    if (!confirm('Restore works only into an EMPTY database, so nothing existing is ever overwritten. Continue?')) return;
    try { const json = JSON.parse(await file.text()); await api('/restore', { body: json }); toast('ok', 'Restored. Reloading…'); setTimeout(() => location.reload(), 1200); } catch (e: any) { toast('bad', e.message); }
  };
  return (
    <div className="grid md:grid-cols-2 gap-4">
      <Card className="p-5"><Database className="text-accent mb-2" /><div className="font-semibold">Full backup</div><p className="text-sm text-muted mt-1 mb-4">Every product, party, bill, purchase, payment, stock movement, image and the activity log in one file. Passwords are never included.</p><Button variant="primary" loading={busy} onClick={backup}><Download size={16} />Download backup</Button></Card>
      <Card className="p-5"><Upload className="text-accent mb-2" /><div className="font-semibold">Restore from backup</div><p className="text-sm text-muted mt-1 mb-4">Only into a new, empty database (for example after moving hosting). It refuses if any records exist.</p><label className="btn btn-ghost cursor-pointer"><Upload size={16} />Choose backup file<input type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && restore(e.target.files[0])} /></label></Card>
      <Card className="p-5 md:col-span-2"><ShieldCheck className="text-ok mb-2" /><div className="font-semibold">How the data is protected</div>
        <ul className="text-sm text-muted mt-2 space-y-1 list-disc pl-5"><li>Sign-in with hashed passwords (bcrypt), 5 wrong tries lock the account for 15 minutes.</li><li>Sessions in secure http-only cookies; signing out everywhere is one click under My account.</li><li>Bills are never deleted: cancel and edit keep the full history with who and why.</li><li>Repeated taps or network retries cannot create a second bill (idempotency keys).</li><li>Download a backup here regularly (weekly is a good habit). Backups kept by the database host depend on the hosting plan; see the deployment guide.</li></ul></Card>
    </div>
  );
}

function Audit() {
  const { data = [] } = useQuery({ queryKey: ['audit'], queryFn: () => api('/audit?limit=300') });
  return <DataTable title="Activity log" rows={data} cols={[
    { key: 'at', label: 'When', render: (r: any) => ago(r.at), text: (r: any) => r.at }, { key: 'user_name', label: 'User' }, { key: 'action', label: 'Action', render: (r: any) => r.action.replace(/_/g, ' ') },
    { key: 'entity', label: 'Record', render: (r: any) => `${r.entity ?? ''} ${r.entity_id ?? ''}` }, { key: 'details', label: 'Details', className: 'max-w-md truncate text-xs text-muted', render: (r: any) => (r.details ? JSON.stringify(r.details).slice(0, 160) : ''), text: (r: any) => JSON.stringify(r.details ?? '') }, { key: 'ip', label: 'IP', hideSm: true },
  ]} />;
}

function Integrations() {
  return (
    <div className="grid md:grid-cols-2 gap-4">
      {[['WhatsApp Business', 'Not connected', 'Bills, reminders and statements are shared today with a WhatsApp link that you send yourself. When the WhatsApp Business account exists, its Cloud API can be connected without changing the app (outbox table and templates are ready).'],
        ['E-invoice (IRP)', 'Not connected', 'The app builds and checks the official IRP JSON for every bill. Generating an IRN automatically needs an authorised GSP/ASP account and credentials. Until then, upload the JSON on the IRP portal and record the IRN on the bill.'],
        ['GST return filing', 'Prepare and export', 'GSTR-1 and GSTR-3B are prepared from your bills with CSV files in the GST offline tool format. Direct filing needs a GSP and the GSTIN login with OTP; it is not simulated.'],
        ['Bank feeds', 'Not connected', 'Receipts by UPI/NEFT are entered with their UTR number. Automatic bank reconciliation can be added later through the bank\'s official API.']].map(([t, st, d]) => (
        <Card key={t} className="p-5"><div className="flex items-center justify-between"><div className="font-semibold">{t}</div><Chip tone={st === 'Not connected' ? 'warn' : 'accent'}>{st}</Chip></div><p className="text-sm text-muted mt-2">{d}</p></Card>
      ))}
    </div>
  );
}

function Account() {
  const toast = useToast(); const [cur, setCur] = useState(''); const [pw, setPw] = useState(''); const [busy, setBusy] = useState(false);
  const { data: sessions = [], refetch } = useQuery({ queryKey: ['sessions'], queryFn: () => api('/auth/sessions') });
  const change = async () => { setBusy(true); try { await api('/auth/password', { body: { current: cur, password: pw } }); toast('ok', 'Password changed. Other devices were signed out.'); setCur(''); setPw(''); setTimeout(() => location.reload(), 800); } catch (e: any) { toast('bad', e.message); } finally { setBusy(false); } };
  return (
    <div className="grid md:grid-cols-2 gap-4">
      <Card className="p-5 space-y-3"><div className="font-semibold">Change password</div><Field label="Current password"><Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></Field>
        <Field label="New password" hint="At least 10 characters with letters and numbers"><Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></Field><Button variant="primary" loading={busy} onClick={change}>Change password</Button></Card>
      <Card className="p-5"><div className="font-semibold mb-2">Signed-in devices</div>{sessions.map((s: any, i: number) => <div key={i} className="text-sm py-1.5 border-b border-line/60"><div className="truncate">{s.user_agent}</div><div className="text-xs text-faint">last used {ago(s.last_seen)} · {s.ip}</div></div>)}
        <Button className="mt-3" variant="danger" onClick={async () => { await api('/auth/logout-all', { method: 'POST' }); location.reload(); }}>Sign out all devices</Button><button className="hidden" onClick={() => refetch()} /></Card>
    </div>
  );
}
