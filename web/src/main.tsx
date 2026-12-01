import { StrictMode, Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { Lock, ShieldCheck } from 'lucide-react';
import './styles.css';
import { api } from './lib/api';
import { Footer, Shell, type Me } from './components/Shell';
import { Button, Field, Input, Spinner, ToastHost, useToast } from './components/ui';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const QuickOrder = lazy(() => import('./pages/QuickOrder'));
const Bills = lazy(() => import('./pages/Bills').then((m) => ({ default: m.BillsList })));
const BillView = lazy(() => import('./pages/Bills').then((m) => ({ default: m.BillView })));
const Orders = lazy(() => import('./pages/Bills').then((m) => ({ default: m.OrdersList })));
const Products = lazy(() => import('./pages/Products').then((m) => ({ default: m.ProductsPage })));
const ProductView = lazy(() => import('./pages/Products').then((m) => ({ default: m.ProductView })));
const Stock = lazy(() => import('./pages/Products').then((m) => ({ default: m.StockPage })));
const PurchaseNew = lazy(() => import('./pages/Purchases').then((m) => ({ default: m.PurchaseNew })));
const PurchaseImport = lazy(() => import('./pages/Purchases').then((m) => ({ default: m.PurchaseImport })));
const Parties = lazy(() => import('./pages/Parties').then((m) => ({ default: m.PartiesPage })));
const PartyView = lazy(() => import('./pages/Parties').then((m) => ({ default: m.PartyView })));
const Outstanding = lazy(() => import('./pages/Parties').then((m) => ({ default: m.OutstandingPage })));
const Money = lazy(() => import('./pages/Parties').then((m) => ({ default: m.MoneyPage })));
const Accounts = lazy(() => import('./pages/Accounts').then((m) => ({ default: m.AccountsPage })));
const Gst = lazy(() => import('./pages/Accounts').then((m) => ({ default: m.GstPage })));
const Reports = lazy(() => import('./pages/Accounts').then((m) => ({ default: m.ReportsPage })));
const Settings = lazy(() => import('./pages/Settings'));

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 10_000 } } });

function Gate() {
  const [state, setState] = useState<{ loading: boolean; me: Me | null; business: string; needsSetup: boolean; tokenRequired: boolean; error?: string }>({ loading: true, me: null, business: 'PRIDE MEDICARE', needsSetup: false, tokenRequired: false });
  const load = useCallback(async () => {
    try {
      const [me, st] = await Promise.all([api('/auth/me'), api('/setup/status')]);
      setState({ loading: false, me: me.user, business: me.business?.name ?? 'PRIDE MEDICARE', needsSetup: st.needsSetup, tokenRequired: st.tokenRequired });
    } catch (e: any) { setState((s) => ({ ...s, loading: false, error: e?.message ?? 'The server is not reachable' })); }
  }, []);
  useEffect(() => { load(); const f = () => { qc.clear(); setState((s) => ({ ...s, me: null })); }; window.addEventListener('pm:signed-out', f); return () => window.removeEventListener('pm:signed-out', f); }, [load]);
  if (state.loading) return <div className="min-h-dvh grid place-items-center"><Spinner label="Opening PRIDE MEDICARE" /></div>;
  if (state.error) return <AuthFrame title="Cannot reach the business server" sub="The app is online, but its server is not ready."><div className="text-sm text-bad mb-4" role="alert">{state.error}</div><Button variant="primary" className="w-full" onClick={() => { setState((s) => ({ ...s, loading: true, error: undefined })); load(); }}>Try again</Button></AuthFrame>;
  if (!state.me) return <Login setup={state.needsSetup} tokenRequired={state.tokenRequired} onDone={load} />;
  if (state.me.mustChangePassword) return <FirstPassword onDone={load} />;
  const S = (el: React.ReactNode) => <Suspense fallback={<Spinner />}>{el}</Suspense>;
  return (
    <Routes>
      <Route element={<Shell me={state.me} business={state.business} onSignOut={() => { qc.clear(); setState((s) => ({ ...s, me: null })); }} />}>
        <Route index element={S(<Dashboard />)} />
        <Route path="order" element={S(<QuickOrder key="new" />)} />
        <Route path="order/:id" element={S(<QuickOrder />)} />
        <Route path="orders" element={S(<Orders />)} />
        <Route path="bills" element={S(<Bills />)} />
        <Route path="bills/:id" element={S(<BillView />)} />
        <Route path="bills/:id/edit" element={S(<QuickOrder revise />)} />
        <Route path="products" element={S(<Products />)} />
        <Route path="products/:id" element={S(<ProductView />)} />
        <Route path="stock" element={S(<Stock />)} />
        <Route path="purchases" element={S(<Bills type="purchase" title="Purchases" />)} />
        <Route path="purchases/new" element={S(<PurchaseNew />)} />
        <Route path="purchases/import" element={S(<PurchaseImport />)} />
        <Route path="purchases/:id" element={S(<BillView />)} />
        <Route path="parties" element={S(<Parties />)} />
        <Route path="parties/:id" element={S(<PartyView />)} />
        <Route path="outstanding" element={S(<Outstanding />)} />
        <Route path="money" element={S(<Money />)} />
        <Route path="accounts" element={S(<Accounts />)} />
        <Route path="gst" element={S(<Gst />)} />
        <Route path="reports" element={S(<Reports />)} />
        <Route path="settings" element={S(<Settings />)} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

function NotFound() { const nav = useNavigate(); return <div className="text-center py-20"><div className="text-xl font-semibold">Page not found</div><Button className="mt-4" onClick={() => nav('/')}>Go to dashboard</Button></div>; }

function AuthFrame({ children, title, sub }: { children: React.ReactNode; title: string; sub: string }) {
  return (
    <div className="ambient min-h-dvh flex flex-col">
      <div className="flex-1 grid place-items-center px-4 py-10 relative z-10">
        <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .5, ease: [0.22, 1, 0.36, 1] }} className="w-full max-w-md">
          <div className="flex flex-col items-center mb-8">
            <motion.div initial={{ scale: .8, rotate: -8 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', damping: 14, stiffness: 160, delay: .1 }}
              className="w-16 h-16 rounded-2xl grid place-items-center bg-gradient-to-br from-accent to-accent2 shadow-[0_20px_60px_-15px] shadow-accent/70">
              <svg viewBox="0 0 24 24" className="w-8 h-8 text-white" aria-hidden><path fill="currentColor" d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z" /></svg>
            </motion.div>
            <div className="mt-4 tracking-[0.3em] font-semibold">PRIDE MEDICARE</div>
            <div className="text-xs text-muted mt-1 tracking-wide">Billing · Inventory · Accounts · GST. All connected.</div>
          </div>
          <div className="card p-6 shadow-2xl"><h1 className="text-xl font-semibold">{title}</h1><p className="text-sm text-muted mt-1 mb-5">{sub}</p>{children}</div>
        </motion.div>
      </div>
      <Footer />
    </div>
  );
}

function Login({ setup, tokenRequired, onDone }: { setup: boolean; tokenRequired: boolean; onDone: () => void }) {
  const toast = useToast();
  const [u, setU] = useState(''); const [p, setP] = useState(''); const [name, setName] = useState(''); const [token, setToken] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api(setup ? '/setup' : '/auth/login', { body: setup ? { username: u, password: p, name, setupToken: token } : { username: u, password: p }, idem: false }); onDone(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  void toast;
  return (
    <AuthFrame title={setup ? 'Create the owner account' : 'Sign in'} sub={setup ? 'This runs only once. The owner can add staff later.' : 'Use your PRIDE MEDICARE account.'}>
      <form onSubmit={go} className="space-y-4">
        {setup && <Field label="Your name"><Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>}
        <Field label="Username"><Input value={u} onChange={(e) => setU(e.target.value)} autoCapitalize="none" autoCorrect="off" autoComplete="username" autoFocus /></Field>
        <Field label="Password" hint={setup ? 'At least 10 characters with letters and numbers' : undefined}><Input type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete={setup ? 'new-password' : 'current-password'} /></Field>
        {setup && tokenRequired && <Field label="Setup code" hint="Vercel → your project → Logs → search “SETUP CODE”"><Input value={token} onChange={(e) => setToken(e.target.value)} /></Field>}
        {err && <div className="text-sm text-bad" role="alert">{err}</div>}
        <Button variant="primary" size="lg" className="w-full" loading={busy} type="submit">{setup ? <><ShieldCheck size={18} />Create account</> : <><Lock size={18} />Sign in</>}</Button>
      </form>
    </AuthFrame>
  );
}

function FirstPassword({ onDone }: { onDone: () => void }) {
  const [cur, setCur] = useState(''); const [p, setP] = useState(''); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  return (
    <AuthFrame title="Choose your own password" sub="Your account was created with a temporary password.">
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null); try { await api('/auth/password', { body: { current: cur, password: p } }); onDone(); } catch (x: any) { setErr(x.message); } finally { setBusy(false); } }}>
        <Field label="Temporary password"><Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
        <Field label="New password"><Input type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="new-password" /></Field>
        {err && <div className="text-sm text-bad">{err}</div>}
        <Button variant="primary" size="lg" className="w-full" loading={busy} type="submit">Save password</Button>
      </form>
    </AuthFrame>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <ToastHost>
        <BrowserRouter><Gate /></BrowserRouter>
      </ToastHost>
    </QueryClientProvider>
  </StrictMode>,
);
